import { afterEach, describe, expect, it, vi } from 'vitest'
import { meanInkColour } from './pdfText'

/** RGBA pixels: `ink` pixels of one colour, the rest white. */
function rgba(total: number, ink: number, [r, g, b]: [number, number, number]) {
  const data = new Uint8ClampedArray(total * 4).fill(255)
  for (let i = 0; i < ink; i++) data.set([r, g, b, 255], i * 4)
  return data
}

/**
 * Node has no OffscreenCanvas, so stand one in that "draws" the bitmap by
 * handing back the pixels the fake bitmap carries.
 */
function stubOffscreenCanvas() {
  class FakeOffscreenCanvas {
    private drawn: { pixels: Uint8ClampedArray } | null = null
    getContext() {
      return {
        drawImage: (bitmap: { pixels: Uint8ClampedArray }) => {
          this.drawn = bitmap
        },
        getImageData: () => ({ data: this.drawn?.pixels }),
      }
    }
  }
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('meanInkColour', () => {
  it('reads raw pixels, as pdf.js returns them in Node', () => {
    const img = { width: 4, height: 1, data: rgba(4, 2, [40, 160, 80]), bitmap: null }
    expect(meanInkColour(img)).toEqual([40, 160, 80])
  })

  it('reads a browser ImageBitmap when there are no raw pixels', () => {
    stubOffscreenCanvas()
    const bitmap = { width: 4, height: 1, pixels: rgba(4, 3, [200, 40, 40]) }
    const img = { width: 4, height: 1, data: null, bitmap }
    expect(meanInkColour(img)).toEqual([200, 40, 40])
  })

  it('returns null for a bitmap when there is no OffscreenCanvas to read it with', () => {
    vi.stubGlobal('OffscreenCanvas', undefined)
    const bitmap = { width: 4, height: 1, pixels: rgba(4, 3, [200, 40, 40]) }
    expect(meanInkColour({ width: 4, height: 1, data: null, bitmap })).toBeNull()
  })

  it('returns null instead of throwing when the bitmap cannot be drawn', () => {
    class ThrowingCanvas {
      getContext() {
        return {
          drawImage: () => {
            throw new Error('closed')
          },
        }
      }
    }
    vi.stubGlobal('OffscreenCanvas', ThrowingCanvas)
    const bitmap = { width: 4, height: 1 }
    expect(meanInkColour({ width: 4, height: 1, data: null, bitmap })).toBeNull()
  })
})
