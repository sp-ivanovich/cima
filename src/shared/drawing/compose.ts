/**
 * Composes a drawing sheet from the projected views (computed by the geometry kernel) and the automatic
 * annotations: chooses format and scale, places the views (ISO first or third angle), lays out dimensions,
 * callouts, centre lines and sections, and draws frame, title block, notes and parts list.
 *
 * Output: an SVG string (in-app preview and PDF/SVG export) and a DrawingLayout that the CATIA drawing
 * generator reproduces as a native CATDrawing. Pure TypeScript: runs in the renderer and in tests.
 *
 * Coordinates: "view" = model mm in the view plane (u along H, v along V); "sheet" = paper mm, origin at the
 * bottom-left corner, y up (like CATIA). SVG y is flipped when writing.
 */
import type { V3 } from '../model/geometry'
import { fmtDim } from './annotate'
import {
  SHEET_FORMATS,
  SHEET_SIZES,
  STANDARD_SCALES,
  scaleText,
  type Annotation3D,
  type BomRow,
  type DrawingGeometry,
  type DrawingLayout,
  type DrawingOptions,
  type SheetFormat,
  type ViewGeometry,
  type ViewId,
} from './types'
import { DEPTH_AXIS, dot3, inViewPlane, seenEndOn, toView, viewCell } from './views'

type P2 = [number, number]
type Side = 'bottom' | 'top' | 'left' | 'right'

interface LinearItem {
  kind: 'linear'
  a: P2
  b: P2
  orient: 'h' | 'v'
  side: Side
  level: number
  value: number
  prefix?: string
}
interface InlineItem {
  kind: 'inline'
  a: P2
  b: P2
  text: string
}
interface LeaderItem {
  kind: 'leader'
  anchor: P2
  dir: P2
  lines: string[]
}
interface CenterItem {
  kind: 'center'
  c: P2
  r: number
}
interface AxisItem {
  kind: 'axis'
  a: P2
  b: P2
}
interface PitchItem {
  kind: 'pitch'
  c: P2
  r: number
}
type Item = LinearItem | InlineItem | LeaderItem | CenterItem | AxisItem | PitchItem

interface ViewPlan {
  view: ViewGeometry
  items: Item[]
  levels: Record<Side, number>
  reserve: Record<Side, number>
}

// ---------------------------------------------------------------------------
// Sheet geometry
// ---------------------------------------------------------------------------

const FRAME = { left: 20, right: 10, bottom: 10, top: 10 }
const TB_W = 180
const TB_H = 40
const GAP = 10
const LEVEL = 7
const FIRST = 9
const FONT = 'Segoe UI, Segoe UI Symbol, Arial, sans-serif'

const r2 = (n: number) => String(Math.round(n * 100) / 100)
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const textWidth = (s: string, size: number) => s.length * size * 0.56

function noteLines(geom: DrawingGeometry, opt: DrawingOptions): string[] {
  const notes = ['Cotas en mm.']
  if (opt.generalTolerance.trim()) notes.push(`Tolerancias generales no indicadas: ${opt.generalTolerance.trim()}.`)
  for (const a of geom.annotations) if (a.kind === 'note') notes.push(`${a.text}.`)
  notes.push(...opt.notes)
  return notes
}

function wrap(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/)
  const out: string[] = []
  let cur = ''
  for (const w of words) {
    if (cur && (cur + ' ' + w).length > maxChars) {
      out.push(cur)
      cur = w
    } else cur = cur ? `${cur} ${w}` : w
  }
  if (cur) out.push(cur)
  return out
}

// ---------------------------------------------------------------------------
// Planning (view coordinates, scale independent)
// ---------------------------------------------------------------------------

function viewNormal(geom: DrawingGeometry, id: ViewId): V3 {
  return geom.views.find((v) => v.id === id)?.N ?? [0, 0, 0]
}

function extentOf(geom: DrawingGeometry, axis: 0 | 1 | 2): number {
  return geom.bbox[1][axis] - geom.bbox[0][axis]
}

function axisIndex(d: V3): 0 | 1 | 2 | null {
  for (const i of [0, 1, 2] as const) if (Math.abs(Math.abs(d[i]) - 1) < 1e-6) return i
  return null
}

/** Overall extents already given by a diameter (discs, shafts): no linear overall dimension for them. */
function coveredAxes(geom: DrawingGeometry): Set<number> {
  const covered = new Set<number>()
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.01, 0.005 * Math.max(a, b))
  for (const a of geom.annotations) {
    if (a.kind === 'diameter' && !a.inner) {
      const k = axisIndex(a.axis)
      if (k === null) continue
      const others = ([0, 1, 2] as const).filter((i) => i !== k)
      if (others.every((i) => near(extentOf(geom, i), a.diameter))) others.forEach((i) => covered.add(i))
    } else if (a.kind === 'revolved') {
      const k = axisIndex(a.axis)
      if (k === null) continue
      const dmax = Math.max(...a.steps.map((s) => s.diameter))
      const others = ([0, 1, 2] as const).filter((i) => i !== k)
      if (others.every((i) => near(extentOf(geom, i), dmax))) others.forEach((i) => covered.add(i))
      if (a.breaks.length >= 2) covered.add(k)
    }
  }
  return covered
}

