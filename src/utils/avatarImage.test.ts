import { describe, expect, it } from 'vitest'
import { centreSquare } from './avatarImage'

describe('centreSquare (#106)', () => {
  it('takes the middle of a wide photo', () => {
    expect(centreSquare(4000, 3000)).toEqual({ x: 500, y: 0, side: 3000 })
  })

  it('takes the middle of a tall photo', () => {
    expect(centreSquare(300, 500)).toEqual({ x: 0, y: 100, side: 300 })
  })

  it('keeps a square photo whole', () => {
    expect(centreSquare(192, 192)).toEqual({ x: 0, y: 0, side: 192 })
  })
})
