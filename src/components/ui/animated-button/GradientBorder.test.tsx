// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GradientBorder } from './GradientBorder'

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

function renderBorder() {
  let commits = 0
  const { container } = render(
    <Profiler id="border" onRender={() => commits++}>
      <GradientBorder colors={['red 0%', 'blue 100%']}>
        <span>Add</span>
      </GradientBorder>
    </Profiler>,
  )
  const outer = container.firstElementChild as HTMLElement
  return { outer, angle: () => outer.style.getPropertyValue('--gb-angle'), commits: () => commits }
}

describe('GradientBorder moves its angle without re-rendering (#205)', () => {
  it('spins by writing the angle, with no re-render per frame', () => {
    const border = renderBorder()
    expect(border.angle()).toBe('135deg')
    const commitsAfterMount = border.commits()

    runFrames(30)

    expect(border.angle()).not.toBe('135deg')
    expect(border.commits()).toBe(commitsAfterMount)
  })
})