/** Which view shows each overall dimension, and how. */
function overallAssignment(views: Set<ViewId>): Record<0 | 1 | 2, { view: ViewId; orient: 'h' | 'v'; side: Side } | null> {
  return {
    0: views.has('front') ? { view: 'front', orient: 'h', side: 'bottom' } : views.has('top') ? { view: 'top', orient: 'h', side: 'bottom' } : null,
    2: views.has('front') ? { view: 'front', orient: 'v', side: 'left' } : views.has('side') ? { view: 'side', orient: 'v', side: 'left' } : null,
    1: views.has('top') ? { view: 'top', orient: 'v', side: 'left' } : views.has('side') ? { view: 'side', orient: 'h', side: 'bottom' } : null,
  }
}

function planView(view: ViewGeometry, geom: DrawingGeometry, opt: DrawingOptions, present: Set<ViewId>, covered: Set<number>): ViewPlan {
  const plan: ViewPlan = {
    view,
    items: [],
    levels: { bottom: 0, top: 0, left: 0, right: 0 },
    reserve: { bottom: 4, top: 4, left: 4, right: 4 },
  }
  if (view.id === 'iso') return plan
  const b = { H: view.H, V: view.V, N: view.N }
  const [umin, vmin] = view.min
  const [umax, vmax] = view.max
  const add = (it: Item) => plan.items.push(it)
  const linear = (a: P2, c: P2, orient: 'h' | 'v', side: Side, prefix?: string) => {
    const value = orient === 'h' ? Math.abs(c[0] - a[0]) : Math.abs(c[1] - a[1])
    if (value < 1e-6) return
    add({ kind: 'linear', a, b: c, orient, side, level: plan.levels[side]++, value, prefix })
  }

  if (opt.dimensions) {
    // Overall size.
    const assign = overallAssignment(present)
    for (const axis of [0, 1, 2] as const) {
      const as = assign[axis]
      if (!as || as.view !== view.id || covered.has(axis)) continue
      const lo = geom.bbox[0][axis]
      const hi = geom.bbox[1][axis]
      if (hi - lo < 1e-6) continue
      if (as.orient === 'h') {
        const u1 = lo * view.H[axis]
        const u2 = hi * view.H[axis]
        linear([Math.min(u1, u2), vmin], [Math.max(u1, u2), vmin], 'h', as.side)
      } else {
        const v1 = lo * view.V[axis]
        const v2 = hi * view.V[axis]
        linear([umin, Math.min(v1, v2)], [umin, Math.max(v1, v2)], 'v', as.side)
      }
    }
  }

  const holeCircles: Array<{ c: P2; r: number }> = []
  for (const a of geom.annotations) {
    if (a.kind === 'hole') {
      if (seenEndOn(a.axis, b)) {
        const cs = a.centers.map((p) => toView(p, b))
        cs.forEach((c) => holeCircles.push({ c, r: a.diameter / 2 }))
        if (opt.centerLines) cs.forEach((c) => add({ kind: 'center', c, r: a.diameter / 2 }))
        if (!opt.dimensions) continue
        // Callout on the upper-right hole.
        const top = cs.reduce((m, c) => (c[0] + c[1] > m[0] + m[1] ? c : m), cs[0]!)
        const k = Math.SQRT1_2
        add({ kind: 'leader', anchor: [top[0] + (a.diameter / 2) * k, top[1] + (a.diameter / 2) * k], dir: [k, k], lines: a.lines })
        if (a.pattern) {
          const pc = toView(a.pattern.center, b)
          if (opt.centerLines) add({ kind: 'pitch', c: pc, r: a.pattern.radius })
          add({
            kind: 'leader',
            anchor: [pc[0] - a.pattern.radius * k, pc[1] + a.pattern.radius * k],
            dir: [-k, k],
            lines: [`Ø${fmtDim(2 * a.pattern.radius)}`],
          })
        } else if (a.count <= 12) {
          // Coordinates of the hole centres from the left and bottom edges of the view.
          const us = [...new Set(cs.map((c) => Math.round(c[0] * 1000) / 1000))].sort((x, y) => x - y)
          const vs = [...new Set(cs.map((c) => Math.round(c[1] * 1000) / 1000))].sort((x, y) => x - y)
          if (us.length <= 5) {
            for (const u of us) {
              const c = cs.find((p) => Math.abs(p[0] - u) < 1e-3)!
              linear([umin, vmax], [u, c[1]], 'h', 'top')
            }
          }
          if (vs.length <= 5) {
            for (const v of vs) {
              const c = cs.find((p) => Math.abs(p[1] - v) < 1e-3)!
              linear([umax, vmin], [c[0], v], 'v', 'right')
            }
          }
        }
      } else if (inViewPlane(a.axis, b) && opt.centerLines) {
        // Hole seen from the side: its axis.
        const k = axisIndex(a.axis)
        const seen = new Set<string>()
        for (const p of a.centers) {
          let len = a.span ?? a.depth ?? 0
          if (!a.span && (a.through || !a.depth)) {
            if (k !== null) len = Math.abs((a.axis[k]! > 0 ? geom.bbox[1][k] : geom.bbox[0][k]) - p[k]!)
            else len = Math.max(...[0, 1, 2].map((i) => extentOf(geom, i as 0 | 1 | 2)))
          }
          const p0 = toView(p, b)
          const p1 = toView([p[0] + a.axis[0] * len, p[1] + a.axis[1] * len, p[2] + a.axis[2] * len], b)
          const key = `${p0.map((x) => x.toFixed(2))}|${p1.map((x) => x.toFixed(2))}`
          if (seen.has(key)) continue
          seen.add(key)
          add({ kind: 'axis', a: p0, b: p1 })
        }
      }
    } else if (a.kind === 'diameter' && seenEndOn(a.axis, b)) {
      const c = toView(a.center, b)
      const r = a.diameter / 2
      if (holeCircles.some((h) => Math.abs(h.r - r) < 1e-6 && Math.hypot(h.c[0] - c[0], h.c[1] - c[1]) < 1e-6)) continue
      if (opt.centerLines && !holeCircles.some((h) => Math.hypot(h.c[0] - c[0], h.c[1] - c[1]) < 1e-6)) add({ kind: 'center', c, r })
      if (!opt.dimensions) continue
      const k = Math.SQRT1_2
      // Radial leaders: outer diameters at 45°, inner ones (bores) at 135° so both can coexist.
      const dir: P2 = a.inner ? [-k, k] : [k, k]
      add({ kind: 'leader', anchor: [c[0] + dir[0] * r, c[1] + dir[1] * r], dir, lines: [`Ø${fmtDim(a.diameter)}`] })
    } else if (a.kind === 'revolved' && inViewPlane(a.axis, b)) {
      // Dimensions in a single view (front, else side, else top); the axis line in every view.
      const dimView = (['front', 'side', 'top'] as ViewId[]).find((id) => present.has(id) && inViewPlane(a.axis, { N: viewNormal(geom, id) }))
      const lo = a.breaks[0] ?? Math.min(...a.steps.map((s) => s.from))
      const hi = a.breaks[a.breaks.length - 1] ?? Math.max(...a.steps.map((s) => s.to))
      const at = (t: number, r: number): V3 => [
        a.origin[0] + a.axis[0] * t + a.radial[0] * r,
        a.origin[1] + a.axis[1] * t + a.radial[1] * r,
        a.origin[2] + a.axis[2] * t + a.radial[2] * r,
      ]
      if (opt.centerLines) add({ kind: 'axis', a: toView(at(lo, 0), b), b: toView(at(hi, 0), b) })
      if (!opt.dimensions || dimView !== view.id) continue
      for (const s of a.steps.slice(0, 6)) {
        const m = (s.from + s.to) / 2
        add({ kind: 'inline', a: toView(at(m, s.diameter / 2), b), b: toView(at(m, -s.diameter / 2), b), text: `Ø${fmtDim(s.diameter)}` })
      }
      // Axial chain of lengths on the side of the view where the axis runs.
      const horizontal = Math.abs(dot3(a.axis, view.H)) > 0.999
      const side: Side = horizontal ? 'bottom' : 'right'
      const radiusAt = (t: number) =>
        Math.max(0, ...a.steps.filter((s) => s.from - 1e-6 <= t && t <= s.to + 1e-6).map((s) => s.diameter / 2))
      const pts = a.breaks.length >= 2 && a.breaks.length <= 9 ? a.breaks : [lo, hi]
      const outer = (t: number) => toView(at(t, horizontal ? -radiusAt(t) : radiusAt(t)), b)
      const linearAlong = (t0: number, t1: number) => {
        const p0 = outer(t0)
        const p1 = outer(t1)
        if (horizontal) linear([p0[0], p0[1]], [p1[0], p1[1]], 'h', side)
        else linear([p0[0], p0[1]], [p1[0], p1[1]], 'v', side)
      }
      if (pts.length > 2) for (let i = 0; i + 1 < pts.length; i++) linearAlong(pts[i]!, pts[i + 1]!)
      linearAlong(lo, hi)
    }
  }

  // Space needed around the view (paper mm) for the dimension levels and leaders.
  for (const s of ['bottom', 'top', 'left', 'right'] as Side[]) {
    if (plan.levels[s] > 0) plan.reserve[s] = FIRST + LEVEL * (plan.levels[s] - 1) + 6
  }
  for (const it of plan.items) {
    if (it.kind !== 'leader') continue
    const w = Math.max(...it.lines.map((l) => textWidth(l, 3.5)))
    if (it.dir[0] > 0) plan.reserve.right = Math.max(plan.reserve.right, Math.min(w, 15))
    else plan.reserve.left = Math.max(plan.reserve.left, Math.min(w, 15))
    plan.reserve.top = Math.max(plan.reserve.top, 9 + 4.5 * it.lines.length)
  }
  return plan
}

