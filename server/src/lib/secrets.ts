import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

// Secret parameter values are encrypted at rest with AES-256-GCM before they
// reach Postgres (plan decision D3). The API never returns them; only
// `hasValue`. Format: "v1.<iv>.<tag>.<ciphertext>" (base64url). The "v1"
// prefix leaves room for key rotation (re-encrypt under "v2" with a new key).
// The connector id is bound as additional authenticated data, so a
// ciphertext copied onto another connector fails to decrypt.

const VERSION = 'v1'

/** SECRETS_KEY must be 32 bytes, given as base64 (44 chars) or hex (64 chars). */
export function parseSecretsKey(raw: string): Buffer {
  const value = raw.trim()
  const key = /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, 'hex') : Buffer.from(value, 'base64')
  if (key.length !== 32) {
    throw new Error(
      'SECRETS_KEY must be 32 bytes (base64 or hex). Generate one with: ' +
        `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`,
    )
  }
  return key
}

export function encryptSecret(plaintext: string, key: Buffer, connectorId: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(connectorId))
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [VERSION, iv.toString('base64url'), tag.toString('base64url'), data.toString('base64url')].join('.')
}

/**
 * Not used by any API response (secrets are write-only). Exists for the
 * runtime that consumes connectors and for key-rotation tooling.
 */
export function decryptSecret(ciphertext: string, key: Buffer, connectorId: string): string {
  const [version, iv, tag, data] = ciphertext.split('.')
  if (version !== VERSION || !iv || !tag || data === undefined) throw new Error('Unsupported secret format')
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
  decipher.setAAD(Buffer.from(connectorId))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
}
