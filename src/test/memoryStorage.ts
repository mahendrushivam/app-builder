/**
 * Minimal in-memory implementation of the Web Storage `Storage` interface,
 * used by setupStorage.ts when no jsdom storage is available. Mirrors browser
 * semantics that our code relies on: values are stringified, missing keys
 * return null, and key order is insertion order.
 */
export class MemoryStorage implements Storage {
  #data = new Map<string, string>()

  get length(): number {
    return this.#data.size
  }

  clear(): void {
    this.#data.clear()
  }

  getItem(key: string): string | null {
    const value = this.#data.get(String(key))
    return value === undefined ? null : value
  }

  key(index: number): string | null {
    return Array.from(this.#data.keys())[index] ?? null
  }

  removeItem(key: string): void {
    this.#data.delete(String(key))
  }

  setItem(key: string, value: string): void {
    this.#data.set(String(key), String(value))
  }

  // Storage allows `storage[key]` access too; our code doesn't use it.
  [name: string]: unknown
}
