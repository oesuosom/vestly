import type { AssetCategory } from '@/types'

/** How each asset category is written everywhere in the app. */
export const ASSET_CATEGORY_LABELS: Record<AssetCategory, string> = {
  stock: 'Stock',
  etf: 'ETF',
  bond: 'Bond',
  crypto: 'Crypto',
  cash: 'Cash',
}

/** Every category, in the order pickers and filters list them. */
export const ASSET_CATEGORIES: AssetCategory[] = ['stock', 'etf', 'bond', 'crypto', 'cash']

/** Options for a category picker, in the order given (all categories by default). */
export function assetCategoryOptions<C extends AssetCategory>(
  categories: readonly C[] = ASSET_CATEGORIES as C[],
): { value: C; label: string }[] {
  return categories.map((value) => ({ value, label: ASSET_CATEGORY_LABELS[value] }))
}
