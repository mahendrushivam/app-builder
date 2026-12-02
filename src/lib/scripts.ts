import type { ScriptLanguage } from '../api/types'
import type { DraftScript } from './connectorChanges'
import { envVarName } from './readiness'
import type { Parameter } from '../types'

// Client-side mirror of the server's script rules (server/src/schemas/connectors.ts
// + the DB CHECKs in drizzle/0007): the UI explains problems before a save fails.

export const MAX_SCRIPTS = 10
export const MAX_SCRIPT_BYTES = 64 * 1024
export const SCRIPT_FILENAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\.(py|js|mjs)$/

export const EXTENSIONS: Record<ScriptLanguage, string> = { python: '.py', javascript: '.js' }

/** .py → python, .js/.mjs → javascript, anything else → null. */
export function languageFromFilename(filename: string): ScriptLanguage | null {
  if (/\.py$/i.test(filename)) return 'python'
  if (/\.m?js$/i.test(filename)) return 'javascript'
  return null
}

export function byteSize(text: string): number {
  return new TextEncoder().encode(text).length
}

export type ScriptProblem = 'filename' | 'duplicate' | 'size'

/** Problems per script id (empty map = OK to save). Every file sharing a name is flagged. */
export function scriptProblems(scripts: DraftScript[]): Map<string, ScriptProblem> {
  const problems = new Map<string, ScriptProblem>()
  const byName = new Map<string, number>()
  for (const s of scripts) {
    const lower = s.filename.trim().toLowerCase()
    byName.set(lower, (byName.get(lower) ?? 0) + 1)
  }
  for (const s of scripts) {
    const name = s.filename.trim()
    if (!SCRIPT_FILENAME.test(name) || languageFromFilename(name) !== s.language) {
      problems.set(s.id, 'filename')
    } else if ((byName.get(name.toLowerCase()) ?? 0) > 1) {
      problems.set(s.id, 'duplicate')
    } else if (byteSize(s.content) > MAX_SCRIPT_BYTES) {
      problems.set(s.id, 'size')
    }
  }
  return problems
}

/** fetch.py, fetch_2.py, … (first free name for the language). */
export function nextFilename(language: ScriptLanguage, existing: DraftScript[], base = 'fetch'): string {
  const taken = new Set(existing.map((s) => s.filename.toLowerCase()))
  const ext = EXTENSIONS[language]
  for (let i = 1; ; i++) {
    const name = `${base}${i === 1 ? '' : `_${i}`}${ext}`
    if (!taken.has(name)) return name
  }
}

interface TemplateContext {
  connectorName: string
  endpoint: string
  parameters: Parameter[]
}

function envNames(parameters: Parameter[]) {
  const seen = new Set<string>()
  return parameters
    .map((p) => {
      const env = envVarName(p.key)
      // A variable can't start with a digit (e.g. 2FA_TOKEN → _2FA_TOKEN); the env name is unchanged.
      return { env, ident: /^[0-9]/.test(env) ? `_${env}` : env, secret: p.type === 'secret' }
    })
    .filter((p) => p.env && !seen.has(p.env) && seen.add(p.env))
}

/**
 * Starter script that reads the connector's configuration from environment
 * variables, the same names as .env.example in the ZIP, so secrets never
 * need to be pasted into code.
 */
export function scriptTemplate(language: ScriptLanguage, ctx: TemplateContext): string {
  // Comment headers (not docstrings) and a single-line name: no name can break the syntax.
  const title = ctx.connectorName.replace(/\s+/g, ' ').trim() || 'Connector'
  const vars = envNames(ctx.parameters)
  const secret = vars.find((v) => v.secret)
  const endpoint = ctx.endpoint || 'https://example.com/feed'
  if (language === 'python') {
    return [
      `# ${title}: fetch script.`,
      '#',
      '# Reads its configuration from environment variables (see .env.example).',
      '# Run: python3 scripts/<this file>',
      '',
      'import json',
      'import os',
      'import urllib.request',
      '',
      `ENDPOINT = os.environ.get("CONNECTOR_ENDPOINT", ${JSON.stringify(endpoint)})`,
      ...vars.map((v) => `${v.ident} = os.environ.get("${v.env}", "")`),
      '',
      '',
      'def fetch():',
      '    headers = {"Accept": "application/json"}',
      ...(secret ? [`    if ${secret.ident}:`, `        headers["Authorization"] = f"Bearer {${secret.ident}}"`] : []),
      '    request = urllib.request.Request(ENDPOINT, headers=headers)',
      '    with urllib.request.urlopen(request, timeout=30) as response:',
      '        return json.load(response)',
      '',
      '',
      'if __name__ == "__main__":',
      '    print(json.dumps(fetch(), indent=2))',
      '',
    ].join('\n')
  }
  return [
    `// ${title}: fetch script.`,
    '// Reads its configuration from environment variables (see .env.example).',
    '// Run: node scripts/<this file>   (Node 18+)',
    '',
    `const ENDPOINT = process.env.CONNECTOR_ENDPOINT ?? ${JSON.stringify(endpoint)}`,
    // process.env.2FA_TOKEN isn't valid syntax: use bracket access when needed.
    ...vars.map((v) => `const ${v.ident} = process.env${/^[0-9]/.test(v.env) ? `['${v.env}']` : `.${v.env}`} ?? ''`),
    '',
    'async function main() {',
    "  const headers = { Accept: 'application/json' }",
    ...(secret ? [`  if (${secret.ident}) headers.Authorization = \`Bearer \${${secret.ident}}\``] : []),
    '  const response = await fetch(ENDPOINT, { headers })',
    '  if (!response.ok) throw new Error(`Request failed: ${response.status}`)',
    '  console.log(JSON.stringify(await response.json(), null, 2))',
    '}',
    '',
    'main().catch((error) => {',
    '  console.error(error)',
    '  process.exitCode = 1',
    '})',
    '',
  ].join('\n')
}
