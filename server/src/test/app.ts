import { randomBytes } from 'node:crypto'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { createApp } from '../app.js'
import { connectTestDb } from './db.js'

export const TEST_JWT_SECRET = 'test-jwt-secret'
export const TEST_CORS_ORIGIN = 'http://localhost:5173'

export function createTestApp() {
  const { db, client } = connectTestDb()
  const secretsKey = randomBytes(32)
  const app = createApp({ db, jwtSecret: TEST_JWT_SECRET, secretsKey, corsOrigins: [TEST_CORS_ORIGIN] })
  return { app, db, secretsKey, close: () => client.end() }
}

let seq = 0
/** Registers a fresh user through the real endpoint; returns an authed agent. */
export async function signUp(app: ReturnType<typeof createApp>, prefix = 'u') {
  const username = `${prefix}_${process.pid}_${Date.now()}_${seq++}`.slice(0, 64)
  const res = await request(app).post('/api/auth/register').send({ username, password: 'password123' })
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`)
  const token: string = res.body.token
  const auth = { Authorization: `Bearer ${token}` }
  return {
    username,
    token,
    id: Number((jwt.decode(token) as jwt.JwtPayload).sub),
    get: (url: string) => request(app).get(url).set(auth),
    post: (url: string, body?: object) => request(app).post(url).set(auth).send(body),
    put: (url: string, body?: object) => request(app).put(url).set(auth).send(body),
    del: (url: string) => request(app).delete(url).set(auth),
  }
}

export const unique = () => `t${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
