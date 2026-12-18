// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GradientBorder, type GradientBorderMode } from './GradientBorder'

// Animation frames are run by hand.
let frames: FrameRequestCallback[] = []
let now = 0
const runFrames = (n: number) => {
  for (let i = 0; i < n; i++) {
    now += 16
    const queued = frames
    frames = []
    act(() => queued.forEach((cb) => cb(now)))
  }
}

beforeEach(() => {
  frames = []
  now = 0
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => {})
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderBorder(mode: GradientBorderMode) {
  let commits = 0
  const { container } = render(
    <Profiler id="border" onRender={() => commits++}>
      <GradientBorder mode={mode} staticAngle={135}>
        <span>Add</span>
      </GradientBorder>
    </Profiler>,
  )
  const outer = container.firstElementChild as HTMLElement
  return { outer, angle: () => outer.style.getPropertyValue('--gb-angle'), commits: () => commits }
}

describe('GradientBorder moves its angle without re-rendering (#205)', () => {
  it('spins in auto mode by writing the angle, with no re-render per frame', () => {
    const border = renderBorder('auto')
    expect(border.angle()).toBe('135deg')
    const commitsAfterMount = border.commits()

    runFrames(30)

    expect(border.angle()).not.toBe('135deg')
    expect(border.commits()).toBe(commitsAfterMount)
  })

  it('follows the cursor in cursor mode, with no re-render per frame', () => {
    const border = renderBorder('cursor')
    border.outer.getBoundingClientRect = () => ({ left: 0, top: 0, width: 40, height: 40 }) as DOMRect
    const commitsAfterMount = border.commits()

    act(() => {
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 20, clientY: 200 }))
    })
    runFrames(30)

    // Straight below the centre is 180°; it eases towards that from 135°.
    const angle = parseFloat(border.angle())
    expect(angle).toBeGreaterThan(170)
    expect(angle).toBeLessThanOrEqual(180)
    expect(border.commits()).toBe(commitsAfterMount)
  })

  it('goes back to the fixed angle when switched from auto to static', () => {
    const ui = (mode: GradientBorderMode) => (
      <GradientBorder mode={mode} staticAngle={135}>
        <span>Add</span>
      </GradientBorder>
    )
    const { container, rerender } = render(ui('auto'))
    const outer = container.firstElementChild as HTMLElement
    runFrames(30)
    expect(outer.style.getPropertyValue('--gb-angle')).not.toBe('135deg')

    rerender(ui('static'))
    expect(outer.style.getPropertyValue('--gb-angle')).toBe('135deg')
  })

  it('keeps a static border at its angle', () => {
    const border = renderBorder('static')
    runFrames(5)
    expect(border.angle()).toBe('135deg')
  })
})
