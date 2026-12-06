/**
 * Colour scales of the FEM result maps (pure, no DOM): a blue → red scale for stresses and displacements and
 * a verdict scale for the safety factor (red below 1, amber 1–1,5, green from 1,5). Shared by the 3D view
 * (as a 256-texel texture sampled with the interpolated value) and the legend.
 */
export type ColorScale = 'rainbow' | 'safety'

type Stop = [number, string]

const RAINBOW: Stop[] = [
  [0, '#1f3cb4'],
  [0.18, '#1f86de'],
  [0.36, '#1fc2c4'],
  [0.52, '#6fd45a'],
  [0.68, '#e6dc3a'],
  [0.84, '#f5922e'],
  [1, '#dc2f2f'],
]

/** Largest safety factor shown with its own colour (higher values clamp to it). */
export const SAFETY_MAX = 3

const SAFETY: Stop[] = [
  [0, '#8e1b1b'],
  [0.999 / SAFETY_MAX, '#ef5350'],
  [1 / SAFETY_MAX, '#f29d38'],
  [1.499 / SAFETY_MAX, '#f2c94c'],
  [1.5 / SAFETY_MAX, '#8bd17c'],
  [2.2 / SAFETY_MAX, '#3dbb74'],
  [1, '#1f8f6a'],
]

function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function stopsOf(scale: ColorScale): Stop[] {
  return scale === 'safety' ? SAFETY : RAINBOW
}

/** RGB (0–255) at t ∈ [0, 1]. */
export function colorAt(scale: ColorScale, t: number): [number, number, number] {
  const stops = stopsOf(scale)
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0))
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i]!
    if (x <= t1) {
      const [t0, c0] = stops[i - 1]!
      const f = t1 > t0 ? (x - t0) / (t1 - t0) : 0
      const a = hex(c0)
      const b = hex(c1)
      return [Math.round(a[0] + (b[0] - a[0]) * f), Math.round(a[1] + (b[1] - a[1]) * f), Math.round(a[2] + (b[2] - a[2]) * f)]
    }
  }
  return hex(stops[stops.length - 1]![1])
}

/** 256 RGBA texels of a scale. */
export function scaleTexels(scale: ColorScale, size = 256): Uint8Array {
  const out = new Uint8Array(size * 4)
  for (let i = 0; i < size; i++) {
    const [r, g, b] = colorAt(scale, i / (size - 1))
    out.set([r, g, b, 255], 4 * i)
  }
  return out
}

/** CSS linear-gradient (bottom → top) of a scale, for the legend bar. */
export function scaleGradient(scale: ColorScale): string {
  const parts: string[] = []
  for (let i = 0; i <= 32; i++) {
    const t = i / 32
    const [r, g, b] = colorAt(scale, t)
    parts.push(`rgb(${r}, ${g}, ${b}) ${(t * 100).toFixed(1)}%`)
  }
  return `linear-gradient(to top, ${parts.join(', ')})`
}

/** Readable ticks between min and max (about `count` of them, always including both ends). */
export function ticks(min: number, max: number, count = 5): number[] {
  if (!(max > min)) return [min]
  const raw = (max - min) / Math.max(1, count - 1)
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag
  const out = [min]
  for (let v = Math.ceil(min / step) * step; v < max - step * 0.35; v += step) if (v > min + step * 0.35) out.push(v)
  out.push(max)
  return out
}
