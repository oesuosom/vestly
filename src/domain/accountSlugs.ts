/**
 * Account page addresses (`/accounts/:accountSlug`), made from account names (#99).
 *
 * Names that give the same address are refused when an account is added or
 * renamed (`accountNameTaken`). Accounts that share one anyway, e.g. from a
 * restored backup, still each get their own: the later ones in the list end
 * in -2, -3 (`accountSlugs`).
 */
import type { Account } from '@/types'
import { slugify } from '@/utils/formatters'

/** The address a name asks for before duplicates are told apart. "account" when the name has no Latin letters or digits. */
function baseSlug(name: string): string {
  return slugify(name) || 'account'
}

/** Every account's address, by account id. */
export function accountSlugs(accounts: Account[]): Map<string, string> {
  const used = new Set<string>()
  const slugs = new Map<string, string>()
  for (const account of accounts) {
    const base = baseSlug(account.name)
    let slug = base
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`
    used.add(slug)
    slugs.set(account.id, slug)
  }
  return slugs
}

/** The address of one account's page. */
export function accountPath(account: Account, accounts: Account[]): string {
  return `/accounts/${accountSlugs(accounts).get(account.id) ?? baseSlug(account.name)}`
}

/** The account whose page is at this address, if any. */
export function findAccountBySlug(accounts: Account[], slug: string | undefined): Account | undefined {
  if (!slug) return undefined
  const slugs = accountSlugs(accounts)
  return accounts.find((a) => slugs.get(a.id) === slug)
}

/**
 * Whether another account already has this name, as far as addresses go:
 * "IKE" and "ike", or "IKE PKO" and "IKE-PKO", count as the same. Names with
 * no Latin letters or digits give no address of their own, so those are
 * compared as written, ignoring case and outer spaces.
 */
export function accountNameTaken(name: string, accounts: Account[], exceptId?: string): boolean {
  const slug = slugify(name)
  const plain = name.trim().toLowerCase()
  return accounts.some((a) => {
    if (a.id === exceptId) return false
    return slug ? slugify(a.name) === slug : a.name.trim().toLowerCase() === plain
  })
}