// ---------------------------------------------------------------------------
// Format, scale and placement
// ---------------------------------------------------------------------------

interface Placement {
  format: SheetFormat
  W: number
  H: number
  scale: number
  origin: Map<ViewId, P2>
  fits: boolean
  bandH: number
}

/** Numbered and wrapped note rows for a sheet of width W (notes sit left of the title block). */
function noteRowsFor(notes: string[], W: number): string[] {
  const notesWidth = W - FRAME.right - TB_W - 8 - (FRAME.left + 5)
  const maxChars = Math.max(20, Math.floor(notesWidth / (3 * 0.56)))
  const rows: string[] = []
  notes.forEach((n, i) => {
    wrap(n, maxChars - 4).forEach((l, j) => rows.push(j === 0 ? `${i + 1}. ${l}` : `    ${l}`))
  })
  return rows
}

function sheetBand(notes: string[], bomCount: number, W: number): number {
  const rows = noteRowsFor(notes, W).length
  const noteH = rows ? 10 + 4.6 * rows : 0
  const bomH = bomCount ? 6 * (bomCount + 1) : 0
  return Math.max(TB_H + bomH, noteH) + 4
}

/**
 * Grid of the views: every column (row) is as wide (high) as its widest (highest) view plus the largest margins
 * needed on each side. Views of a column share their centre so the projections stay aligned.
 */
