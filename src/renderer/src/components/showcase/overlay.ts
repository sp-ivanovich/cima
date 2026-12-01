/** 2D canvas helpers for the overlays drawn over the line-art renders (labels, leaders, dimensions, tags). */

export type Pt = [number, number]

export const MONO = `'JetBrains Mono', 'Cascadia Mono', 'Cascadia Code', Consolas, monospace`

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)
/** 0..1 while t goes from a to b. */
export const seg = (t: number, a: number, b: number): number => clamp01((t - a) / (b - a))
export const smooth = (x: number): number => x * x * (3 - 2 * x)
export const inOut = (x: number): number => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)
export const outCubic = (x: number): number => 1 - Math.pow(1 - x, 3)
export const lerp = (a: number, b: number, u: number): number => a + (b - a) * u
/** Fade in at the start of a loop and out before its end. */
export const loopAlpha = (t: number, duration: number): number => smooth(seg(t, 0.05, 0.6)) * (1 - smooth(seg(t, duration - 0.75, duration - 0.08)))

/** Last font set on each context: assigning ctx.font re-parses the CSS font string, which is not free per frame. */
const fonts = new WeakMap<CanvasRenderingContext2D, string>()

export function setFont(ctx: CanvasRenderingContext2D, size: number, weight = 500, spacing = 0): void {
  const key = `${weight}|${size.toFixed(2)}|${spacing}`
  if (fonts.get(ctx) === key) return
  fonts.set(ctx, key)
  ctx.font = `${weight} ${size.toFixed(2)}px ${MONO}`
  const c = ctx as CanvasRenderingContext2D & { letterSpacing?: string }
  if ('letterSpacing' in c) c.letterSpacing = `${(spacing * size).toFixed(2)}px`
}

/** Forgets the cached font of a context (resizing a canvas resets its whole state). */
export function resetFont(ctx: CanvasRenderingContext2D): void {
  fonts.delete(ctx)
}

/** ctx.restore() that also forgets the cached font (restore may bring back another one). */
export function restore(ctx: CanvasRenderingContext2D): void {
  ctx.restore()
  fonts.delete(ctx)
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  const rr = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

/** Draws the first `progress` (0..1) of a polyline, by length. Returns the end point drawn. */
export function polyline(ctx: CanvasRenderingContext2D, pts: Pt[], progress = 1): Pt | null {
  if (pts.length < 2 || progress <= 0) return null
  let total = 0
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1])
  let left = total * clamp01(progress)
  ctx.beginPath()
  ctx.moveTo(pts[0]![0], pts[0]![1])
  let end: Pt = pts[0]!
  for (let i = 1; i < pts.length && left > 0; i++) {
    const a = pts[i - 1]!
    const b = pts[i]!
    const l = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (l <= left) {
      ctx.lineTo(b[0], b[1])
      end = b
      left -= l
    } else {
      const u = left / l
      end = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]
      ctx.lineTo(end[0], end[1])
      left = 0
    }
  }
  ctx.stroke()
  return end
}

/** Filled arrowhead with its tip at `tip`, pointing along `dir`. */
export function arrowHead(ctx: CanvasRenderingContext2D, tip: Pt, dir: Pt, size: number): void {
  const l = Math.hypot(dir[0], dir[1]) || 1
  const dx = dir[0] / l
  const dy = dir[1] / l
  const bx = tip[0] - dx * size
  const by = tip[1] - dy * size
  const w = size * 0.32
  ctx.beginPath()
  ctx.moveTo(tip[0], tip[1])
  ctx.lineTo(bx - dy * w, by + dx * w)
  ctx.lineTo(bx + dy * w, by - dx * w)
  ctx.closePath()
  ctx.fill()
}

export interface TagStyle {
  size: number
  color: string
  bg?: string
  border?: string
  padX?: number
  padY?: number
  radius?: number
  weight?: number
  spacing?: number
}

/** Measures a one-line tag. */
export function tagSize(ctx: CanvasRenderingContext2D, text: string, s: TagStyle): { w: number; h: number } {
  setFont(ctx, s.size, s.weight ?? 500, s.spacing ?? 0.04)
  const padX = s.padX ?? s.size * 0.7
  const padY = s.padY ?? s.size * 0.45
  return { w: ctx.measureText(text).width + 2 * padX, h: s.size + 2 * padY }
}

/** One-line tag whose box has its top-left corner at (x, y). */
export function drawTag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, s: TagStyle): { w: number; h: number } {
  const size = tagSize(ctx, text, s)
  const padX = s.padX ?? s.size * 0.7
  if (s.bg || s.border) {
    roundRect(ctx, x, y, size.w, size.h, s.radius ?? size.h / 2)
    if (s.bg) {
      ctx.fillStyle = s.bg
      ctx.fill()
    }
    if (s.border) {
      ctx.strokeStyle = s.border
      ctx.lineWidth = 1
      ctx.stroke()
    }
  }
  ctx.fillStyle = s.color
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText(text, x + padX, y + size.h / 2 + s.size * 0.04)
  return size
}

/** Check mark glyph (stroke) centred at (x, y). */
export function check(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  ctx.beginPath()
  ctx.moveTo(x - size * 0.45, y + size * 0.02)
  ctx.lineTo(x - size * 0.12, y + size * 0.32)
  ctx.lineTo(x + size * 0.48, y - size * 0.3)
  ctx.stroke()
}

/** Stroke colour with alpha from a #rrggbb colour. */
export function rgba(hex: string, a: number): string {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h.replace(/./g, (c) => c + c)
  const n = parseInt(h, 16) || 0
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`
}
