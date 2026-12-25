import { useEffect, useRef } from 'react'
import logoSvgRaw from '@/assets/logo.svg?raw'

export type DitheredLogoProps = {
  /** Rendered size in CSS pixels (square). Internal render resolution is fixed at 480. */
  size?: number
  /** Raw SVG markup to dither. Defaults to the Vestly logomark. */
  svg?: string
  /** Repulsion zone radius, in internal canvas px (0–480 grid). */
  pushRadius?: number
  /** Max dot displacement at cursor center, in internal canvas px. */
  maxDisp?: number
  /** Dot coverage fraction, 0–1. */
  density?: number
  /** Bayer tile scale, 1–4. */
  dotScale?: number
  className?: string
}

const RESOLUTION = 480
const PADDING = 80
const OFF_CANVAS = -1000
/** How close (in internal px) the smoothed cursor must be to the real one to stop drawing. */
const SETTLED = 0.5

const BAYER_4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
].map((row) => row.map((v) => (v + 0.5) / 16))

function toMonochromeMask(svg: string) {
  return svg
    .replace(/fill="(?!none)[^"]+"/g, 'fill="black"')
    .replace(/fill='(?!none)[^']+'/g, "fill='black'")
    .replace(/stroke="(?!none)[^"]+"/g, 'stroke="black"')
    .replace(/stroke='(?!none)[^']+'/g, "stroke='black'")
}

/** Resolves a CSS custom property (any color syntax) to an RGB triplet via a 1x1 canvas probe. */
function resolveCssColor(
  probeCtx: CanvasRenderingContext2D,
  varName: string,
  fallback: string,
): [number, number, number] {
  const value = getComputedStyle(document.documentElement).getPropertyValue(varName).trim()
  probeCtx.fillStyle = value || fallback
  probeCtx.fillRect(0, 0, 1, 1)
  const data = probeCtx.getImageData(0, 0, 1, 1).data
  return [data[0], data[1], data[2]]
}

/**
 * Interactive dithered rendering of a logo mark. Dots repel from the cursor
 * within `pushRadius`. They take the `--color-accent` design token, theme
 * changes included (the `dark` class on <html>), and the background is
 * transparent, so this drops into any container.
 */