function gridSize(plans: ViewPlan[], s: number, projection: DrawingOptions['projection']) {
  const geoW = [0, 0]
  const geoH = [0, 0]
  const left = [0, 0]
  const right = [0, 0]
  const bottom = [0, 0]
  const top = [0, 0]
  for (const p of plans) {
    const { col, row } = viewCell(p.view.id, projection)
    geoW[col] = Math.max(geoW[col]!, s * (p.view.max[0] - p.view.min[0]))
    geoH[row] = Math.max(geoH[row]!, s * (p.view.max[1] - p.view.min[1]))
    left[col] = Math.max(left[col]!, p.reserve.left)
    right[col] = Math.max(right[col]!, p.reserve.right)
    bottom[row] = Math.max(bottom[row]!, p.reserve.bottom)
    top[row] = Math.max(top[row]!, p.reserve.top)
  }
  const used = (i: number, arr: number[]) => arr[i]! > 0
  const colW = [0, 1].map((c) => (used(c, geoW) ? left[c]! + geoW[c]! + right[c]! : 0))
  const rowH = [0, 1].map((r) => (used(r, geoH) ? top[r]! + geoH[r]! + bottom[r]! : 0))
  const cols = colW.filter((w) => w > 0).length
  const rows = rowH.filter((h) => h > 0).length
  return {
    colW,
    rowH,
    left,
    top,
    geoW,
    geoH,
    width: colW[0]! + colW[1]! + GAP * Math.max(0, cols - 1),
    height: rowH[0]! + rowH[1]! + GAP * Math.max(0, rows - 1),
  }
}

function place(plans: ViewPlan[], opt: DrawingOptions, notes: string[], bomCount: number, maxDim: number): Placement {
  const formats = opt.format === 'auto' ? SHEET_FORMATS : [opt.format]
  const autoScales = STANDARD_SCALES.filter((s) => s <= (maxDim < 15 ? 10 : 5))
  const scales = opt.scale === 'auto' ? autoScales : [opt.scale]
  const fitFor = (f: SheetFormat) => {
    const { w: W, h: H } = SHEET_SIZES[f]
    const band = sheetBand(notes, bomCount, W)
    const areaW = W - FRAME.left - FRAME.right - 8
    const areaH = H - FRAME.top - FRAME.bottom - band - 8
    for (const s of scales) {
      const g = gridSize(plans, s, opt.projection)
      if (g.width <= areaW && g.height <= areaH) return { s, fill: (g.width * g.height) / (areaW * areaH) }
    }
    return null
  }
  const results = formats.map((f) => ({ f, r: fitFor(f) }))
  let chosen = results.find((x) => x.r)?.f ?? formats[formats.length - 1]!
  let scale = results.find((x) => x.f === chosen)?.r?.s ?? scales[scales.length - 1]!
  if (opt.format === 'auto') {
    // Preference ladder: small sheets at full scale first (A4/A3 at >= 1:1), then up to A2 at >= 1:2, up to A1
    // at >= 1:5... The first rung that fits wins, with the largest scale that fits on that sheet.
    const ladder: Array<{ min: number; cap: SheetFormat }> = [
      { min: 1, cap: 'A3' },
      { min: 0.5, cap: 'A2' },
      { min: 0.2, cap: 'A1' },
      { min: 0.1, cap: 'A0' },
      { min: 0, cap: 'A0' },
    ]
    for (const rung of ladder) {
      const capIndex = SHEET_FORMATS.indexOf(rung.cap)
      const pick = results.find((x) => SHEET_FORMATS.indexOf(x.f) <= capIndex && x.r && x.r.s >= rung.min - 1e-9)
      if (pick?.r) {
        chosen = pick.f
        scale = pick.r.s
        break
      }
    }
  }
  const fits = !!results.find((x) => x.f === chosen)?.r
  const { w: W, h: H } = SHEET_SIZES[chosen]
  const bandH = sheetBand(notes, bomCount, W)
  const g = gridSize(plans, scale, opt.projection)
  const areaX0 = FRAME.left + 4
  const areaX1 = W - FRAME.right - 4
  const areaY0 = FRAME.bottom + bandH + 4
  const areaY1 = H - FRAME.top - 4
  const x0 = areaX0 + Math.max(0, (areaX1 - areaX0 - g.width) / 2)
  const yTop = areaY1 - Math.max(0, (areaY1 - areaY0 - g.height) / 2)
  const cols = g.colW.filter((w) => w > 0).length
  const origin = new Map<ViewId, P2>()
  for (const p of plans) {
    const { col, row } = viewCell(p.view.id, opt.projection)
    const colX = x0 + (col === 0 ? 0 : g.colW[0]! > 0 ? g.colW[0]! + (cols > 1 ? GAP : 0) : 0)
    const rowY = yTop - (row === 0 ? 0 : g.rowH[0]! > 0 ? g.rowH[0]! + GAP : 0)
    const cx = colX + g.left[col]! + g.geoW[col]! / 2
    const cy = rowY - g.top[row]! - g.geoH[row]! / 2
    const uc = (p.view.min[0] + p.view.max[0]) / 2
    const vc = (p.view.min[1] + p.view.max[1]) / 2
    origin.set(p.view.id, [cx - scale * uc, cy - scale * vc])
  }
  return { format: chosen, W, H, scale, origin, fits, bandH }
}

