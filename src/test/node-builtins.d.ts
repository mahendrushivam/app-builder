// Minimal typings for the few Node built-ins used by the template compile
// test (src/lib/__tests__/scripts.test.ts). The browser app deliberately
// doesn't load @types/node, so Node globals can't leak into app code.
declare module 'node:child_process' {
  export function execFileSync(file: string, args: string[], options?: { stdio?: 'pipe' }): unknown
}
declare module 'node:fs' {
  export function mkdtempSync(prefix: string): string
  export function writeFileSync(path: string, data: string): void
}
declare module 'node:os' {
  export function tmpdir(): string
}
declare module 'node:path' {
  export function join(...parts: string[]): string
}
