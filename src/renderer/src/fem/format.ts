/** Number formatting of the FEM panel and legend (Spanish: decimal comma). */

const cache = new Map<string, Intl.NumberFormat>()

function nf(min: number, max: number): Intl.NumberFormat {
  const key = `${min}/${max}`
  let f = cache.get(key)
  if (!f) {
    f = new Intl.NumberFormat('es-ES', { minimumFractionDigits: min, maximumFractionDigits: max })
    cache.set(key, f)
  }
  return f
}

/** Fixed decimals (trailing zeros kept when `keep`). */
export function num(x: number | null | undefined, digits = 1, keep = false): string {
  if (x == null || !Number.isFinite(x)) return '—'
  const r = Number(x.toFixed(digits))
  return nf(keep ? digits : 0, digits).format(Object.is(r, -0) ? 0 : r)
}

/** About `sig` significant digits (0,000123 / 1,23 / 123 / 12 300). */
export function sig(x: number | null | undefined, sigDigits = 3): string {
  if (x == null || !Number.isFinite(x)) return '—'
  if (x === 0) return '0'
  const mag = Math.floor(Math.log10(Math.abs(x)))
  const digits = Math.max(0, Math.min(8, sigDigits - 1 - mag))
  return num(x, digits)
}

/** Integer with Spanish grouping (20.000). */
export function int(x: number | null | undefined): string {
  if (x == null || !Number.isFinite(x)) return '—'
  return nf(0, 0).format(Math.round(x))
}

/** Duration in seconds or minutes. */
export function duration(ms: number): string {
  if (ms < 1000) return `${int(ms)} ms`
  if (ms < 60000) return `${num(ms / 1000, ms < 10000 ? 1 : 0)} s`
  const m = Math.floor(ms / 60000)
  return `${m} min ${Math.round((ms - m * 60000) / 1000)} s`
}

/** Parses a number typed with a comma or a point. */
export function parseNum(text: string): number {
  return Number(text.trim().replace(/\s/g, '').replace(',', '.'))
}
