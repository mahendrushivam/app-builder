import type { ErrorRequestHandler } from 'express'
import { ZodError } from 'zod'
import { ConnectorNotFoundError, VersionConflictError, versioningErrorCode } from '../db/versioning.js'

/** An error with an HTTP status and a stable `code` the frontend maps to i18n text. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
  }
}

export const notFound = (what = 'Connector') => new HttpError(404, 'not_found', `${what} not found`)

const VERSIONING_STATUS: Record<string, [number, string]> = {
  version_not_found: [404, 'Version not found'],
  connector_deleted: [404, 'Connector not found'],
  version_archived: [410, 'This version is archived; its content is no longer available'],
  not_creator: [403, 'Only the creator of this connector (or a system user) can purge it'],
  history_immutable: [409, 'History cannot be modified'],
}

/**
 * Every error leaves the API as { code, error } (same contract as the auth
 * routes), never as an HTML stack trace.
 */
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ code: err.code, error: err.message, ...err.details })
    return
  }
  if (err instanceof ZodError) {
    const first = err.issues[0]
    res.status(400).json({
      code: 'validation_error',
      error: first ? `${first.path.join('.') || 'body'}: ${first.message}` : 'Invalid request',
      issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    })
    return
  }
  if (err instanceof VersionConflictError) {
    res.status(409).json({
      code: 'conflict',
      error: 'This connector was changed by someone else. Reload to see the latest version.',
      currentVersion: err.currentVersion,
    })
    return
  }
  if (err instanceof ConnectorNotFoundError) {
    res.status(404).json({ code: 'not_found', error: 'Connector not found' })
    return
  }
  const versioning = versioningErrorCode(err)
  if (versioning && VERSIONING_STATUS[versioning]) {
    const [status, message] = VERSIONING_STATUS[versioning]
    res.status(status).json({ code: versioning, error: message })
    return
  }
  // body-parser errors (malformed JSON, too large)
  const type = (err as { type?: string }).type
  if (type === 'entity.parse.failed') {
    res.status(400).json({ code: 'invalid_json', error: 'Request body is not valid JSON' })
    return
  }
  if (type === 'entity.too.large') {
    res.status(413).json({ code: 'payload_too_large', error: 'Request body is too large' })
    return
  }
  console.error(err)
  res.status(500).json({ code: 'internal_error', error: 'Something went wrong' })
}
