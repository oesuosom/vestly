import type { ReactNode } from 'react'

/** One skeleton bar: its width and, for the last lines, how faded it is. */
export type InsightSkeletonLine = { width: string; fade?: 'opacity-80' | 'opacity-40' }

// Literal classes, so Tailwind sees them: each bar's sweep starts a little
// after the one above (`insight-bar` in index.css).
const BAR_INDEX = ['[--insight-bar-index:0]', '[--insight-bar-index:1]', '[--insight-bar-index:2]', '[--insight-bar-index:3]']

type InsightSkeletonProps = {
  lines: InsightSkeletonLine[]
  /** Height of each line's row, matching the text it stands in for. */
  rowClassName: string
  /** Height and corners of each bar. */
  barClassName: string
  gapClassName: string
}

/**
 * Grey bars in place of an AI insight's text while it's generated, with a soft
 * light band sweeping across them (still with reduce motion on). Shared by the
 * Overview and account cards (#113).
 */
export function InsightSkeleton({ lines, rowClassName, barClassName, gapClassName }: InsightSkeletonProps) {
  return (
    <div className={`flex flex-col overflow-clip ${gapClassName}`} aria-busy="true" aria-label="Generating insight" role="status">
      {lines.map((line, i) => (
        <div key={i} className={`flex items-center ${rowClassName} ${line.fade ?? ''}`}>
          <div className={`insight-bar max-w-full bg-borderLight ${barClassName} ${line.width} ${BAR_INDEX[i % BAR_INDEX.length]}`} />
        </div>
      ))}
    </div>
  )
}

/**
 * An older insight while a new one is generated: a shimmering status line
 * above the old text, faded so it reads as about to be replaced (#113).
 */
export function InsightRefreshing({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p role="status" className="insight-shimmer-text text-xs">Generating a new insight…</p>
      <div className="opacity-50 transition-opacity duration-300 motion-reduce:transition-none">
        {children}
      </div>
    </div>
  )
}