// ---------------------------------------------------------------------------
// SVG writer (sheet coordinates, y up)
// ---------------------------------------------------------------------------

class SvgSheet {
  readonly out: string[] = []
  constructor(readonly W: number, readonly H: number) {}
  Y(y: number) {
    return this.H - y
  }
  line(x1: number, y1: number, x2: number, y2: number, cls: string) {
    this.out.push(`<line class="${cls}" x1="${r2(x1)}" y1="${r2(this.Y(y1))}" x2="${r2(x2)}" y2="${r2(this.Y(y2))}"/>`)
  }
  rect(x0: number, y0: number, x1: number, y1: number, cls: string) {
    this.out.push(`<rect class="${cls}" x="${r2(x0)}" y="${r2(this.Y(y1))}" width="${r2(x1 - x0)}" height="${r2(y1 - y0)}"/>`)
  }
  circle(cx: number, cy: number, r: number, cls: string) {
    this.out.push(`<circle class="${cls}" cx="${r2(cx)}" cy="${r2(this.Y(cy))}" r="${r2(r)}"/>`)
  }
  arrow(tip: P2, dir: P2) {
    // Filled arrowhead: tip on the line end, pointing along dir (unit vector).
    const L = 3
    const w = 0.55
    const bx = tip[0] - dir[0] * L
    const by = tip[1] - dir[1] * L
    const px = -dir[1] * w
    const py = dir[0] * w
    this.out.push(
      `<path class="arrow" d="M${r2(tip[0])} ${r2(this.Y(tip[1]))}L${r2(bx + px)} ${r2(this.Y(by + py))}L${r2(bx - px)} ${r2(this.Y(by - py))}Z"/>`,
    )
  }
  text(x: number, y: number, s: string, size: number, opts: { anchor?: 'start' | 'middle' | 'end'; rotate?: number; weight?: number } = {}) {
    const rot = opts.rotate ? ` transform="rotate(${r2(opts.rotate)} ${r2(x)} ${r2(this.Y(y))})"` : ''
    const w = opts.weight ? ` font-weight="${opts.weight}"` : ''
    this.out.push(
      `<text x="${r2(x)}" y="${r2(this.Y(y))}" font-size="${size}" text-anchor="${opts.anchor ?? 'start'}"${w}${rot}>${esc(s)}</text>`,
    )
  }
  raw(s: string) {
    this.out.push(s)
  }
}

function drawLinear(svg: SvgSheet, it: LinearItem, S: (p: P2) => P2, box: { x0: number; y0: number; x1: number; y1: number }) {
  const a = S(it.a)
  const b = S(it.b)
  const off = FIRST + LEVEL * it.level
  const text = `${it.prefix ?? ''}${fmtDim(it.value)}`
  if (it.orient === 'h') {
    const y = it.side === 'bottom' ? box.y0 - off : box.y1 + off
    const dirExt = it.side === 'bottom' ? -1 : 1
    for (const p of [a, b]) svg.line(p[0], p[1] + dirExt * 1, p[0], y + dirExt * 2, 'thin')
    const [xl, xr] = a[0] <= b[0] ? [a[0], b[0]] : [b[0], a[0]]
    svg.line(xl, y, xr, y, 'thin')
    svg.arrow([xl, y], [-1, 0])
    svg.arrow([xr, y], [1, 0])
    svg.text((xl + xr) / 2, y + 1.2, text, 3.5, { anchor: 'middle' })
  } else {
    const x = it.side === 'left' ? box.x0 - off : box.x1 + off
    const dirExt = it.side === 'left' ? -1 : 1
    for (const p of [a, b]) svg.line(p[0] + dirExt * 1, p[1], x + dirExt * 2, p[1], 'thin')
    const [yb, yt] = a[1] <= b[1] ? [a[1], b[1]] : [b[1], a[1]]
    svg.line(x, yb, x, yt, 'thin')
    svg.arrow([x, yb], [0, -1])
    svg.arrow([x, yt], [0, 1])
    svg.text(x - 1.2, (yb + yt) / 2, text, 3.5, { anchor: 'middle', rotate: -90 })
  }
}

function drawInline(svg: SvgSheet, it: InlineItem, S: (p: P2) => P2) {
  const a = S(it.a)
  const b = S(it.b)
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len = Math.hypot(dx, dy)
  if (len < 1e-6) return
  const d: P2 = [dx / len, dy / len]
  svg.line(a[0], a[1], b[0], b[1], 'thin')
  svg.arrow(a, [-d[0], -d[1]])
  svg.arrow(b, d)
  let ang = (Math.atan2(dy, dx) * 180) / Math.PI
  if (ang > 90 || ang <= -90) ang += 180
  const mx = (a[0] + b[0]) / 2 - Math.sin((ang * Math.PI) / 180) * 1.2
  const my = (a[1] + b[1]) / 2 + Math.cos((ang * Math.PI) / 180) * 1.2
  svg.text(mx, my, it.text, 3.5, { anchor: 'middle', rotate: -ang })
}

type Box = { x0: number; y0: number; x1: number; y1: number }
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1

/**
 * Leader with its text outside the part: the elbow is placed just beyond the view's outline along the leader
 * direction, and moved further out while its text would overlap an earlier callout.
 */
