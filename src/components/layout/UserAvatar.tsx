import { Avatar, type AvatarSize } from '@/components/ui/Avatar'
import { useSettings } from '@/context/SettingsContext'

/** The person's photo, else their initials, else an icon. */
export function UserAvatar({ size }: { size: AvatarSize }) {
  const { userName, userAvatar } = useSettings()
  const initials = userName ? userName.slice(0, 2).toUpperCase() : undefined
  return <Avatar size={size} variant={userAvatar ? 'image' : initials ? 'initials' : 'icon'} initials={initials} src={userAvatar} />
}
