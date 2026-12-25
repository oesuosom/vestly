import { describe, it, expect, beforeEach } from 'vitest'
import { getStore, initializeStore, KEYS, migrateSnapshots } from './portfolioStore'

// Tests run in the `node` environment, which has no localStorage.
class MemoryStorage {
  #data = new Map<string, string>()
  getItem(key: string): string | null { return this.#data.get(key) ?? null }
  setItem(key: string, value: string): void { this.#data.set(key, String(value)) }
  removeItem(key: string): void { this.#data.delete(key) }
  clear(): void { this.#data.clear() }
  get length(): number { return this.#data.size }
  key(index: number): string | null { return [...this.#data.keys()][index] ?? null }
}
Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true })

const stored = () => JSON.parse(localStorage.getItem(KEYS.SNAPSHOTS)!)

describe('migrateSnapshots', () => {
  beforeEach(() => localStorage.clear())

  it('drops an empty snapshot even when it has no accountValues', () => {
    localStorage.setItem(KEYS.SNAPSHOTS, JSON.stringify([
      { id: 's1', date: '2025-09-01', totalValue: 0, allocation: {} },
      { id: 's2', date: '2025-10-01', totalValue: 100, allocation: {}, accountValues: { a1: 100 } },
    ]))
    expect(() => migrateSnapshots()).not.toThrow()
    expect(stored().map((s: { id: string }) => s.id)).toEqual(['s2'])
  })
})

describe('initializeStore', () => {
  beforeEach(() => localStorage.clear())

  it('stamps the current version when it was lost, and keeps the saved data', () => {
    const accounts = [{ id: 'a1', name: 'Example', holdings: [] }]
    const transactions = [{ id: 't1', type: 'deposit', amountPLN: 100 }]
    localStorage.setItem(KEYS.ACCOUNTS, JSON.stringify(accounts))
    localStorage.setItem(KEYS.TRANSACTIONS, JSON.stringify(transactions))

    initializeStore()

    expect(getStore().version.version).toBe('5.0.0')
    expect(getStore().accounts).toEqual(accounts)
    expect(getStore().transactions).toEqual(transactions)
  })
})