export function DitheredLogo({
  size = 160,
  svg = logoSvgRaw,
  pushRadius = 112,
  maxDisp = 48,
  density = 0.2,
  dotScale = 2,
  className,
}: DitheredLogoProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const configRef = useRef({ pushRadius, maxDisp, density, dotScale })
  /** Reads the colours again and draws one frame; set while the canvas is drawing. */
  const redrawRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    configRef.current = { pushRadius, maxDisp, density, dotScale }
    redrawRef.current?.()
  }, [pushRadius, maxDisp, density, dotScale])

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    const probeCtx = document.createElement('canvas').getContext('2d')
    if (!canvas || !ctx || !probeCtx) return

    let mask: Float32Array | null = null
    let fgColor: [number, number, number] = [0, 0, 0]
    const mouseTarget = { x: OFF_CANVAS, y: OFF_CANVAS }
    const mouseSmooth = { x: OFF_CANVAS, y: OFF_CANVAS }
    let rafId = 0
    let cancelled = false

    const readColors = () => {
      fgColor = resolveCssColor(probeCtx, '--color-accent', '#000000')
    }
    readColors()

    // Draws only while something changes: once when the shape is ready, again
    // after a theme or prop change, and while the dots follow the mouse or
    // settle back after it leaves. A logo at rest costs nothing (#201).
    const requestFrame = () => {
      if (!rafId && !cancelled) rafId = requestAnimationFrame(frame)
    }
    const redraw = () => {
      readColors()
      requestFrame()
    }
    redrawRef.current = redraw

    const themeObserver = new MutationObserver(redraw)
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })

    // A data: URL, not a Blob URL: there's nothing to revoke, so React running
    // this effect twice in development no longer cancels the image while it
    // loads (#197). The Content-Security-Policy allows data: images.
    const img = new Image()
    img.onload = () => {
      const off = document.createElement('canvas')
      off.width = RESOLUTION
      off.height = RESOLUTION
      const offCtx = off.getContext('2d')
      if (!offCtx) return
      offCtx.drawImage(img, PADDING, PADDING, RESOLUTION - PADDING * 2, RESOLUTION - PADDING * 2)
      const { data } = offCtx.getImageData(0, 0, RESOLUTION, RESOLUTION)
      const m = new Float32Array(RESOLUTION * RESOLUTION)
      for (let i = 0; i < RESOLUTION * RESOLUTION; i++) m[i] = data[i * 4 + 3] / 255
      mask = m
      requestFrame()
    }
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(toMonochromeMask(svg))}`

    const imgData = ctx.createImageData(RESOLUTION, RESOLUTION)
    const od = imgData.data

    const frame = () => {
      rafId = 0
      if (cancelled || !mask) return

      mouseSmooth.x += (mouseTarget.x - mouseSmooth.x) * 0.15
      mouseSmooth.y += (mouseTarget.y - mouseSmooth.y) * 0.15
      const mx = mouseSmooth.x
      const my = mouseSmooth.y

      const cfg = configRef.current
      const pushRSq = cfg.pushRadius * cfg.pushRadius
      const sigma2 = pushRSq * 0.5
      const maxD = cfg.maxDisp
      const den = cfg.density
      const ds = Math.max(1, Math.round(cfg.dotScale))
      const dotThreshold = 1 - den

      const [fgR, fgG, fgB] = fgColor

      od.fill(0) // transparent outside the dithered dots

      for (let sy = 0; sy < RESOLUTION; sy++) {
        for (let sx = 0; sx < RESOLUTION; sx++) {
          if (mask[sy * RESOLUTION + sx] < 0.5) continue

          const by = Math.floor(sy / ds) % BAYER_4.length
          const bx = Math.floor(sx / ds) % BAYER_4.length

          const dx = sx - mx
          const dy = sy - my
          const distSq = dx * dx + dy * dy
          const gaussFalloff = distSq < pushRSq * 4 ? Math.exp(-distSq / sigma2) : 0

          let thresh = BAYER_4[by][bx]
          if (gaussFalloff > 0.005) {
            const n = Math.sin(sx * 127.1 + sy * 311.7) * 43758.5453
            thresh += gaussFalloff * (n - Math.floor(n) - thresh)
          }
          if (thresh <= dotThreshold) continue

          let ox = sx
          let oy = sy
          if (gaussFalloff > 0.005) {
            const dist = Math.sqrt(distSq) || 1
            const strength = maxD * gaussFalloff
            ox = Math.round(sx + (dx / dist) * strength)
            oy = Math.round(sy + (dy / dist) * strength)
            ox = Math.max(0, Math.min(RESOLUTION - 1, ox))
            oy = Math.max(0, Math.min(RESOLUTION - 1, oy))
          }

          const p = (oy * RESOLUTION + ox) * 4
          od[p] = fgR
          od[p + 1] = fgG
          od[p + 2] = fgB
          od[p + 3] = 255
        }
      }

      ctx.putImageData(imgData, 0, 0)
      const moving =
        Math.abs(mouseTarget.x - mouseSmooth.x) > SETTLED || Math.abs(mouseTarget.y - mouseSmooth.y) > SETTLED
      if (moving) requestFrame()
    }

    const handleMouseMove = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect()
      mouseTarget.x = (e.clientX - rect.left) * (RESOLUTION / rect.width)
      mouseTarget.y = (e.clientY - rect.top) * (RESOLUTION / rect.height)
      requestFrame()
    }
    const handleMouseEnter = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect()
      const x = (e.clientX - rect.left) * (RESOLUTION / rect.width)
      const y = (e.clientY - rect.top) * (RESOLUTION / rect.height)
      mouseTarget.x = x
      mouseTarget.y = y
      mouseSmooth.x = x
      mouseSmooth.y = y
      requestFrame()
    }
    const handleMouseLeave = () => {
      mouseTarget.x = OFF_CANVAS
      mouseTarget.y = OFF_CANVAS
      requestFrame()
    }

    canvas.addEventListener('mousemove', handleMouseMove)
    canvas.addEventListener('mouseenter', handleMouseEnter)
    canvas.addEventListener('mouseleave', handleMouseLeave)

    return () => {
      cancelled = true
      redrawRef.current = null
      cancelAnimationFrame(rafId)
      themeObserver.disconnect()
      canvas.removeEventListener('mousemove', handleMouseMove)
      canvas.removeEventListener('mouseenter', handleMouseEnter)
      canvas.removeEventListener('mouseleave', handleMouseLeave)
      img.onload = null
    }
  }, [svg])

  return (
    <canvas
      ref={canvasRef}
      width={RESOLUTION}
      height={RESOLUTION}
      className={className}
      style={{ width: size, height: size, cursor: 'crosshair' }}
    />
  )
}
