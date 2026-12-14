import type { AssetCategory } from '@/types'
import { ASSET_CATEGORY_LABELS } from '@/domain/assetCategories'
import { Badge } from './Badge'

export function CategoryBadge({ category }: { category: AssetCategory }) {
  return <Badge variant="neutral">{ASSET_CATEGORY_LABELS[category]}</Badge>
}
