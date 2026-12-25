/** A strip fixed to one side of the window that blurs and fades what is behind it. */
export function ProgressiveBlur({ side, className }: { side: 'left' | 'right'; className: string }) {
  const mask = `linear-gradient(to ${side === 'left' ? 'right' : 'left'}, black 50%, transparent)`
  return (
    <div
      className={`pointer-events-none select-none fixed ${className}`}
      style={{
        [side]: 0,
        top: 0,
        width: '96px',
        height: '100%',
        background: `linear-gradient(to ${side}, transparent, var(--color-background))`,
        WebkitMaskImage: mask,
        maskImage: mask,
        WebkitBackdropFilter: 'blur(4px)',
        backdropFilter: 'blur(4px)',
      }}
    />
  )
}
