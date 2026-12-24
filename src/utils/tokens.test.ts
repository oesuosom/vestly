import css from '@/app/index.css?raw'
import { describe, expect, it } from 'vitest'
import { colors, textColors } from '@/utils/tokens'

function themeColors(selector: ':root' | '.dark'): Record<string, string> {
  const start = css.indexOf(`${selector} {`)
  const block = css.slice(start, css.indexOf('}', start))
  return Object.fromEntries([...block.matchAll(/(--color-[\w-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((m) => [m[1], m[2]]))
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio, from 1 (same colour) to 21 (black on white). */
function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

const light = themeColors(':root')
const dark = themeColors('.dark')

describe('dark theme colours', () => {
  // surface and muted were the same grey, so rows and hovers on cards didn't show (#198).
  it('keeps the page, cards and rows apart, each lighter than the one below', () => {
    const steps = [dark['--color-background'], dark['--color-surface'], dark['--color-muted']]
    const levels = steps.map(luminance)
    expect(levels).toEqual([...levels].sort((a, b) => a - b))
    expect(new Set(steps).size).toBe(steps.length)
    expect(contrast(dark['--color-muted'], dark['--color-surface'])).toBeGreaterThan(1.15)
  })

  it('keeps borders visible on cards, with dividers the quieter of the two', () => {
    expect(luminance(dark['--color-border-light'])).toBeGreaterThan(luminance(dark['--color-surface']))
    expect(luminance(dark['--color-border'])).toBeGreaterThan(luminance(dark['--color-border-light']))
  })

  it('draws buttons and fields a step clearer than cards and tables', () => {
    expect(luminance(dark['--color-border-control'])).toBeGreaterThan(luminance(dark['--color-border']))
  })

  it.each(['--color-background', '--color-surface', '--color-muted'])('keeps both text greys and red readable on %s', (surface) => {
    expect(contrast(dark['--color-foreground-muted'], dark[surface])).toBeGreaterThanOrEqual(4.5)
    expect(contrast(dark['--color-accent-text'], dark[surface])).toBeGreaterThanOrEqual(4.5)
    expect(contrast(dark['--color-negative'], dark[surface])).toBeGreaterThanOrEqual(4.5)
  })

  it('keeps the muted text lighter than the accent text', () => {
    expect(luminance(dark['--color-foreground-muted'])).toBeGreaterThan(luminance(dark['--color-accent-text']))
  })
})

describe('accent and control borders', () => {
  it('give accent text its own colour, apart from borders and rings', () => {
    expect(textColors.accent).toBe('var(--color-accent-text)')
    expect(colors.accent).toBe('var(--color-accent)')
  })

  it('match their base colours in light mode', () => {
    expect(light['--color-accent-text']).toBe(light['--color-accent'])
    expect(light['--color-border-control']).toBe(light['--color-border'])
  })
})
