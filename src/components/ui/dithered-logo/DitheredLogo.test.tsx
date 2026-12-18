// @vitest-environment jsdom
import { StrictMode } from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DitheredLogo } from '@/components/ui/dithered-logo'

// Issue #197: the logo read its shape from a Blob URL and revoked it on
// cleanup. React runs effects twice in development (StrictMode), so the first
// image's URL was revoked while it loaded and the request failed.

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const SHAPE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10z" fill="#5D42C7"/></svg>'

it('loads its shape from a data URL, so there’s nothing to revoke while it loads', () => {
  const sources: string[] = []
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!
  vi.spyOn(HTMLImageElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLImageElement, value: string) {
    sources.push(value)
    src.set!.call(this, value)
  })

  render(<StrictMode><DitheredLogo svg={SHAPE} /></StrictMode>)

  expect(sources).toHaveLength(2) // once per run of the effect
  for (const source of sources) {
    expect(source.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true)
    expect(decodeURIComponent(source)).toContain('M0 0h10v10z')
  }
})

it('stops reading the shape once it’s gone', () => {
  const images: HTMLImageElement[] = []
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!
  vi.spyOn(HTMLImageElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLImageElement, value: string) {
    images.push(this)
    src.set!.call(this, value)
  })

  const { unmount } = render(<DitheredLogo svg={SHAPE} />)
  expect(images[0].onload).toBeInstanceOf(Function)
  unmount()
  expect(images[0].onload).toBeNull()
})

// Issue #201: the logo redrew its 480×480 picture on every animation frame,
// even with the mouse nowhere near it. It now draws only while something
// changes. jsdom has no canvas, so these tests give it a small fake one and
// run the animation frames by hand.

type FakeLogo = {
  canvas: HTMLCanvasElement
  /** Drawn pictures so far (calls to putImageData). */
  draws: () => number
  /** Frames asked for and not run yet. */
  pending: () => number
  /** Runs frames until none is asked for, up to `limit`; returns how many ran. */
  runFrames: (limit?: number) => number
  /** Finishes loading the shape, as the browser would. */
  loadShape: () => void
}

function renderFakeLogo(props: Partial<Parameters<typeof DitheredLogo>[0]> = {}) {
  const queue = new Map<number, FrameRequestCallback>()
  let nextId = 1
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    queue.set(nextId, cb)
    return nextId++
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    queue.delete(id)
  })

  let draws = 0
  const size = 480 * 480 * 4
  const fakeContext = {
    fillStyle: '',
    fillRect: () => {},
    drawImage: () => {},
    // Fully opaque, so the whole picture is part of the shape.
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
    createImageData: () => ({ data: new Uint8ClampedArray(size) }),
    putImageData: () => { draws++ },
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => fakeContext as unknown as CanvasRenderingContext2D,
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(
    { left: 0, top: 0, width: 160, height: 160, right: 160, bottom: 160, x: 0, y: 0, toJSON: () => ({}) },
  )
  const images: HTMLImageElement[] = []
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!
  vi.spyOn(HTMLImageElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLImageElement, value: string) {
    images.push(this)
    src.set!.call(this, value)
  })

  const view = render(<DitheredLogo svg={SHAPE} {...props} />)
  const logo: FakeLogo = {
    canvas: view.container.querySelector('canvas')!,
    draws: () => draws,
    pending: () => queue.size,
    runFrames: (limit = 200) => {
      let ran = 0
      while (queue.size > 0 && ran < limit) {
        const [id, cb] = queue.entries().next().value!
        queue.delete(id)
        cb(performance.now())
        ran++
      }
      return ran
    },
    loadShape: () => images.at(-1)!.onload!(new Event('load')),
  }
  return { ...view, logo }
}

it('draws once when its shape is ready, then stops', () => {
  const { logo } = renderFakeLogo()
  expect(logo.runFrames()).toBe(0) // nothing to draw before the shape loads

  logo.loadShape()
  logo.runFrames()

  expect(logo.draws()).toBe(1)
  expect(logo.pending()).toBe(0)
})

it('draws while the mouse moves over it, and stops once the dots settle', () => {
  const { logo } = renderFakeLogo()
  logo.loadShape()
  logo.runFrames()

  fireEvent.mouseEnter(logo.canvas, { clientX: 80, clientY: 80 })
  fireEvent.mouseMove(logo.canvas, { clientX: 100, clientY: 90 })
  const following = logo.runFrames()
  expect(following).toBeGreaterThan(1) // the dots ease towards the cursor
  expect(following).toBeLessThan(200)
  expect(logo.pending()).toBe(0) // the mouse is still, so drawing stops

  const before = logo.draws()
  fireEvent.mouseLeave(logo.canvas)
  const settling = logo.runFrames()
  expect(settling).toBeGreaterThan(1) // the dots ease back
  expect(settling).toBeLessThan(200)
  expect(logo.draws()).toBe(before + settling)
  expect(logo.pending()).toBe(0)
})

it('draws once more when the theme changes', async () => {
  const { logo } = renderFakeLogo()
  logo.loadShape()
  logo.runFrames()

  document.documentElement.classList.add('dark')
  try {
    await Promise.resolve() // MutationObserver callbacks run as a microtask
    logo.runFrames()
    expect(logo.draws()).toBe(2)
    expect(logo.pending()).toBe(0)
  } finally {
    document.documentElement.classList.remove('dark')
  }
})

it('draws once more when a setting changes', () => {
  const { logo, rerender } = renderFakeLogo({ density: 0.2 })
  logo.loadShape()
  logo.runFrames()

  rerender(<DitheredLogo svg={SHAPE} density={0.4} />)
  logo.runFrames()

  expect(logo.draws()).toBe(2)
  expect(logo.pending()).toBe(0)
})