function drawLeader(svg: SvgSheet, it: LeaderItem, S: (p: P2) => P2, view: Box, taken: Box[]): [number, number] {
  const a = S(it.anchor)
  const w = Math.max(...it.lines.map((l) => textWidth(l, 3.5))) + 2
  const right = it.dir[0] >= 0
  const tx = it.dir[0] > 1e-9 ? (view.x1 + 2 - a[0]) / it.dir[0] : it.dir[0] < -1e-9 ? (view.x0 - 2 - a[0]) / it.dir[0] : Infinity
  const ty = it.dir[1] > 1e-9 ? (view.y1 + 2 - a[1]) / it.dir[1] : it.dir[1] < -1e-9 ? (view.y0 - 2 - a[1]) / it.dir[1] : Infinity
  let t = Math.max(6, Math.min(tx, ty))
  const boxAt = (tt: number): Box => {
    const ex = a[0] + it.dir[0] * tt
    const ey = a[1] + it.dir[1] * tt
    return { x0: right ? ex : ex - w, x1: right ? ex + w : ex, y0: ey - 0.5, y1: ey + 4.5 * it.lines.length + 0.5 }
  }
  for (let i = 0; i < 30 && taken.some((b) => overlaps(b, boxAt(t))); i++) t += 2.5
  taken.push(boxAt(t))
  const elbow: P2 = [a[0] + it.dir[0] * t, a[1] + it.dir[1] * t]
  const end: P2 = [elbow[0] + (right ? w : -w), elbow[1]]
  svg.line(a[0], a[1], elbow[0], elbow[1], 'thin')
  svg.line(elbow[0], elbow[1], end[0], end[1], 'thin')
  svg.arrow(a, [-it.dir[0], -it.dir[1]])
  const x = right ? elbow[0] + 1 : elbow[0] - 1
  it.lines.forEach((l, i) => {
    const y = elbow[1] + 1.2 + 4.5 * (it.lines.length - 1 - i)
    svg.text(x, y, l, 3.5, { anchor: right ? 'start' : 'end' })
  })
  return elbow
}

/** ISO projection method symbol (truncated cone) centred at (cx, cy), about 14 x 7 mm. */
function projectionSymbol(svg: SvgSheet, cx: number, cy: number, method: DrawingOptions['projection']) {
  const cone = (x: number) => {
    svg.raw(
      `<path class="thin" d="M${r2(x - 4)} ${r2(svg.Y(cy - 1.5))}L${r2(x + 4)} ${r2(svg.Y(cy - 3))}L${r2(x + 4)} ${r2(svg.Y(cy + 3))}L${r2(x - 4)} ${r2(svg.Y(cy + 1.5))}Z"/>`,
    )
  }
  const circles = (x: number) => {
    svg.circle(x, cy, 3, 'thin')
    svg.circle(x, cy, 1.5, 'thin')
  }
  if (method === 'first') {
    cone(cx - 5)
    circles(cx + 6)
  } else {
    circles(cx - 6)
    cone(cx + 5)
  }
}

function titleBlock(svg: SvgSheet, rect: [number, number, number, number], title: DrawingLayout['title'], format: SheetFormat, method: DrawingOptions['projection']) {
  const [x0, y0, x1, y1] = rect
  svg.rect(x0, y0, x1, y1, 'frame')
  const r1 = y0 + 24
  const r2y = y0 + 12
  svg.line(x0, r1, x1, r1, 'thin')
  svg.line(x0, r2y, x1, r2y, 'thin')
  const cell = (xa: number, xb: number, ya: number, yb: number, label: string, value: string, size = 3.5) => {
    svg.line(xa, ya, xa, yb, 'thin')
    svg.text(xa + 1.5, yb - 2.6, label, 2)
    if (value) svg.text(xa + 1.5, ya + 2.4, value, size)
    return xb
  }
  // Row 1 (top): organization | title
  cell(x0, x0 + 50, r1, y1, 'Organización', title.organization ?? '')
  cell(x0 + 50, x1, r1, y1, 'Título', title.title, 5)
  // Row 2: author | date | drawing number | revision
  cell(x0, x0 + 35, r2y, r1, 'Autor', title.author ?? '')
  cell(x0 + 35, x0 + 62, r2y, r1, 'Fecha', title.date)
  cell(x0 + 62, x0 + 150, r2y, r1, 'Nº de plano', title.number)
  cell(x0 + 150, x1, r2y, r1, 'Rev.', title.revision ?? '')
  // Row 3: material | scale | format | projection | sheet
  cell(x0, x0 + 70, y0, r2y, 'Material', title.material ?? '')
  cell(x0 + 70, x0 + 95, y0, r2y, 'Escala', title.scaleText)
  cell(x0 + 95, x0 + 115, y0, r2y, 'Formato', format)
  cell(x0 + 115, x0 + 150, y0, r2y, 'Proyección', '')
  projectionSymbol(svg, x0 + 138, y0 + 4.2, method)
  cell(x0 + 150, x1, y0, r2y, 'Hoja', '1 / 1')
}

