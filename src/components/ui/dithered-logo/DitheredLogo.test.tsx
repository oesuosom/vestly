// @vitest-environment jsdom
import { StrictMode } from 'react'
import { cleanup, render } from '@testing-library/react'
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
