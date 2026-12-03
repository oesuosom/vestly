import { describe, expect, it } from 'vitest'
import type { Account } from '@/types'
import { slugify } from '@/utils/formatters'
import { accountNameTaken, accountPath, accountSlugs, findAccountBySlug } from './accountSlugs'

const then = '2026-01-01T00:00:00.000Z'
const acc = (id: string, name: string): Account => ({
  id, name, type: 'brokerage', createdAt: then, lastUpdated: then, holdings: [],
})

describe('slugify (#99)', () => {
  it('keeps the address it gave before for plain and accented names', () => {
    expect(slugify('IKE PKO')).toBe('ike-pko')
    expect(slugify('Konto oszczędnościowe')).toBe('konto-oszczednosciowe')
    expect(slugify('  Sample -- Broker!  ')).toBe('sample-broker')
  })

  it('turns Latin letters that aren’t accented ones into plain letters', () => {
    expect(slugify('Złote')).toBe('zlote')
    expect(slugify('ŁÓDŹ')).toBe('lodz')
    expect(slugify('Straße')).toBe('strasse')
    expect(slugify('Ærø Fund')).toBe('aero-fund')
    expect(slugify('Œuvre Þing Đak')).toBe('oeuvre-thing-dak')
  })

  it('is empty for a name with no Latin letters or digits', () => {
    expect(slugify('Брокер')).toBe('')
    expect(slugify('证券')).toBe('')
  })
})

describe('accountSlugs', () => {
  it('gives each account the address of its name', () => {
    const slugs = accountSlugs([acc('a', 'IKE PKO'), acc('b', 'Złote')])
    expect([...slugs.values()]).toEqual(['ike-pko', 'zlote'])
  })

  it('tells accounts that share an address apart, the later ones ending in -2, -3', () => {
    const slugs = accountSlugs([acc('a', 'IKE'), acc('b', 'ike'), acc('c', 'I.K.E')])
    expect([...slugs.values()]).toEqual(['ike', 'ike-2', 'ike-3'])
  })

  it('skips a number another account’s name already gives', () => {
    const slugs = accountSlugs([acc('a', 'IKE'), acc('b', 'IKE 2'), acc('c', 'ike')])
    expect([...slugs.values()]).toEqual(['ike', 'ike-2', 'ike-3'])
  })

  it('uses "account" for names with no Latin letters', () => {
    const slugs = accountSlugs([acc('a', 'Брокер'), acc('b', '证券')])
    expect([...slugs.values()]).toEqual(['account', 'account-2'])
  })
})

describe('findAccountBySlug and accountPath', () => {
  const accounts = [acc('a', 'IKE'), acc('b', 'ike')]

  it('opens each of two same-name accounts on its own page', () => {
    expect(accountPath(accounts[0], accounts)).toBe('/accounts/ike')
    expect(accountPath(accounts[1], accounts)).toBe('/accounts/ike-2')
    expect(findAccountBySlug(accounts, 'ike')?.id).toBe('a')
    expect(findAccountBySlug(accounts, 'ike-2')?.id).toBe('b')
  })

  it('finds nothing for an unknown or missing address', () => {
    expect(findAccountBySlug(accounts, 'ike-3')).toBeUndefined()
    expect(findAccountBySlug(accounts, undefined)).toBeUndefined()
  })
})

describe('accountNameTaken', () => {
  const accounts = [acc('a', 'IKE PKO'), acc('b', 'Брокер')]

  it('counts names that give the same address as taken', () => {
    expect(accountNameTaken('IKE PKO', accounts)).toBe(true)
    expect(accountNameTaken('ike-pko', accounts)).toBe(true)
    expect(accountNameTaken('  Ike  PKO ', accounts)).toBe(true)
    expect(accountNameTaken('IKE mBank', accounts)).toBe(false)
  })

  it('lets an account keep its own name when it’s edited', () => {
    expect(accountNameTaken('IKE PKO', accounts, 'a')).toBe(false)
    expect(accountNameTaken('ike pko', accounts, 'a')).toBe(false)
  })

  it('compares names with no Latin letters as written', () => {
    expect(accountNameTaken('брокер', accounts)).toBe(true)
    expect(accountNameTaken('Другой', accounts)).toBe(false)
  })
})