function bomTable(svg: SvgSheet, rows: BomRow[], x0: number, y0: number) {
  const cols = [
    { w: 15, label: 'Pos.' },
    { w: 95, label: 'Denominación' },
    { w: 20, label: 'Cant.' },
    { w: 50, label: 'Material' },
  ]
  const h = 6
  const n = rows.length + 1
  svg.rect(x0, y0, x0 + TB_W, y0 + h * n, 'frame')
  for (let i = 1; i < n; i++) svg.line(x0, y0 + h * i, x0 + TB_W, y0 + h * i, 'thin')
  let x = x0
  for (const c of cols) {
    if (x > x0) svg.line(x, y0, x, y0 + h * n, 'thin')
    svg.text(x + 1.5, y0 + 1.8, c.label, 2.5, { weight: 600 })
    x += c.w
  }
  rows.forEach((r, i) => {
    const y = y0 + h * (i + 1) + 1.8
    const vals = [String(r.item), r.name, String(r.qty), r.material ?? '']
    let xx = x0
    cols.forEach((c, j) => {
      svg.text(xx + 1.5, y, vals[j]!, 3)
      xx += c.w
    })
  })
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface ComposeMeta {
  /** ISO date shown in the title block (yyyy-mm-dd). */
  date: string
}

export interface ComposedDrawing {
  svg: string
  layout: DrawingLayout
}

export function composeDrawing(geom: DrawingGeometry, opt: DrawingOptions, meta: ComposeMeta): ComposedDrawing {
  const views = geom.views
  const present = new Set(views.map((v) => v.id))
  const covered = coveredAxes(geom)
  const plans = views.map((v) => planView(v, geom, opt, present, covered))
  const notes = noteLines(geom, opt)
  const maxDim = Math.max(...[0, 1, 2].map((i) => extentOf(geom, i as 0 | 1 | 2)), 1)
  const pl = views.length
    ? place(plans, opt, notes, geom.bom.length, maxDim)
    : { format: 'A4' as SheetFormat, W: 297, H: 210, scale: 1, origin: new Map(), fits: true, bandH: TB_H + 4 }
  const { W, H, scale: s } = pl
  const warnings = [...geom.warnings]
  if (!pl.fits) warnings.push(`Las vistas no caben en ${pl.format} a escala ${scaleText(s)}: elige un formato mayor o una escala menor.`)

  const svg = new SvgSheet(W, H)
  const frame: [number, number, number, number] = [FRAME.left, FRAME.bottom, W - FRAME.right, H - FRAME.top]
  const titleRect: [number, number, number, number] = [W - FRAME.right - TB_W, FRAME.bottom, W - FRAME.right, FRAME.bottom + TB_H]
  svg.rect(frame[0], frame[1], frame[2], frame[3], 'frame')

  const layoutViews: DrawingLayout['views'] = []
  /** Text boxes of the callouts already placed (sheet mm), shared by all views. */
  const taken: Box[] = []
  const callouts: DrawingLayout['callouts'] = []
  const defs: string[] = []

  for (const plan of plans) {
    const v = plan.view
    const o = pl.origin.get(v.id) as P2
    const S = (p: P2): P2 => [o[0] + s * p[0], o[1] + s * p[1]]
    const box = { x0: o[0] + s * v.min[0], y0: o[1] + s * v.min[1], x1: o[0] + s * v.max[0], y1: o[1] + s * v.max[1] }
    // Geometry (model units inside a scaled group).
    // Paths come with svg y = -v (replicad convention): no extra flip, only scale and offset.
    const tf = `matrix(${r2(s)} 0 0 ${r2(s)} ${r2(o[0])} ${r2(H - o[1])})`
    const hatchId = `hatch-${v.id}`
    if (v.hatch) {
      defs.push(
        `<pattern id="${hatchId}" patternUnits="userSpaceOnUse" width="${r2(3 / s)}" height="${r2(3 / s)}" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="${r2(3 / s)}" stroke="#000" stroke-width="${r2(0.25 / s)}"/></pattern>`,
      )
    }
    const g: string[] = [`<g transform="${tf}" fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round">`]
    if (v.hatch) g.push(`<path d="${v.hatch}" fill="url(#${hatchId})" stroke="none"/>`)
    if (v.hidden.length) {
      g.push(`<g stroke-width="${r2(0.25 / s)}" stroke-dasharray="${r2(2.5 / s)} ${r2(1.2 / s)}">`)
      for (const d of v.hidden) g.push(`<path d="${d}"/>`)
      g.push('</g>')
    }
    g.push(`<g stroke-width="${r2(0.5 / s)}">`)
    for (const d of v.visible) g.push(`<path d="${d}"/>`)
    g.push('</g></g>')
    svg.raw(g.join(''))

    for (const it of plan.items) {
      if (it.kind === 'linear') drawLinear(svg, it, S, box)
      else if (it.kind === 'inline') drawInline(svg, it, S)
      else if (it.kind === 'leader') {
        const elbow = drawLeader(svg, it, S, box, taken)
        callouts.push({ view: v.id, lines: it.lines, anchor: it.anchor, at: [(elbow[0] - o[0]) / s, (elbow[1] - o[1]) / s] })
      } else if (it.kind === 'center') {
        const c = S(it.c)
        const r = s * it.r + 2
        svg.line(c[0] - r, c[1], c[0] + r, c[1], 'center')
        svg.line(c[0], c[1] - r, c[0], c[1] + r, 'center')
      } else if (it.kind === 'axis') {
        const a = S(it.a)
        const b = S(it.b)
        const len = Math.hypot(b[0] - a[0], b[1] - a[1])
        if (len < 1e-6) continue
        const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]
        svg.line(a[0] - d[0]! * 3, a[1] - d[1]! * 3, b[0] + d[0]! * 3, b[1] + d[1]! * 3, 'center')
      } else if (it.kind === 'pitch') {
        const c = S(it.c)
        svg.circle(c[0], c[1], s * it.r, 'center')
      }
    }

    const lv: DrawingLayout['views'][number] = { id: v.id, H: v.H, V: v.V, ox: o[0], oy: o[1] }
    if (v.section) {
      svg.text((box.x0 + box.x1) / 2, box.y1 + plan.reserve.top + 1, `${v.section.label}-${v.section.label}`, 5, { anchor: 'middle', weight: 600 })
      // Cutting line in the parent view.
      const parentOrder: Record<'front' | 'top' | 'side', ViewId[]> = { front: ['top', 'side'], top: ['front', 'side'], side: ['front', 'top'] }
      const parentId = parentOrder[v.id as 'front' | 'top' | 'side'].find((id) => present.has(id))
      const parent = parentId ? views.find((x) => x.id === parentId) : undefined
      if (parent) {
        const po = pl.origin.get(parent.id) as P2
        const k = DEPTH_AXIS[v.id as 'front' | 'top' | 'side']
        const P0: V3 = [0, 0, 0]
        P0[k] = v.section.at
        const p0 = toView(P0, parent)
        // The cutting plane is a line in the parent view, along the parent axis that is not the depth axis.
        const alongU = Math.abs(parent.H[k]) < 1e-6
        const ext = 6 / s
        const pa: P2 = alongU ? [parent.min[0] - ext, p0[1]] : [p0[0], parent.min[1] - ext]
        const pb: P2 = alongU ? [parent.max[0] + ext, p0[1]] : [p0[0], parent.max[1] + ext]
        const A: P2 = [po[0] + s * pa[0], po[1] + s * pa[1]]
        const B: P2 = [po[0] + s * pb[0], po[1] + s * pb[1]]
        svg.line(A[0], A[1], B[0], B[1], 'center')
        // Kept material: away from the section view's viewer (-N), seen in the parent view.
        const kd: P2 = [-dot3(v.N, parent.H), -dot3(v.N, parent.V)]
        const t: P2 = alongU ? [1, 0] : [0, 1]
        for (const [E, sign] of [
          [A, 1],
          [B, -1],
        ] as const) {
          const e2: P2 = [E[0] + t[0] * 6 * sign, E[1] + t[1] * 6 * sign]
          svg.line(E[0], E[1], e2[0], e2[1], 'cut')
          const tip: P2 = [E[0] + t[0] * 3 * sign + kd[0] * 7, E[1] + t[1] * 3 * sign + kd[1] * 7]
          svg.line(E[0] + t[0] * 3 * sign, E[1] + t[1] * 3 * sign, tip[0], tip[1], 'thin')
          svg.arrow(tip, kd)
          svg.text(tip[0] + kd[0] * 3, tip[1] + kd[1] * 3 - 1.5, v.section.label, 5, { anchor: 'middle', weight: 600 })
        }
        // CATIA: profile in parent view coordinates; side 0 = clockwise of the profile direction.
        const cw: P2 = [t[1], -t[0]]
        const side: 0 | 1 = cw[0] * kd[0] + cw[1] * kd[1] > 0 ? 0 : 1
        lv.section = { label: v.section.label, parent: parent.id, profile: [pa[0], pa[1], pb[0], pb[1]], side }
      }
    }
    layoutViews.push(lv)
  }

  // Notes (bottom-left) and parts list (above the title block).
  const notesX = FRAME.left + 5
  const noteRows = noteRowsFor(notes, W)
  let ny = FRAME.bottom + 4 + 4.6 * noteRows.length + 5
  svg.text(notesX, ny, 'NOTAS', 3.5, { weight: 600 })
  for (const row of noteRows) {
    ny -= 4.6
    svg.text(notesX, ny, row, 3)
  }
  if (geom.bom.length) bomTable(svg, geom.bom, titleRect[0], titleRect[3])

  const title: DrawingLayout['title'] = {
    ...opt.titleBlock,
    title: opt.titleBlock.title || geom.name,
    number: opt.titleBlock.number || geom.name,
    material: opt.titleBlock.material || geom.material || '',
    date: meta.date,
    scaleText: scaleText(s),
  }
  titleBlock(svg, titleRect, title, pl.format, opt.projection)
  svg.text(FRAME.left, 5, 'Generado con CIMA', 2)

  const style = [
    '<style>',
    `text{font-family:${FONT};fill:#000}`,
    '.frame{fill:none;stroke:#000;stroke-width:.5}',
    '.thin{fill:none;stroke:#000;stroke-width:.25}',
    '.cut{fill:none;stroke:#000;stroke-width:.7}',
    '.center{fill:none;stroke:#000;stroke-width:.25;stroke-dasharray:8 1.5 1.5 1.5}',
    '.arrow{fill:#000;stroke:none}',
    '</style>',
  ].join('')
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">`,
    style,
    defs.length ? `<defs>${defs.join('')}</defs>` : '',
    `<rect x="0" y="0" width="${W}" height="${H}" fill="#fff"/>`,
    ...svg.out,
    '</svg>',
  ].join('')

  const layout: DrawingLayout = {
    format: pl.format,
    width: W,
    height: H,
    scale: s,
    projection: opt.projection,
    views: layoutViews,
    callouts,
    notes,
    title,
    bom: geom.bom,
    frame,
    titleRect,
    warnings,
  }
  return { svg: out, layout }
}
