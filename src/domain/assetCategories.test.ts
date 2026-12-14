import { describe, expect, it } from 'vitest'
import { ASSET_CATEGORIES, ASSET_CATEGORY_LABELS, assetCategoryOptions } from './assetCategories'

describe('asset category labels (#175)', () => {
  it('write ETF in capitals and every other category as a word', () => {
    expect(ASSET_CATEGORIES.map((c) => ASSET_CATEGORY_LABELS[c])).toEqual(['Stock', 'ETF', 'Bond', 'Crypto', 'Cash'])
  })

  it('give a picker every category by default, or the ones asked for in that order', () => {
    expect(assetCategoryOptions().map((o) => o.label)).toEqual(['Stock', 'ETF', 'Bond', 'Crypto', 'Cash'])
    expect(assetCategoryOptions(['bond', 'etf'])).toEqual([{ value: 'bond', label: 'Bond' }, { value: 'etf', label: 'ETF' }])
  })
})
