/**
 * Imported for its effect: gives a test file that runs without a browser an
 * in-memory localStorage. `Storage` is a real class, so a test can spy on
 * `Storage.prototype` to make a write fail.
 */
class MemoryStorage {
  #data = new Map<string, string>()
  getItem(key: string): string | null { return this.#data.get(key) ?? null }
  setItem(key: string, value: string): void { this.#data.set(key, String(value)) }
  removeItem(key: string): void { this.#data.delete(key) }
  clear(): void { this.#data.clear() }
  get length(): number { return this.#data.size }
  key(index: number): string | null { return [...this.#data.keys()][index] ?? null }
}
Object.defineProperty(globalThis, 'Storage', { value: MemoryStorage, configurable: true })
Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true })
