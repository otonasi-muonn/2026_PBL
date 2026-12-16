import type { UserProfile } from '../lib/userProfile'
import { resolveAvatarDisplay } from '../lib/userProfile'

type AvatarProps = {
  profile: UserProfile
  /** 大きさは CSS の --avatar-size で決める（既定 36px） */
  className?: string
}

/** プロフィールアイコン（画像・プリセット・頭文字）。名前は隣に文字で出すため、ここは読み上げない */
export default function Avatar({ profile, className }: AvatarProps) {
  const avatar = resolveAvatarDisplay(profile)
  return (
    <span
      className={className ? `ui-avatar ${className}` : 'ui-avatar'}
      aria-hidden="true"
    >
      {avatar.kind === 'image' ? <img src={avatar.src} alt="" /> : avatar.text}
    </span>
  )
}
