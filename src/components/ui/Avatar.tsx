import { colors } from '@/utils/tokens'
import { FaceID } from '@/generated/icons'

export type AvatarSize = 'sm' | 'xl'
export type AvatarVariant = 'icon' | 'image' | 'initials'

type AvatarProps = {
  size: AvatarSize
  variant?: AvatarVariant
  initials?: string
  src?: string
}

const sizeClass: Record<AvatarSize, string> = {
  sm: 'size-7',
  xl: 'size-24',
}

const iconSize: Record<AvatarSize, number> = {
  sm: 16,
  xl: 36,
}

const initialsFontSize: Record<AvatarSize, string> = {
  sm: '10px',
  xl: '20px',
}

export function Avatar({
  size,
  variant = 'icon',
  initials,
  src,
}: AvatarProps) {
  const base = `rounded-full flex items-center justify-center shrink-0 overflow-hidden ${sizeClass[size]}`

  if (variant === 'image') {
    return (
      <div className={base}>
        <img className="size-full object-cover" src={src} alt="" />
      </div>
    )
  }

  return (
    <div
      className={base}
      style={{ background: colors.blueForeground, color: colors.blue }}
    >
      {variant === 'icon' && <FaceID size={iconSize[size]} />}
      {variant === 'initials' && (
        <span className="font-bold leading-none select-none" style={{ fontSize: initialsFontSize[size] }}>
          {initials}
        </span>
      )}
    </div>
  )
}
