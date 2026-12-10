/**
 * Composes a drawing sheet from the projected views (computed by the geometry kernel) and the automatic
 * annotations: chooses format and scale, places the views (ISO first or third angle), lays out dimensions,
 * callouts, centre lines, sections and detail views, and draws frame, title block, notes and parts list.
 *
 * Output: an SVG string (in-app preview and PDF/SVG export) and a DrawingLayout that the CATIA drawing
 * generator reproduces as a native CATDrawing. Pure TypeScript: runs in the renderer and in tests.
 *
 * Coordinates: "view" = model mm in the view plane (u along H, v along V); "sheet" = paper mm, origin at the
 * bottom-left corner, y up (like CATIA). SVG y is flipped when writing.
 *
 * Dimensioning rules applied (UNE 1-039-94 "Dibujos técnicos. Acotación", equivalent to ISO 129:1985, with
 * ISO 128-20/24 lines, ISO 128-40/44/50 sections and ISO 3098 lettering):
 *  1. Dimension, extension and leader lines are thin continuous lines (0,25 mm); outlines 0,5 mm.
 *  2. Extension lines start at the outline of the feature and extend 2 mm beyond the dimension line.
 *  3. Terminations: closed filled arrowheads, 15° included angle, 3 mm long; one style on the whole sheet.
 *  4. Values 3,5 mm high (ISO 3098), parallel to their dimension line, centred and 1 mm above it (method 1):
 *     horizontal values read from the bottom of the sheet, vertical values from its right side.
 *  5. No line crosses or splits a value: a value is moved along its dimension line, or beyond its end, when an
 *     extension line, a centre line or another value is in the way.
 *  6. Without room between the extension lines the arrows go outside (pointing inwards) and, when needed, the
 *     value too, beyond the end of the dimension line.
 *  7. First dimension line 10 mm from the outline, parallel dimension lines 7 mm apart; smaller dimensions
 *     inside, larger outside (no extension line crosses a dimension line); overall dimensions outermost.
 *  8. Dimensions outside the views, in the view that shows the feature in true shape with visible lines (no
 *     dimensions to hidden lines); each feature dimensioned once: one overall dimension per axis, one callout per
 *     group of equal holes, hole positions once. No dimension line or value lies over the part: diameters of
 *     turned parts are dimensioned beside the view from the side their step can be reached without crossing the
 *     part (else with a leader), never across the view.
 *  9. Hole positions in parallel dimensioning from the same reference edges; chains are not closed (the last
 *     segment of a chain is left out when the overall dimension is given). Steps of the outline along a
 *     dimensioned direction (faces perpendicular to it, reachable from outside) get a chain that covers every
 *     segment, on the side where their extension lines do not cross the part.
 * 13. Rounded ends: when the extreme of the part along a dimensioned direction is an arc (lug, clevis, rounded
 *     end) seen in true shape, the overall dimension and the chain go to the arc's centre, not to its tangent
 *     line, and the arc gets its radius (R, leader from outside) or its diameter (Ø, full circles).
 * 10. Symbols before the value: Ø diameter, R radius, SØ / SR sphere, □ square; equal features once with "n× ".
 * 11. Leader lines are oblique, end with an arrow on an outline (holes, arcs) or a dot inside a surface, and carry
 *     their text on a short horizontal shoulder.
 * 12. Centre lines (thin long-dashed dotted) extend 2 mm beyond the feature; they may serve as extension lines,
 *     never as dimension lines.
 * Sections (ISO 128-44/50): cutting plane as a thin chain line, thick at its ends, arrows in the direction of
 * viewing and capital letters; view designated "A-A"; hatching at 45° with a spacing that suits the area, thin cut
 * faces (under 1,2 mm on paper) entirely blackened. Detail views: thin circle and capital letter on the parent view,
 * enlarged view designated "DETALLE B (5:1)" at a standard scale (ISO 5455).
 */
import type { V3 } from '../model/geometry'
import { coveredOverallAxes, fmtDim, withCount } from './annotate'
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
  type LayoutDimension,
  type SheetFormat,
  type SheetViewId,
  type ViewGeometry,
  type ViewId,
} from './types'
import { axisIndex, dot3, inViewPlane, seenEndOn, toView, viewCell } from './views'

type P2 = [number, number]
type Side = 'bottom' | 'top' | 'left' | 'right'
type Hole = Extract<Annotation3D, { kind: 'hole' }>

interface LinearItem {
  kind: 'linear'
  /** Measured points (view coordinates); the extension lines start there. */
  a: P2
  b: P2
  orient: 'h' | 'v'
  side: Side
  value: number
  prefix?: string
  level: number
}
/** Dimension between two points with extension lines along `normal` (view direction), offset in paper mm. */
interface AlignedItem {
  kind: 'aligned'
  a: P2
  b: P2
  normal: P2
  offset: number
  text: string
}
interface LeaderItem {
  kind: 'leader'
  anchor: P2
  dir: P2
  lines: string[]
  end: 'arrow' | 'dot'
  /** Leader to a circle (diameters, pitch circles): its angle is chosen among `prefer` (degrees) to keep clear of holes. */
  radial?: { c: P2; r: number; prefer: number[] }
}
/** Radius: line from the centre to the arc, arrow on the arc. */
interface RadiusItem {
  kind: 'radius'
  c: P2
  p: P2
  text: string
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
type Item = LinearItem | AlignedItem | LeaderItem | RadiusItem | CenterItem | AxisItem | PitchItem

interface ViewPlan {
  view: ViewGeometry
  items: Item[]
  levels: Record<Side, number>
  reserve: Record<Side, number>
}

/** Enlarged view of a small feature, drawn from the geometry of its parent view clipped by a circle. */
interface DetailPlan {
  label: string
  parent: ViewGeometry
  /** Centre and radius of the detail circle (parent view coordinates, model mm). */
  center: P2
  radius: number
  scale: number
  items: Item[]
}

// ---------------------------------------------------------------------------
// Sheet geometry and drawing conventions
// ---------------------------------------------------------------------------

const FRAME = { left: 20, right: 10, bottom: 10, top: 10 }
const TB_W = 180
const TB_H = 40
const GAP = 10
/** Rule 7: first dimension line and spacing between parallel dimension lines (paper mm). */
const FIRST = 10
const LEVEL = 7
/** Rule 3: arrowhead length and half width (15° included angle). */
const ARROW_L = 3
const ARROW_W = ARROW_L * Math.tan((7.5 * Math.PI) / 180)
/** Rule 4: lettering height and clearance between a value and its dimension line. */
const TEXT_H = 3.5
const TEXT_GAP = 1
/** Rule 2: extension lines beyond the dimension line. */
const EXT_OVER = 2
/** Thin cut faces under this width on paper are blackened (ISO 128-50). */
const SOLID_SECTION = 1.2
const FONT = 'Segoe UI, Segoe UI Symbol, Arial, sans-serif'

const r2 = (n: number) => String(Math.round(n * 100) / 100)
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const textWidth = (s: string, size: number) => s.length * size * 0.58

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
// Outline points of a view (to start extension lines on the outline)
// ---------------------------------------------------------------------------

/** End points of the segments of SVG path data (M, L, H, V, A, C, Q commands), in view coordinates (v = -y). */
function pathPoints(d: string): P2[] {
  const out: P2[] = []
  const re = /([MLHVACQSTZmlhvacqstz])([^MLHVACQSTZmlhvacqstz]*)/g
  let x = 0
  let y = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(d))) {
    const cmd = m[1]!.toUpperCase()
    const n = (m[2]!.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number)
    const step = { M: 2, L: 2, H: 1, V: 1, A: 7, C: 6, Q: 4, S: 4, T: 2, Z: 0 }[cmd] ?? 0
    if (!step) continue
    for (let i = 0; i + step <= n.length; i += step) {
      if (cmd === 'H') x = n[i]!
      else if (cmd === 'V') y = n[i]!
      else {
        x = n[i + step - 2]!
        y = n[i + step - 1]!
      }
      out.push([x, -y])
    }
  }
  return out
}

/** Outline points of a view (visible edges), computed once per view. */
const outlineCache = new WeakMap<ViewGeometry, P2[]>()
function outline(view: ViewGeometry): P2[] {
  let pts = outlineCache.get(view)
  if (!pts) {
    pts = view.visible.flatMap(pathPoints)
    outlineCache.set(view, pts)
  }
  return pts
}

/**
 * Point of the outline at coordinate `c` along the axis `i` (0 = u, 1 = v) nearest to the side where the dimension
 * line goes, so that the extension line starts on the outline. Falls back to the view box.
 */
function outlineAt(view: ViewGeometry, i: 0 | 1, c: number, side: Side): P2 {
  const j = i === 0 ? 1 : 0
  const tol = 1e-3 * Math.max(1, Math.abs(c)) + 1e-4
  const pts = outline(view).filter((p) => Math.abs(p[i] - c) <= tol)
  const lowSide = side === 'bottom' || side === 'left'
  if (pts.length) {
    const best = pts.reduce((m, p) => (lowSide ? (p[j] < m[j] ? p : m) : p[j] > m[j] ? p : m), pts[0]!)
    // Exactly at c: a nearby point of a curve approximation must not change the measured value.
    const out: P2 = [0, 0]
    out[i] = c
    out[j] = best[j]
    return out
  }
  const p: P2 = [0, 0]
  p[i] = c
  p[j] = lowSide ? view.min[j] : view.max[j]
  return p
}

/** Pieces of SVG path data (view coordinates): straight lines, and chords of the curves (not straight). */
interface PathSeg {
  a: P2
  b: P2
  straight: boolean
}
function pathSegments(d: string): PathSeg[] {
  const out: PathSeg[] = []
  const re = /([MLHVACQSTZmlhvacqstz])([^MLHVACQSTZmlhvacqstz]*)/g
  let cur: P2 | null = null
  let start: P2 | null = null
  let m: RegExpExecArray | null
  while ((m = re.exec(d))) {
    const cmd = m[1]!.toUpperCase()
    const n = (m[2]!.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number)
    if (cmd === 'Z') {
      if (cur && start && Math.hypot(cur[0] - start[0], cur[1] - start[1]) > 1e-9) out.push({ a: cur, b: start, straight: true })
      cur = start
      continue
    }
    const step = { M: 2, L: 2, H: 1, V: 1, A: 7, C: 6, Q: 4, S: 4, T: 2 }[cmd] ?? 0
    if (!step) continue
    for (let i = 0; i + step <= n.length; i += step) {
      let p: P2
      if (cmd === 'H') p = [n[i]!, cur ? cur[1] : 0]
      else if (cmd === 'V') p = [cur ? cur[0] : 0, -n[i]!]
      else p = [n[i + step - 2]!, -n[i + step - 1]!]
      if (cmd === 'M' && i === 0) start = p
      else if (cur) out.push({ a: cur, b: p, straight: cmd === 'L' || cmd === 'H' || cmd === 'V' || cmd === 'M' })
      cur = p
    }
  }
  return out
}

const segCache = new WeakMap<ViewGeometry, PathSeg[]>()
function outlineSegments(view: ViewGeometry): PathSeg[] {
  let s = segCache.get(view)
  if (!s) {
    s = view.visible.flatMap(pathSegments)
    segCache.set(view, s)
  }
  return s
}

const extTol = (view: ViewGeometry) => Math.max(0.01, 1e-3 * Math.max(view.max[0] - view.min[0], view.max[1] - view.min[1]))

/** True when angle t (radians) lies on the arc from a0 through am to a1. */
function onArc(a0: number, am: number, a1: number, t: number): boolean {
  const norm = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  const span = (from: number, to: number) => norm(to - from)
  // Direction of travel: the one that passes through the middle point.
  const ccw = span(a0, am) <= span(a0, a1)
  return ccw ? span(a0, t) <= span(a0, a1) + 1e-6 : span(t, a0) <= span(a1, a0) + 1e-6
}

/**
 * Rounded end of the view along axis i (0 = u, 1 = v) at its low or high extreme (rule 13): an arc or circle of the
 * part, seen in true shape, that reaches the extreme with no flat edge there. Its centre and radius (view coords).
 */
interface RoundEnd {
  c: P2
  r: number
  /** True for a full circle (its diameter is given by its own leader). */
  circle: boolean
}
function roundEnd(view: ViewGeometry, geom: DrawingGeometry, i: 0 | 1, end: 'lo' | 'hi'): RoundEnd | null {
  const j = i === 0 ? 1 : 0
  const ext = end === 'hi' ? view.max[i] : view.min[i]
  const sign = end === 'hi' ? 1 : -1
  const tol = extTol(view)
  // A cylinder seen side-on (its axis in the view plane, across the dimensioned direction: a bush or boss on top
  // of a wall) reaches the extreme with its straight silhouette: still a rounded end, dimensioned to its axis.
  // Its diameter is given in the view where it is seen as a circle.
  const across = j === 0 ? view.H : view.V
  let sideOn: RoundEnd | null = null
  for (const a of geom.annotations) {
    if (a.kind !== 'arc' && !(a.kind === 'diameter' && !a.inner)) continue
    if (Math.abs(Math.abs(dot3(a.axis, across)) - 1) > 1e-6) continue
    // Only real rounded ends (half a turn or more): the quarter arcs of a plate's rounded corners keep the overall.
    if (a.kind === 'arc') {
      const ang = (p: V3, q: V3) => Math.acos(Math.max(-1, Math.min(1, dot3(p, q))))
      if (ang(a.from, a.mid) + ang(a.mid, a.to) < (170 * Math.PI) / 180) continue
    }
    const c = toView(a.center, view)
    const r = a.kind === 'arc' ? a.radius : a.diameter / 2
    if (Math.abs(c[i] + sign * r - ext) > tol) continue
    if (!sideOn || r > sideOn.r) sideOn = { c, r, circle: true }
  }
  if (sideOn) return sideOn
  // A flat edge at the extreme (straight side of a rounded corner): no rounded end.
  const at = outline(view).filter((p) => Math.abs(p[i] - ext) <= tol)
  if (at.length >= 2) {
    const spread = Math.max(...at.map((p) => p[j])) - Math.min(...at.map((p) => p[j]))
    if (spread > Math.max(0.05, 0.01 * (view.max[j] - view.min[j]))) return null
  }
  const target = Math.atan2(i === 1 ? sign : 0, i === 0 ? sign : 0)
  const dirView = (d: V3): number => Math.atan2(dot3(d, view.V), dot3(d, view.H))
  let best: RoundEnd | null = null
  for (const a of geom.annotations) {
    if (a.kind !== 'arc' && !(a.kind === 'diameter' && !a.inner)) continue
    if (!seenEndOn(a.axis, view)) continue
    const c = toView(a.center, view)
    const r = a.kind === 'arc' ? a.radius : a.diameter / 2
    if (Math.abs(c[i] + sign * r - ext) > tol) continue
    if (a.kind === 'arc' && !onArc(dirView(a.from), dirView(a.mid), dirView(a.to), target)) continue
    if (!best || r > best.r) best = { c, r, circle: a.kind === 'diameter' }
  }
  return best
}

/**
 * Steps of the outline along axis i (0 = u, 1 = v) strictly between lo and hi (rule 9): coordinates of straight
 * visible edges perpendicular to the axis, where the part has a planar face perpendicular to it (`planes`, view
 * coordinates: not a silhouette, a hole wall or a tangent edge), that can be reached from the given side of the view without crossing the
 * part (their extension lines stay outside it). The side that reaches more steps wins (the preferred one on a tie).
 */
function stepLevels(view: ViewGeometry, i: 0 | 1, lo: number, hi: number, prefer: Side, planes: number[]): { side: Side; levels: number[] } {
  const j = i === 0 ? 1 : 0
  const tol = extTol(view)
  if (!planes.length) return { side: prefer, levels: [] }
  const segs = outlineSegments(view)
  const minLen = Math.max(0.3, 0.02 * (view.max[j] - view.min[j]))
  const cands = segs.filter((s) => s.straight && Math.abs(s.a[i] - s.b[i]) <= tol && Math.abs(s.a[j] - s.b[j]) >= minLen && s.a[i] > lo + tol && s.a[i] < hi - tol && planes.some((c) => Math.abs(c - s.a[i]) <= tol))
  /** No outline crossed by the ray from p along j toward the side (dir = -1 low side, +1 high side). */
  const free = (p: P2, dir: number): boolean => {
    for (const s of segs) {
      const d0 = s.a[i] - p[i]
      const d1 = s.b[i] - p[i]
      if ((d0 > 0 && d1 > 0) || (d0 < 0 && d1 < 0)) continue
      if (Math.abs(d1 - d0) < 1e-12) continue
      const t = d0 / (d0 - d1)
      const x = s.a[j] + t * (s.b[j] - s.a[j])
      if ((x - p[j]) * dir > 1e-3) return false
    }
    return true
  }
  const reach = (side: Side): number[] => {
    const dir = side === 'left' || side === 'bottom' ? -1 : 1
    const lv: number[] = []
    for (const s of cands) {
      const e = (s.a[j] - s.b[j]) * dir > 0 ? s.a : s.b
      const ok = [tol, -tol].some((off) => {
        const p: P2 = [0, 0]
        p[i] = e[i] + off
        p[j] = e[j] + dir * 1e-3
        return free(p, dir)
      })
      if (ok && !lv.some((x) => Math.abs(x - s.a[i]) <= tol)) lv.push(s.a[i])
    }
    return lv.sort((a, b) => a - b)
  }
  const other: Side = prefer === 'left' ? 'right' : prefer === 'right' ? 'left' : prefer === 'bottom' ? 'top' : 'bottom'
  const a = reach(prefer)
  const b = reach(other)
  return b.length > a.length ? { side: other, levels: b } : { side: prefer, levels: a }
}

// ---------------------------------------------------------------------------
// Planning (view coordinates, scale independent)
// ---------------------------------------------------------------------------

const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.01, 0.005 * Math.max(Math.abs(a), Math.abs(b)))

function extentOf(geom: DrawingGeometry, axis: 0 | 1 | 2): number {
  return geom.bbox[1][axis] - geom.bbox[0][axis]
}

/** Overall extents already given by a diameter (discs, shafts): no linear overall dimension for them. */
const coveredAxes = (geom: DrawingGeometry) => coveredOverallAxes(geom.annotations, geom.bbox)

/** Order of preference of the views for dimensions: the main view, then the others. */
const DIM_ORDER: ViewId[] = ['front', 'top', 'side']

/**
 * Which view carries each overall dimension (rule 8: once, in the first view that shows the whole extent along that
 * axis in its plane) and whether it is horizontal or vertical there.
 */
function overallAssignment(geom: DrawingGeometry): Record<0 | 1 | 2, { view: ViewId; orient: 'h' | 'v' } | null> {
  const res: Record<0 | 1 | 2, { view: ViewId; orient: 'h' | 'v' } | null> = { 0: null, 1: null, 2: null }
  for (const k of [0, 1, 2] as const) {
    for (const id of DIM_ORDER) {
      const v = geom.views.find((x) => x.id === id)
      if (!v) continue
      const orient = Math.abs(Math.abs(v.H[k]) - 1) < 1e-6 ? 'h' : Math.abs(Math.abs(v.V[k]) - 1) < 1e-6 ? 'v' : null
      if (!orient) continue
      const i = orient === 'h' ? 0 : 1
      // A section may have lost part of the outline along that axis: then another view gives it.
      if (!near(v.max[i] - v.min[i], extentOf(geom, k))) continue
      res[k] = { view: id, orient }
      break
    }
  }
  return res
}

/** Holes seen as circles with visible lines in a view: through holes, or entry facing the viewer. */
function visibleEndOn(a: Hole, b: { N: V3 }): boolean {
  return seenEndOn(a.axis, b) && (a.through || dot3(a.axis, b.N) < 0)
}

/** Key of a hole callout without its count, to merge equal holes of different features (rule 8, 10). */
const holeKey = (a: Hole) => [withCount(a.lines, 1).join('|'), a.axis.map((x) => Math.round(x * 1e4)).join(',')].join('#')

/** Assigns dimension levels per side: shorter dimensions nearer the view, non-overlapping ones share a level. */
function assignLevels(items: Item[]): Record<Side, number> {
  const levels: Record<Side, number> = { bottom: 0, top: 0, left: 0, right: 0 }
  for (const side of ['bottom', 'top', 'left', 'right'] as Side[]) {
    const lin = items.filter((i): i is LinearItem => i.kind === 'linear' && i.side === side)
    const span = (i: LinearItem): P2 => {
      const k = i.orient === 'h' ? 0 : 1
      return [Math.min(i.a[k], i.b[k]), Math.max(i.a[k], i.b[k])]
    }
    lin.sort((p, q) => p.value - q.value)
    const rows: P2[][] = []
    for (const it of lin) {
      const [lo, hi] = span(it)
      // The nearest level where it overlaps no other dimension (a chain shares one level).
      let level = 0
      for (; level < rows.length; level++) {
        if (rows[level]!.every(([a, b]) => hi <= a + 1e-6 || lo >= b - 1e-6)) break
      }
      if (!rows[level]) rows[level] = []
      rows[level]!.push([lo, hi])
      it.level = level
    }
    levels[side] = rows.length
  }
  return levels
}

/**
 * Angles of the leaders to circles: the first preferred angle whose leader keeps clear of the holes it would
 * cross on its way out, and at least 15° away from another leader to a concentric circle (rule 11).
 */
function resolveRadialLeaders(items: Item[], holes: Array<{ c: P2; r: number }>): void {
  const chosen: Array<{ c: P2; ang: number }> = []
  const unit = (ang: number): P2 => [Math.cos((ang * Math.PI) / 180), Math.sin((ang * Math.PI) / 180)]
  for (const it of items) {
    if (it.kind !== 'leader' || !it.radial) continue
    const { c, r, prefer } = it.radial
    const ok = (ang: number) => {
      const d = unit(ang)
      for (const h of holes) {
        const v: P2 = [h.c[0] - c[0], h.c[1] - c[1]]
        if (Math.hypot(v[0], v[1]) < 1e-6) continue
        if (v[0] * d[0] + v[1] * d[1] < r - h.r) continue
        if (Math.abs(v[0] * d[1] - v[1] * d[0]) < h.r * 1.2 + 1) return false
      }
      return !chosen.some((x) => Math.hypot(x.c[0] - c[0], x.c[1] - c[1]) < 1e-6 && Math.abs(((x.ang - ang + 540) % 360) - 180) < 15)
    }
    const ang = prefer.find(ok) ?? prefer[0]!
    const d = unit(ang)
    it.dir = d
    it.anchor = [c[0] + d[0] * r, c[1] + d[1] * r]
    chosen.push({ c, ang })
  }
}

function planView(view: ViewGeometry, geom: DrawingGeometry, opt: DrawingOptions, covered: Set<number>, assign: ReturnType<typeof overallAssignment>): ViewPlan {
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
    const dup = plan.items.some(
      (x) => x.kind === 'linear' && x.orient === orient && near(x.value, value) && near(Math.min(x.a[orient === 'h' ? 0 : 1], x.b[orient === 'h' ? 0 : 1]), Math.min(a[orient === 'h' ? 0 : 1], c[orient === 'h' ? 0 : 1])),
    )
    if (dup) return
    add({ kind: 'linear', a, b: c, orient, side, level: 0, value, prefix })
  }
  /** Linear dimension between two coordinates along u (orient h) or v (orient v), from the outline. */
  const outlineDim = (orient: 'h' | 'v', c1: number, c2: number, side: Side) => {
    const i = orient === 'h' ? 0 : 1
    linear(outlineAt(view, i, Math.min(c1, c2), side), outlineAt(view, i, Math.max(c1, c2), side), orient, side)
  }

  /** Rounded ends dimensioned to their centre: their radius is given once. */
  const radiusLeaders: Array<{ end: RoundEnd; ang: number }> = []
  if (opt.dimensions) {
    for (const axis of [0, 1, 2] as const) {
      const as = assign[axis]
      if (!as || as.view !== view.id || covered.has(axis)) continue
      const lo = geom.bbox[0][axis]
      const hi = geom.bbox[1][axis]
      if (hi - lo < 1e-6) continue
      const i = as.orient === 'h' ? 0 : 1
      const D = as.orient === 'h' ? view.H[axis] : view.V[axis]
      const side: Side = as.orient === 'h' ? 'bottom' : 'left'
      // Rule 13: a rounded extreme is dimensioned to the centre of its arc.
      const ends = { lo: roundEnd(view, geom, i, 'lo'), hi: roundEnd(view, geom, i, 'hi') }
      const c1 = ends.lo ? ends.lo.c[i] : Math.min(lo * D, hi * D)
      const c2 = ends.hi ? ends.hi.c[i] : Math.max(lo * D, hi * D)
      if (c2 - c1 < 1e-6) continue
      /** Measured point at coordinate c, on the outline nearest the dimension side (on the arc for a centre). */
      const at = (c: number, s: Side): P2 => {
        const end = ends.lo && Math.abs(c - ends.lo.c[i]) < 1e-9 ? ends.lo : ends.hi && Math.abs(c - ends.hi.c[i]) < 1e-9 ? ends.hi : null
        if (!end) return outlineAt(view, i, c, s)
        const p: P2 = [end.c[0], end.c[1]]
        const k = i === 0 ? 1 : 0
        p[k] += s === 'left' || s === 'bottom' ? -end.r : end.r
        return p
      }
      // Rule 9: steps along the direction, as an open chain (the last segment is given by the overall dimension).
      const planes = (geom.planes ?? []).filter((p) => p.axis === axis).map((p) => p.at * D)
      const steps = stepLevels(view, i, c1, c2, side, planes)
      if (steps.levels.length && steps.levels.length <= 4) {
        const pts = [c1, ...steps.levels, c2]
        for (let k = 0; k + 2 < pts.length; k++) linear(at(pts[k]!, steps.side), at(pts[k + 1]!, steps.side), as.orient, steps.side)
      }
      linear(at(c1, side), at(c2, side), as.orient, side)
      for (const [e, sign] of [
        [ends.lo, -1],
        [ends.hi, 1],
      ] as const) {
        if (e && !e.circle) radiusLeaders.push({ end: e, ang: i === 0 ? (sign > 0 ? 0 : 180) : sign > 0 ? 90 : 270 })
      }
    }
  }

  // Holes seen as circles: one callout per group of equal holes, positions once for all of them.
  const holeCircles: Array<{ c: P2; r: number }> = []
  const groups = new Map<string, { a: Hole; centers: P2[]; count: number; pattern?: Hole['pattern'] }>()
  for (const a of geom.annotations) {
    if (a.kind !== 'hole') continue
    if (seenEndOn(a.axis, b)) {
      const cs = a.centers.map((p) => toView(p, b))
      cs.forEach((c) => holeCircles.push({ c, r: a.diameter / 2 }))
      if (opt.centerLines) cs.forEach((c) => add({ kind: 'center', c, r: a.diameter / 2 }))
      if (!visibleEndOn(a, b)) continue
      const key = holeKey(a) + (a.pattern ? `@${a.featureId}` : '')
      const g = groups.get(key)
      if (g) {
        g.centers.push(...cs)
        g.count += a.count
      } else groups.set(key, { a, centers: [...cs], count: a.count, pattern: a.pattern })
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
  }
  if (opt.dimensions) {
    const k = Math.SQRT1_2
    const positions: P2[] = []
    for (const g of groups.values()) {
      // Callout on the upper-right hole of the group, leader pointing at its centre (rule 11).
      const top = g.centers.reduce((m, c) => (c[0] + c[1] > m[0] + m[1] ? c : m), g.centers[0]!)
      const r = g.a.diameter / 2
      add({ kind: 'leader', anchor: [top[0] + r * k, top[1] + r * k], dir: [k, k], lines: withCount(g.a.lines, g.count), end: 'arrow' })
      if (g.pattern) {
        const pc = toView(g.pattern.center, b)
        if (opt.centerLines) add({ kind: 'pitch', c: pc, r: g.pattern.radius })
        // Pitch circle leader at 120° so it does not run along a bore leader (135°).
        add({ kind: 'leader', anchor: pc, dir: [0, 1], lines: [`Ø${fmtDim(2 * g.pattern.radius)}`], end: 'arrow', radial: { c: pc, r: g.pattern.radius, prefer: [120, 150, 105, 165, 60] } })
      } else positions.push(...g.centers)
    }
    // Hole positions: parallel dimensions from the left and bottom edges (rule 9), at most 5 per direction.
    const uniq = (xs: number[]) => [...new Set(xs.map((x) => Math.round(x * 1000) / 1000))].sort((x, y) => x - y)
    const us = uniq(positions.map((c) => c[0])).filter((u) => u > umin + 1e-3 && u < umax - 1e-3)
    const vs = uniq(positions.map((c) => c[1])).filter((v) => v > vmin + 1e-3 && v < vmax - 1e-3)
    if (us.length && us.length <= 5) {
      const ref = outlineAt(view, 0, umin, 'top')
      for (const u of us) {
        const c = positions.find((p) => Math.abs(p[0] - u) < 1e-3)!
        linear(ref, [u, c[1]], 'h', 'top')
      }
    }
    if (vs.length && vs.length <= 5) {
      const ref = outlineAt(view, 1, vmin, 'right')
      for (const v of vs) {
        const c = positions.find((p) => Math.abs(p[1] - v) < 1e-3)!
        linear(ref, [c[0], v], 'v', 'right')
      }
    }
  }

  for (const a of geom.annotations) {
    if (a.kind === 'diameter' && seenEndOn(a.axis, b)) {
      const c = toView(a.center, b)
      const r = a.diameter / 2
      if (holeCircles.some((h) => Math.abs(h.r - r) < 1e-6 && Math.hypot(h.c[0] - c[0], h.c[1] - c[1]) < 1e-6)) continue
      if (opt.centerLines && !holeCircles.some((h) => Math.hypot(h.c[0] - c[0], h.c[1] - c[1]) < 1e-6)) {
        if (!plan.items.some((x) => x.kind === 'center' && Math.hypot(x.c[0] - c[0], x.c[1] - c[1]) < 1e-6 && x.r >= r)) add({ kind: 'center', c, r })
      }
      if (!opt.dimensions) continue
      const k = Math.SQRT1_2
      // Radial leaders: outer diameters at 30°, inner ones (bores) at 135°, hole callouts at 45°: no two coincide.
      const prefer = a.inner ? [135, 150, 120, 165, 105] : [30, 45, 60, 15, 75]
      add({ kind: 'leader', anchor: c, dir: [k, k], lines: [`Ø${fmtDim(a.diameter)}`], end: 'arrow', radial: { c, r, prefer } })
    } else if (a.kind === 'revolved' && inViewPlane(a.axis, b)) {
      // Dimensions in a single view (the first one, in dimension order, with the axis in its plane).
      const dimView = DIM_ORDER.find((id) => {
        const v = geom.views.find((x) => x.id === id)
        return v && inViewPlane(a.axis, v)
      })
      const lo = a.breaks[0] ?? Math.min(...a.steps.map((s) => s.from))
      const hi = a.breaks[a.breaks.length - 1] ?? Math.max(...a.steps.map((s) => s.to))
      const at = (t: number, r: number): V3 => [
        a.origin[0] + a.axis[0] * t + a.radial[0] * r,
        a.origin[1] + a.axis[1] * t + a.radial[1] * r,
        a.origin[2] + a.axis[2] * t + a.radial[2] * r,
      ]
      if (opt.centerLines) add({ kind: 'axis', a: toView(at(lo, 0), b), b: toView(at(hi, 0), b) })
      if (!opt.dimensions || dimView !== view.id) continue
      const horizontal = Math.abs(dot3(a.axis, view.H)) > 0.999
      // Diameters beside the view (rule 8): from the side where no larger step is in the way of the extension
      // lines, measured at the end of the step on that side; else a leader to the step.
      const sgn = dot3(a.axis, horizontal ? view.H : view.V) >= 0 ? 1 : -1
      const steps = a.steps.slice(0, 6)
      for (const s of steps) {
        const r = s.diameter / 2
        const lowT = sgn > 0 ? s.from : s.to
        const highT = sgn > 0 ? s.to : s.from
        const beyond = (lowSide: boolean) =>
          a.steps.filter((o) => o !== s && (lowSide ? (sgn > 0 ? o.to <= s.from + 1e-6 : o.from >= s.to - 1e-6) : sgn > 0 ? o.from >= s.to - 1e-6 : o.to <= s.from + 1e-6))
        const reach = (lowSide: boolean) => beyond(lowSide).every((o) => o.diameter <= s.diameter + 1e-6)
        const lowOk = reach(true)
        const highOk = reach(false)
        if (lowOk || highOk) {
          const endT = (t: number) => Math.abs(t - (sgn > 0 ? lo : hi))
          const useLow = lowOk && (!highOk || endT(lowT) <= Math.abs(highT - (sgn > 0 ? hi : lo)))
          const t = useLow ? lowT : highT
          const side: Side = horizontal ? (useLow ? 'left' : 'right') : useLow ? 'bottom' : 'top'
          linear(toView(at(t, r), b), toView(at(t, -r), b), horizontal ? 'v' : 'h', side, 'Ø')
        } else {
          const p = toView(at((s.from + s.to) / 2, r), b)
          const up = toView(at((s.from + s.to) / 2, 0), b)
          const k = Math.SQRT1_2
          const out: P2 = [p[0] - up[0], p[1] - up[1]]
          const dir: P2 = horizontal ? [k, out[1] >= 0 ? k : -k] : [out[0] >= 0 ? k : -k, k]
          add({ kind: 'leader', anchor: p, dir, lines: [`Ø${fmtDim(s.diameter)}`], end: 'arrow' })
        }
      }
      // Axial lengths: an open chain plus the overall length (rule 9).
      const side: Side = horizontal ? 'bottom' : 'right'
      const pts = a.breaks.length >= 2 && a.breaks.length <= 9 ? a.breaks : [lo, hi]
      const coord = (t: number) => toView(at(t, 0), b)[horizontal ? 0 : 1]
      // Every segment of the chain but the last one, then the overall length.
      for (let i = 0; i + 2 < pts.length; i++) outlineDim(horizontal ? 'h' : 'v', coord(pts[i]!), coord(pts[i + 1]!), side)
      outlineDim(horizontal ? 'h' : 'v', coord(lo), coord(hi), side)
    } else if (a.kind === 'groove' && inViewPlane(a.axis, b) && opt.dimensions) {
      const dimView = DIM_ORDER.find((id) => {
        const v = geom.views.find((x) => x.id === id)
        return v && inViewPlane(a.axis, v)
      })
      if (dimView !== view.id) continue
      // Position of the groove from the nearer end of the part, on the side opposite to the length chain.
      const horizontal = Math.abs(dot3(a.axis, view.H)) > 0.999
      const rev = geom.annotations.find((x) => x.kind === 'revolved' && Math.abs(Math.abs(dot3(x.axis, a.axis)) - 1) < 1e-6)
      if (!rev || rev.kind !== 'revolved' || !rev.breaks.length) continue
      const e0 = rev.breaks[0]!
      const e1 = rev.breaks[rev.breaks.length - 1]!
      const pt = (t: number): V3 => [a.origin[0] + a.axis[0] * t, a.origin[1] + a.axis[1] * t, a.origin[2] + a.axis[2] * t]
      const coord = (t: number) => toView(pt(t), b)[horizontal ? 0 : 1]
      const nearEnd = Math.abs(a.from - e0) <= Math.abs(e1 - a.to) ? e0 : e1
      const wall = nearEnd === e0 ? a.from : a.to
      const side: Side = horizontal ? 'top' : 'left'
      outlineDim(horizontal ? 'h' : 'v', coord(nearEnd), coord(wall), side)
    }
  }

  // Rule 13: radius of each rounded end, leader from outside with its arrow on the arc, near the extreme.
  for (const { end, ang } of radiusLeaders) {
    if (plan.items.some((x) => x.kind === 'leader' && x.radial && Math.hypot(x.radial.c[0] - end.c[0], x.radial.c[1] - end.c[1]) < 1e-6 && Math.abs(x.radial.r - end.r) < 1e-6)) continue
    const prefer = [ang - 30, ang + 30, ang - 15, ang + 15, ang - 45, ang + 45].map((x) => (x + 360) % 360)
    add({ kind: 'leader', anchor: end.c, dir: [1, 0], lines: [`R${fmtDim(end.r)}`], end: 'arrow', radial: { c: end.c, r: end.r, prefer } })
  }
  resolveRadialLeaders(plan.items, holeCircles)
  plan.levels = assignLevels(plan.items)
  // Space needed around the view (paper mm) for the dimension levels and leaders.
  for (const s of ['bottom', 'top', 'left', 'right'] as Side[]) {
    if (plan.levels[s] > 0) plan.reserve[s] = FIRST + LEVEL * (plan.levels[s] - 1) + TEXT_H + TEXT_GAP + 2
  }
  for (const it of plan.items) {
    if (it.kind !== 'leader') continue
    const w = Math.max(...it.lines.map((l) => textWidth(l, TEXT_H)))
    if (it.dir[0] > 0) plan.reserve.right = Math.max(plan.reserve.right, w + 4)
    else plan.reserve.left = Math.max(plan.reserve.left, w + 4)
    plan.reserve.top = Math.max(plan.reserve.top, 9 + 4.5 * it.lines.length)
  }
  return plan
}

// ---------------------------------------------------------------------------
// Detail views (scale dependent)
// ---------------------------------------------------------------------------

/** Largest radius of a detail circle on paper (mm). */
const DETAIL_MAX_R = 30

/**
 * Detail views for features unreadable at the sheet scale (at most two, only when they add information):
 *  - bends of sheet-metal profiles thinner than 1 mm on paper: thickness and inner radius;
 *  - grooves of turned parts narrower than 3 mm on paper: width and bottom diameter.
 * The detail scale is the smallest standard scale (ISO 5455) that makes the feature readable.
 */
function planDetails(geom: DrawingGeometry, opt: DrawingOptions, s: number, used: Set<string>): DetailPlan[] {
  if (!opt.autoViews || geom.isAssembly) return []
  const out: DetailPlan[] = []
  const nextLabel = () => {
    for (let c = 66; c < 91; c++) {
      const l = String.fromCharCode(c)
      if (!used.has(l) && !out.some((d) => d.label === l)) return l
    }
    return 'Z'
  }
  const enlarged = (need: (ds: number) => boolean) => [...STANDARD_SCALES].reverse().find((ds) => ds >= 2 * s - 1e-9 && need(ds)) ?? null
  const principal = DIM_ORDER.map((id) => geom.views.find((v) => v.id === id)).filter((v): v is ViewGeometry => !!v)

  const bend = geom.annotations.find((a) => a.kind === 'bend')
  if (bend && bend.kind === 'bend' && bend.thickness * s < 1) {
    const parent = principal.find((v) => seenEndOn(bend.axis, v))
    const ro = bend.inner + bend.thickness
    const rr = Math.max(1.6 * ro, ro + 2.5 * bend.thickness)
    const ds = enlarged((x) => bend.thickness * x >= 4 && (ro + bend.thickness) * x <= DETAIL_MAX_R) ?? enlarged((x) => bend.thickness * x >= 2.5)
    if (parent && ds) {
      const c = toView(bend.center, parent)
      const u0 = toView(bend.from, parent)
      const u1 = toView(bend.to, parent)
      const radius = Math.max(Math.min(rr, DETAIL_MAX_R / ds), ro + 0.5 * bend.thickness)
      const items: Item[] = []
      // Inner radius from the centre, arrow on the arc, along the bisector of the bend.
      const bl = Math.hypot(u0[0] + u1[0], u0[1] + u1[1]) || 1
      const bis: P2 = [(u0[0] + u1[0]) / bl, (u0[1] + u1[1]) / bl]
      items.push({ kind: 'radius', c, p: [c[0] + bis[0] * bend.inner, c[1] + bis[1] * bend.inner], text: `R${fmtDim(bend.inner)}` })
      // Thickness across the straight wall that starts at one end of the bend.
      let tau: P2 = [-u0[1], u0[0]]
      if (tau[0] * u1[0] + tau[1] * u1[1] > 0) tau = [-tau[0], -tau[1]]
      const d = Math.max(0.35 * radius, 0.5 * bend.thickness)
      const a: P2 = [c[0] + u0[0] * bend.inner + tau[0] * d, c[1] + u0[1] * bend.inner + tau[1] * d]
      const e: P2 = [c[0] + u0[0] * ro + tau[0] * d, c[1] + u0[1] * ro + tau[1] * d]
      items.push({ kind: 'aligned', a, b: e, normal: tau, offset: 0, text: fmtDim(bend.thickness) })
      out.push({ label: nextLabel(), parent, center: c, radius, scale: ds, items })
    }
  }

  for (const g of geom.annotations) {
    if (out.length >= 2) break
    if (g.kind !== 'groove' || (g.to - g.from) * s >= 3) continue
    const parent = principal.find((v) => inViewPlane(g.axis, v))
    const w = g.to - g.from
    const depth = (g.outer - g.diameter) / 2
    const rr = Math.max(2.2 * w, 3 * depth, 1.2 * w + depth)
    const ds = enlarged((x) => w * x >= 5 && rr * x <= DETAIL_MAX_R) ?? enlarged((x) => w * x >= 3)
    if (!parent || !ds) continue
    const at = (t: number, r: number): V3 => [
      g.origin[0] + g.axis[0] * t + g.radial[0] * r,
      g.origin[1] + g.axis[1] * t + g.radial[1] * r,
      g.origin[2] + g.axis[2] * t + g.radial[2] * r,
    ]
    // The side of the axis that faces up or right in the view.
    const ro = g.outer / 2
    const up = dot3(g.radial, parent.V) + dot3(g.radial, parent.H) >= 0 ? 1 : -1
    const c = toView(at((g.from + g.to) / 2, up * ro), parent)
    const radius = Math.min(rr, DETAIL_MAX_R / ds)
    const radialView: P2 = [dot3(g.radial, parent.H) * up, dot3(g.radial, parent.V) * up]
    const items: Item[] = [
      { kind: 'aligned', a: toView(at(g.from, up * ro), parent), b: toView(at(g.to, up * ro), parent), normal: radialView, offset: 6, text: fmtDim(w) },
      {
        kind: 'leader',
        anchor: toView(at((g.from + g.to) / 2, up * (g.diameter / 2)), parent),
        // Steep (70° to the axis) so that it leaves the groove through its opening.
        dir: ((): P2 => {
          const ax: P2 = [dot3(g.axis, parent.H), dot3(g.axis, parent.V)]
          const d: P2 = [radialView[0] * 0.94 + ax[0] * 0.34, radialView[1] * 0.94 + ax[1] * 0.34]
          const l = Math.hypot(d[0], d[1]) || 1
          return [d[0] / l, d[1] / l]
        })(),
        lines: [`Ø${fmtDim(g.diameter)}`],
        end: 'arrow',
      },
    ]
    out.push({ label: nextLabel(), parent, center: c, radius, scale: ds, items })
  }
  return out
}

const detailSize = (d: DetailPlan) => {
  const r = d.radius * d.scale
  return { w: 2 * r + 24, h: 2 * r + 16 }
}

// ---------------------------------------------------------------------------
// Format, scale and placement
// ---------------------------------------------------------------------------

interface Rect {
  x0: number
  y0: number
  x1: number
  y1: number
}

interface Placement {
  format: SheetFormat
  W: number
  H: number
  scale: number
  /** Sheet position of the view origin (projection of the model origin) of each principal view. */
  origin: Map<ViewId, P2>
  /** Scale of the isometric view (smaller than the sheet scale when it only fits that way). */
  isoScale: number
  details: DetailPlan[]
  /** Sheet position of the parent-view origin as drawn in each detail view. */
  detailOrigin: Map<string, P2>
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
 * Grid of the orthographic views (main, top and side): every column (row) is as wide (high) as its widest
 * (highest) view plus the largest margins needed on each side. Views of a column share their centre so the
 * projections stay aligned. The isometric and detail views go into the free space left (see arrange).
 */
function gridSize(plans: ViewPlan[], s: number, projection: DrawingOptions['projection']) {
  const geoW = [0, 0]
  const geoH = [0, 0]
  const left = [0, 0]
  const right = [0, 0]
  const bottom = [0, 0]
  const top = [0, 0]
  for (const p of plans) {
    if (p.view.id === 'iso') continue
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

interface Arrangement {
  origin: Map<ViewId, P2>
  isoScale: number
  details: DetailPlan[]
  detailOrigin: Map<string, P2>
  /** Everything placed fits the area (false only when no scale fits and the last one is forced). */
  ok: boolean
}

const fitsIn = (w: number, h: number, r: Rect) => w <= r.x1 - r.x0 + 1e-6 && h <= r.y1 - r.y0 + 1e-6

/** Splits a free rectangle after placing a w x h box at its top-left corner: the rest below and the rest to the right. */
function splitFree(r: Rect, w: number, h: number): Rect[] {
  const out: Rect[] = []
  if (r.y1 - h - GAP - r.y0 > 5) out.push({ x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 - h - GAP })
  if (r.x1 - (r.x0 + w + GAP) > 5) out.push({ x0: r.x0 + w + GAP, y0: r.y1 - h, x1: r.x1, y1: r.y1 })
  return out
}

/**
 * Places the views in an area: the orthographic grid at the top left, then the isometric view (at the sheet scale
 * or up to two standard scales smaller) and the detail views in the free rectangles beside and below it; the
 * whole composition is finally centred. Null when the grid, the isometric view or the details do not fit.
 */
function arrange(plans: ViewPlan[], s: number, opt: DrawingOptions, area: Rect, details: DetailPlan[], force: boolean): Arrangement | null {
  const g = gridSize(plans, s, opt.projection)
  const areaW = area.x1 - area.x0
  const areaH = area.y1 - area.y0
  if (!force && (g.width > areaW + 1e-6 || g.height > areaH + 1e-6)) return null
  const x0 = area.x0
  const yTop = area.y1
  const cols = g.colW.filter((w) => w > 0).length
  const origin = new Map<ViewId, P2>()
  const boxes: Rect[] = []
  for (const p of plans) {
    if (p.view.id === 'iso') continue
    const { col, row } = viewCell(p.view.id, opt.projection)
    const colX = x0 + (col === 0 ? 0 : g.colW[0]! > 0 ? g.colW[0]! + (cols > 1 ? GAP : 0) : 0)
    const rowY = yTop - (row === 0 ? 0 : g.rowH[0]! > 0 ? g.rowH[0]! + GAP : 0)
    const cx = colX + g.left[col]! + g.geoW[col]! / 2
    const cy = rowY - g.top[row]! - g.geoH[row]! / 2
    const uc = (p.view.min[0] + p.view.max[0]) / 2
    const vc = (p.view.min[1] + p.view.max[1]) / 2
    origin.set(p.view.id, [cx - s * uc, cy - s * vc])
    boxes.push({ x0: colX, x1: colX + g.colW[col]!, y0: rowY - g.rowH[row]!, y1: rowY })
  }
  // Free space: right of the main column (below / above the side view), and right of the whole grid.
  const col1 = x0 + g.colW[0]! + (g.colW[0]! > 0 ? GAP : 0)
  const side = plans.find((p) => p.view.id === 'side')
  const sideBox = side ? boxes[plans.filter((p) => p.view.id !== 'iso').indexOf(side)] : undefined
  let free: Rect[] = []
  if (sideBox) {
    const below = { x0: col1, y0: area.y0, x1: area.x1, y1: sideBox.y0 - GAP }
    const above = { x0: col1, y0: sideBox.y1 + GAP, x1: area.x1, y1: area.y1 }
    const right = { x0: sideBox.x1 + GAP, y0: area.y0, x1: area.x1, y1: area.y1 }
    free = opt.projection === 'first' ? [below, above, right] : [above, below, right]
  } else free = [{ x0: col1, y0: area.y0, x1: area.x1, y1: area.y1 }]
  // Below the main column when there is no view there.
  const bottomOfGrid = yTop - g.height - GAP
  if (bottomOfGrid - area.y0 > 20) free.push({ x0: area.x0, y0: area.y0, x1: col1 - GAP, y1: bottomOfGrid })
  free = free.filter((r) => r.x1 - r.x0 > 5 && r.y1 - r.y0 > 5)

  let ok = true
  const placed: Array<{ r: Rect; what: 'iso' | DetailPlan }> = []
  const take = (w: number, h: number): Rect | null => {
    const i = free.findIndex((r) => fitsIn(w, h, r))
    if (i < 0) return null
    const r = free[i]!
    const box = { x0: r.x0, y0: r.y1 - h, x1: r.x0 + w, y1: r.y1 }
    free.splice(i, 1, ...splitFree(r, w, h))
    return box
  }
  let isoScale = s
  const iso = plans.find((p) => p.view.id === 'iso')
  if (iso) {
    const candidates = STANDARD_SCALES.filter((x) => x <= s + 1e-9 && x >= s / 5 - 1e-9).slice(0, 3)
    let box: Rect | null = null
    for (const si of candidates) {
      const w = si * (iso.view.max[0] - iso.view.min[0]) + 8
      const h = si * (iso.view.max[1] - iso.view.min[1]) + 8 + (si < s - 1e-9 ? 6 : 0)
      box = take(w, h)
      if (box) {
        isoScale = si
        break
      }
    }
    if (!box) {
      if (!force) return null
      ok = false
      box = { x0: col1, y0: area.y0, x1: col1 + s * (iso.view.max[0] - iso.view.min[0]) + 8, y1: area.y0 + s * (iso.view.max[1] - iso.view.min[1]) + 8 }
    }
    placed.push({ r: box, what: 'iso' })
  }
  const kept: DetailPlan[] = []
  for (const d of details) {
    const size = detailSize(d)
    const box = take(size.w, size.h)
    // A detail that does not fit asks for a larger sheet; when the sheet is forced it is left out.
    if (!box) {
      if (!force) return null
      continue
    }
    kept.push(d)
    placed.push({ r: box, what: d })
  }
  // Centre the whole composition in the area.
  const all = [...boxes, ...placed.map((p) => p.r)]
  const bx0 = Math.min(...all.map((b) => b.x0))
  const bx1 = Math.max(...all.map((b) => b.x1))
  const by0 = Math.min(...all.map((b) => b.y0))
  const by1 = Math.max(...all.map((b) => b.y1))
  const dx = Math.max(0, (areaW - (bx1 - bx0)) / 2) + (area.x0 - bx0)
  const dy = Math.min(0, -Math.max(0, (areaH - (by1 - by0)) / 2)) + (area.y1 - by1)
  for (const [id, o] of origin) origin.set(id, [o[0] + dx, o[1] + dy])
  const detailOrigin = new Map<string, P2>()
  for (const p of placed) {
    const cx = (p.r.x0 + p.r.x1) / 2 + dx
    if (p.what === 'iso') {
      const v = iso!.view
      const cy = p.r.y1 - 4 - (isoScale * (v.max[1] - v.min[1])) / 2 + dy
      origin.set('iso', [cx - isoScale * ((v.min[0] + v.max[0]) / 2), cy - isoScale * ((v.min[1] + v.max[1]) / 2)])
    } else {
      const d = p.what
      const cy = p.r.y1 - 10 - d.radius * d.scale + dy
      detailOrigin.set(d.label, [cx - d.scale * d.center[0], cy - d.scale * d.center[1]])
    }
  }
  return { origin, isoScale, details: kept, detailOrigin, ok }
}

function place(plans: ViewPlan[], geom: DrawingGeometry, opt: DrawingOptions, notes: string[], maxDim: number, usedLabels: Set<string>): Placement {
  const formats = opt.format === 'auto' ? SHEET_FORMATS : [opt.format]
  const autoScales = STANDARD_SCALES.filter((s) => s <= (maxDim < 15 ? 10 : 5))
  const scales = opt.scale === 'auto' ? autoScales : [opt.scale]
  const bomCount = geom.bom.length
  const areaOf = (f: SheetFormat): Rect => {
    const { w: W, h: H } = SHEET_SIZES[f]
    const band = sheetBand(notes, bomCount, W)
    return { x0: FRAME.left + 4, x1: W - FRAME.right - 4, y0: FRAME.bottom + band + 4, y1: H - FRAME.top - 4 }
  }
  const fitFor = (f: SheetFormat) => {
    const area = areaOf(f)
    for (const s of scales) if (arrange(plans, s, opt, area, planDetails(geom, opt, s, usedLabels), false)) return { s }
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
  const area = areaOf(chosen)
  const details = planDetails(geom, opt, scale, usedLabels)
  const arr = arrange(plans, scale, opt, area, details, false) ?? arrange(plans, scale, opt, area, details, true)!
  return { format: chosen, W, H, scale, origin: arr.origin, isoScale: arr.isoScale, details: arr.details, detailOrigin: arr.detailOrigin, fits: fits && arr.ok, bandH }
}

// ---------------------------------------------------------------------------
// SVG writer (sheet coordinates, y up) and collision registry
// ---------------------------------------------------------------------------

type Box = { x0: number; y0: number; x1: number; y1: number }
type Seg = [number, number, number, number]
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1

/** True when the segment crosses the box (Liang-Barsky clipping). */
function segHitsBox(s: Seg, b: Box): boolean {
  let t0 = 0
  let t1 = 1
  const dx = s[2] - s[0]
  const dy = s[3] - s[1]
  const tests: Array<[number, number]> = [
    [-dx, s[0] - b.x0],
    [dx, b.x1 - s[0]],
    [-dy, s[1] - b.y0],
    [dy, b.y1 - s[1]],
  ]
  for (const [p, q] of tests) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return false
    } else {
      const t = q / p
      if (p < 0) t0 = Math.max(t0, t)
      else t1 = Math.min(t1, t)
      if (t0 > t1) return false
    }
  }
  return true
}

class SvgSheet {
  readonly out: string[] = []
  /** Lines and value boxes already drawn (sheet mm): values must not be crossed by lines nor overlap (rule 5). */
  readonly segs: Seg[] = []
  readonly boxes: Box[] = []
  constructor(readonly W: number, readonly H: number) {}
  Y(y: number) {
    return this.H - y
  }
  line(x1: number, y1: number, x2: number, y2: number, cls: string, register = true) {
    this.out.push(`<line class="${cls}" x1="${r2(x1)}" y1="${r2(this.Y(y1))}" x2="${r2(x2)}" y2="${r2(this.Y(y2))}"/>`)
    if (register) this.segs.push([x1, y1, x2, y2])
  }
  rect(x0: number, y0: number, x1: number, y1: number, cls: string) {
    this.out.push(`<rect class="${cls}" x="${r2(x0)}" y="${r2(this.Y(y1))}" width="${r2(x1 - x0)}" height="${r2(y1 - y0)}"/>`)
  }
  circle(cx: number, cy: number, r: number, cls: string) {
    this.out.push(`<circle class="${cls}" cx="${r2(cx)}" cy="${r2(this.Y(cy))}" r="${r2(r)}"/>`)
  }
  dot(cx: number, cy: number) {
    this.out.push(`<circle class="arrow" cx="${r2(cx)}" cy="${r2(this.Y(cy))}" r="0.5"/>`)
  }
  /** Rule 3: filled arrowhead, tip on the line end, pointing along dir (unit vector). */
  arrow(tip: P2, dir: P2) {
    const bx = tip[0] - dir[0] * ARROW_L
    const by = tip[1] - dir[1] * ARROW_L
    const px = -dir[1] * ARROW_W
    const py = dir[0] * ARROW_W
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
  /** True when a value box is free: no registered line crosses it and no other value overlaps it. */
  /** Areas of the views (geometry): texts of one view stay out of the others. */
  readonly views: Array<{ id: string; box: Box }> = []
  /** View whose items are being drawn (its own area is not an obstacle for them). */
  current = ''
  free(b: Box, ignore: Seg[] = []): boolean {
    if (this.boxes.some((o) => overlaps(o, b))) return false
    if (this.views.some((v) => v.id !== this.current && overlaps(v.box, b))) return false
    return !this.segs.some((s) => !ignore.includes(s) && segHitsBox(s, b))
  }
}

/**
 * Places a value parallel to a dimension line from p to q (sheet mm), above it (method 1), trying the centre first,
 * then positions along the line and finally beyond its ends (rules 4 to 6). Returns the middle of the value on the
 * dimension line (sheet mm).
 */
function placeValue(svg: SvgSheet, p: P2, q: P2, text: string, own: Seg[]): P2 | null {
  const len = Math.hypot(q[0] - p[0], q[1] - p[1])
  if (len < 1e-9) return null
  let d: P2 = [(q[0] - p[0]) / len, (q[1] - p[1]) / len]
  // Readable from the bottom or the right: the text direction points right, or up for vertical lines.
  if (d[0] < -1e-9 || (Math.abs(d[0]) <= 1e-9 && d[1] < 0)) d = [-d[0], -d[1]]
  const a = p[0] * d[0] + p[1] * d[1] <= q[0] * d[0] + q[1] * d[1] ? p : q
  const nrm: P2 = [-d[1], d[0]]
  const w = textWidth(text, TEXT_H)
  const ang = (Math.atan2(d[1], d[0]) * 180) / Math.PI
  const boxAt = (t: number): Box => {
    const cx = a[0] + d[0] * t + nrm[0] * (TEXT_GAP + TEXT_H / 2)
    const cy = a[1] + d[1] * t + nrm[1] * (TEXT_GAP + TEXT_H / 2)
    const hw = (Math.abs(d[0]) * w + Math.abs(nrm[0]) * TEXT_H) / 2 + 0.3
    const hh = (Math.abs(d[1]) * w + Math.abs(nrm[1]) * TEXT_H) / 2 + 0.3
    return { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh }
  }
  const inside = len >= w + 2 * ARROW_L + 2
  const tries: number[] = []
  if (inside) {
    tries.push(len / 2)
    for (let k = 1; k <= 6; k++) {
      const off = (k * (w / 2 + 1)) / 2
      if (len / 2 + off + w / 2 <= len - 1) tries.push(len / 2 + off)
      if (len / 2 - off - w / 2 >= 1) tries.push(len / 2 - off)
    }
  }
  // Beyond the far end (to the right / top), then before the start.
  tries.push(len + ARROW_L + 1 + w / 2, -(ARROW_L + 1 + w / 2), len + ARROW_L + 6 + w / 2)
  let t = tries.find((x) => svg.free(boxAt(x), own)) ?? tries[0]!
  if (!inside && !svg.free(boxAt(t), own)) t = tries[0]!
  const cx = a[0] + d[0] * t + nrm[0] * TEXT_GAP
  const cy = a[1] + d[1] * t + nrm[1] * TEXT_GAP
  // Outside the line: extend the dimension line under the value.
  if (t > len || t < 0) {
    const e0 = t > len ? len : t - w / 2 - 0.5
    const e1 = t > len ? t + w / 2 + 0.5 : 0
    svg.line(a[0] + d[0] * e0, a[1] + d[1] * e0, a[0] + d[0] * e1, a[1] + d[1] * e1, 'thin')
  }
  svg.boxes.push(boxAt(t))
  svg.text(cx, cy, text, TEXT_H, { anchor: 'middle', rotate: -ang })
  return [a[0] + d[0] * t, a[1] + d[1] * t]
}

/** Dimension line between two sheet points with arrows inside, or outside when there is no room (rule 6). */
function dimLine(svg: SvgSheet, p: P2, q: P2): Seg {
  const len = Math.hypot(q[0] - p[0], q[1] - p[1])
  const d: P2 = [(q[0] - p[0]) / len, (q[1] - p[1]) / len]
  const seg: Seg = [p[0], p[1], q[0], q[1]]
  svg.line(p[0], p[1], q[0], q[1], 'thin')
  if (len >= 2 * ARROW_L + 1.5) {
    svg.arrow(p, [-d[0], -d[1]])
    svg.arrow(q, d)
  } else {
    svg.line(p[0] - d[0] * (ARROW_L + 2), p[1] - d[1] * (ARROW_L + 2), p[0], p[1], 'thin')
    svg.line(q[0], q[1], q[0] + d[0] * (ARROW_L + 2), q[1] + d[1] * (ARROW_L + 2), 'thin')
    svg.arrow(p, d)
    svg.arrow(q, [-d[0], -d[1]])
  }
  return seg
}

interface PendingValue {
  p: P2
  q: P2
  text: string
  own: Seg[]
  /** The dimension for the layout (view coordinates), completed with the position of its value. */
  dim?: Omit<LayoutDimension, 'view' | 'at'>
}

/** A dimension drawn on the sheet: its layout record, with the middle of its value in sheet mm. */
type DrawnDim = Omit<LayoutDimension, 'view' | 'at'> & { atSheet: P2 }

/** Lines of a linear dimension (extension lines from the outline, dimension line); the value is placed later. */
function drawLinear(svg: SvgSheet, it: LinearItem, S: (p: P2) => P2, box: Box): PendingValue {
  const a = S(it.a)
  const b = S(it.b)
  const off = FIRST + LEVEL * it.level
  const text = `${it.prefix ?? ''}${fmtDim(it.value)}`
  const own: Seg[] = []
  if (it.orient === 'h') {
    const y = it.side === 'bottom' ? box.y0 - off : box.y1 + off
    const dir = it.side === 'bottom' ? -1 : 1
    for (const p of [a, b]) {
      svg.line(p[0], p[1], p[0], y + dir * EXT_OVER, 'thin')
      own.push(svg.segs[svg.segs.length - 1]!)
    }
    const [xl, xr] = a[0] <= b[0] ? [a[0], b[0]] : [b[0], a[0]]
    own.push(dimLine(svg, [xl, y], [xr, y]))
    return { p: [xl, y], q: [xr, y], text, own, dim: { orient: 'h', a: it.a, b: it.b, value: it.value, prefix: it.prefix, text } }
  }
  const x = it.side === 'left' ? box.x0 - off : box.x1 + off
  const dir = it.side === 'left' ? -1 : 1
  for (const p of [a, b]) {
    svg.line(p[0], p[1], x + dir * EXT_OVER, p[1], 'thin')
    own.push(svg.segs[svg.segs.length - 1]!)
  }
  const [yb, yt] = a[1] <= b[1] ? [a[1], b[1]] : [b[1], a[1]]
  own.push(dimLine(svg, [x, yb], [x, yt]))
  return { p: [x, yb], q: [x, yt], text, own, dim: { orient: 'v', a: it.a, b: it.b, value: it.value, prefix: it.prefix, text } }
}

function drawAligned(svg: SvgSheet, it: AlignedItem, S: (p: P2) => P2): PendingValue | null {
  const a = S(it.a)
  const b = S(it.b)
  if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-6) return null
  const nl = Math.hypot(it.normal[0], it.normal[1]) || 1
  const n: P2 = [it.normal[0] / nl, it.normal[1] / nl]
  const own: Seg[] = []
  const pa: P2 = [a[0] + n[0] * it.offset, a[1] + n[1] * it.offset]
  const pb: P2 = [b[0] + n[0] * it.offset, b[1] + n[1] * it.offset]
  if (it.offset > 0) {
    for (const [p, e] of [
      [a, pa],
      [b, pb],
    ] as const) {
      svg.line(p[0], p[1], e[0] + n[0] * EXT_OVER, e[1] + n[1] * EXT_OVER, 'thin')
      own.push(svg.segs[svg.segs.length - 1]!)
    }
  }
  own.push(dimLine(svg, pa, pb))
  const value = Math.hypot(it.b[0] - it.a[0], it.b[1] - it.a[1])
  return { p: pa, q: pb, text: it.text, own, dim: { orient: 'a', a: it.a, b: it.b, value, text: it.text } }
}

function drawRadius(svg: SvgSheet, it: RadiusItem, S: (p: P2) => P2): DrawnDim | null {
  const c = S(it.c)
  const p = S(it.p)
  const len = Math.hypot(p[0] - c[0], p[1] - c[1])
  if (len < 1e-6) return null
  const d: P2 = [(p[0] - c[0]) / len, (p[1] - c[1]) / len]
  // The dimension line runs from beyond the centre (where the value sits, parallel to it) to the arc, with its
  // single arrow on the arc (ISO 129: radius dimension).
  const w = textWidth(it.text, TEXT_H)
  const start: P2 = [c[0] - d[0] * (w + 2 * ARROW_L + 2), c[1] - d[1] * (w + 2 * ARROW_L + 2)]
  svg.line(start[0], start[1], p[0], p[1], 'thin')
  const own = svg.segs[svg.segs.length - 1]!
  svg.arrow(p, d)
  const at = placeValue(svg, start, c, it.text, [own])
  const value = Math.hypot(it.p[0] - it.c[0], it.p[1] - it.c[1])
  return at ? { orient: 'r', a: it.c, b: it.p, value, prefix: 'R', text: it.text, atSheet: at } : null
}

/**
 * Leader with its text outside the part (rule 11): the elbow is placed just beyond the view's outline along the
 * leader direction, and moved further out while its text would overlap an earlier value or a line.
 */
function drawLeader(svg: SvgSheet, it: LeaderItem, S: (p: P2) => P2, view: Box): [number, number] {
  const a = S(it.anchor)
  const w = Math.max(...it.lines.map((l) => textWidth(l, TEXT_H))) + 2
  const right = it.dir[0] >= 0
  const tx = it.dir[0] > 1e-9 ? (view.x1 + 2 - a[0]) / it.dir[0] : it.dir[0] < -1e-9 ? (view.x0 - 2 - a[0]) / it.dir[0] : Infinity
  const ty = it.dir[1] > 1e-9 ? (view.y1 + 2 - a[1]) / it.dir[1] : it.dir[1] < -1e-9 ? (view.y0 - 2 - a[1]) / it.dir[1] : Infinity
  let t = Math.max(6, Math.min(tx, ty))
  const boxAt = (tt: number): Box => {
    const ex = a[0] + it.dir[0] * tt
    const ey = a[1] + it.dir[1] * tt
    return { x0: right ? ex : ex - w, x1: right ? ex + w : ex, y0: ey - 0.5, y1: ey + 4.5 * it.lines.length + 0.5 }
  }
  for (let i = 0; i < 30 && !svg.free(boxAt(t)); i++) t += 2.5
  svg.boxes.push(boxAt(t))
  const elbow: P2 = [a[0] + it.dir[0] * t, a[1] + it.dir[1] * t]
  const end: P2 = [elbow[0] + (right ? w : -w), elbow[1]]
  svg.line(a[0], a[1], elbow[0], elbow[1], 'thin')
  svg.line(elbow[0], elbow[1], end[0], end[1], 'thin')
  if (it.end === 'dot') svg.dot(a[0], a[1])
  else svg.arrow(a, [-it.dir[0], -it.dir[1]])
  const x = right ? elbow[0] + 1 : elbow[0] - 1
  it.lines.forEach((l, i) => {
    const y = elbow[1] + TEXT_GAP + 4.5 * (it.lines.length - 1 - i)
    svg.text(x, y, l, TEXT_H, { anchor: right ? 'start' : 'end' })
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
  svg.line(x0, r1, x1, r1, 'thin', false)
  svg.line(x0, r2y, x1, r2y, 'thin', false)
  const cell = (xa: number, xb: number, ya: number, yb: number, label: string, value: string, size = 3.5) => {
    svg.line(xa, ya, xa, yb, 'thin', false)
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
  for (let i = 1; i < n; i++) svg.line(x0, y0 + h * i, x0 + TB_W, y0 + h * i, 'thin', false)
  let x = x0
  for (const c of cols) {
    if (x > x0) svg.line(x, y0, x, y0 + h * n, 'thin', false)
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

/** View geometry (model units inside a scaled group), optionally clipped by a circle (detail views). */
function viewGroup(
  v: ViewGeometry,
  s: number,
  o: P2,
  H: number,
  defs: string[],
  idPrefix: string,
  clip?: { c: P2; r: number },
): string {
  // Paths come with svg y = -v (replicad convention): no extra flip, only scale and offset.
  const tf = `matrix(${r2(s)} 0 0 ${r2(s)} ${r2(o[0])} ${r2(H - o[1])})`
  let clipAttr = ''
  if (clip) {
    defs.push(`<clipPath id="${idPrefix}-clip"><circle cx="${r2(clip.c[0])}" cy="${r2(-clip.c[1])}" r="${r2(clip.r)}"/></clipPath>`)
    clipAttr = ` clip-path="url(#${idPrefix}-clip)"`
  }
  const g: string[] = [`<g transform="${tf}" fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round"${clipAttr}>`]
  // Hatching (ISO 128-50): 45° thin lines, spacing that suits the area; thin cut faces blackened.
  const spacings = new Map<number, string>()
  for (const h of v.hatch) {
    const wPaper = h.width * s
    if (wPaper < SOLID_SECTION) {
      g.push(`<path d="${h.d}" fill="#000" stroke="#000" stroke-width="${r2(0.12 / s)}" class="solid-section"/>`)
      continue
    }
    const sp = wPaper < 6 ? 1.5 : wPaper < 15 ? 2 : 3
    let id = spacings.get(sp)
    if (!id) {
      id = `${idPrefix}-hatch${String(sp).replace('.', '')}`
      spacings.set(sp, id)
      defs.push(
        `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${r2(sp / s)}" height="${r2(sp / s)}" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="${r2(sp / s)}" stroke="#000" stroke-width="${r2(0.25 / s)}"/></pattern>`,
      )
    }
    g.push(`<path d="${h.d}" fill="url(#${id})" stroke="none"/>`)
  }
  if (v.hidden.length) {
    g.push(`<g stroke-width="${r2(0.25 / s)}" stroke-dasharray="${r2(2.5 / s)} ${r2(1.2 / s)}">`)
    for (const d of v.hidden) g.push(`<path d="${d}"/>`)
    g.push('</g>')
  }
  g.push(`<g stroke-width="${r2(0.5 / s)}">`)
  for (const d of v.visible) g.push(`<path d="${d}"/>`)
  g.push('</g></g>')
  return g.join('')
}

/** Draws the items of a view (or detail view) and returns the callouts for the layout. */
function drawItems(svg: SvgSheet, items: Item[], S: (p: P2) => P2, box: Box, s: number): { callouts: Array<{ it: LeaderItem; elbow: P2 }>; dims: DrawnDim[] } {
  // Centre lines and axes first: values must stay clear of them (rule 5, rule 12).
  for (const it of items) {
    if (it.kind === 'center') {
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
      svg.line(a[0] - d[0]! * 2, a[1] - d[1]! * 2, b[0] + d[0]! * 2, b[1] + d[1]! * 2, 'center')
    } else if (it.kind === 'pitch') {
      const c = S(it.c)
      svg.circle(c[0], c[1], s * it.r, 'center')
    }
  }
  // All dimension lines, then their values (so that no value is crossed by a later line).
  const pending: PendingValue[] = []
  for (const it of items) {
    if (it.kind === 'linear') pending.push(drawLinear(svg, it, S, box))
    else if (it.kind === 'aligned') {
      const p = drawAligned(svg, it, S)
      if (p) pending.push(p)
    }
  }
  // Leaders before the values: a value moves out of a leader's way more easily than a leader.
  const callouts: Array<{ it: LeaderItem; elbow: P2 }> = []
  for (const it of items) if (it.kind === 'leader') callouts.push({ it, elbow: drawLeader(svg, it, S, box) })
  const dims: DrawnDim[] = []
  for (const p of pending) {
    const at = placeValue(svg, p.p, p.q, p.text, p.own)
    if (at && p.dim) dims.push({ ...p.dim, atSheet: at })
  }
  for (const it of items) {
    if (it.kind !== 'radius') continue
    const d = drawRadius(svg, it, S)
    if (d) dims.push(d)
  }
  return { callouts, dims }
}

/** Parent of a section view: a principal view in which the cutting plane is seen edge-on, the main view first. */
function sectionParent(v: ViewGeometry, views: ViewGeometry[]): ViewGeometry | undefined {
  const order: ViewId[] = v.id === 'front' ? ['top', 'side'] : ['front', 'top', 'side']
  return order.map((id) => views.find((x) => x.id === id)).find((x) => x && x.id !== v.id && Math.abs(dot3(x.N, v.N)) < 1e-6)
}

const VIEW_NAME: Record<ViewId, string> = { front: 'Alzado', top: 'Planta', side: 'Perfil', iso: 'Isométrica' }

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
  const covered = coveredAxes(geom)
  const assign = overallAssignment(geom)
  const plans = views.map((v) => planView(v, geom, opt, covered, assign))
  const notes = noteLines(geom, opt)
  const maxDim = Math.max(...[0, 1, 2].map((i) => extentOf(geom, i as 0 | 1 | 2)), 1)
  const usedLabels = new Set(views.map((v) => v.section?.label).filter((l): l is string => !!l))
  const pl: Placement = views.length
    ? place(plans, geom, opt, notes, maxDim, usedLabels)
    : { format: 'A4', W: 297, H: 210, scale: 1, origin: new Map(), isoScale: 1, details: [], detailOrigin: new Map(), fits: true, bandH: TB_H + 4 }
  const { W, H, scale: s } = pl
  const warnings = [...geom.warnings]
  if (!pl.fits) warnings.push(`Las vistas no caben en ${pl.format} a escala ${scaleText(s)}: elige un formato mayor o una escala menor.`)

  const svg = new SvgSheet(W, H)
  const frame: [number, number, number, number] = [FRAME.left, FRAME.bottom, W - FRAME.right, H - FRAME.top]
  const titleRect: [number, number, number, number] = [W - FRAME.right - TB_W, FRAME.bottom, W - FRAME.right, FRAME.bottom + TB_H]
  svg.rect(frame[0], frame[1], frame[2], frame[3], 'frame')

  const layoutViews: DrawingLayout['views'] = []
  const callouts: DrawingLayout['callouts'] = []
  const dimensions: LayoutDimension[] = []
  const defs: string[] = []
  const boxOf = (v: ViewGeometry, o: P2, k: number): Box => ({ x0: o[0] + k * v.min[0], y0: o[1] + k * v.min[1], x1: o[0] + k * v.max[0], y1: o[1] + k * v.max[1] })

  const scaleOf = (v: ViewGeometry) => (v.id === 'iso' ? pl.isoScale : s)
  /** A letter placed near a point, on the first free diagonal (rule 5 also for view and section letters). */
  const letter = (p: P2, text: string, size: number, dirs: P2[]) => {
    const w = textWidth(text, size)
    for (const d of dirs) {
      const x = p[0] + d[0] * (w / 2 + 1)
      const y = p[1] + d[1] * (size / 2 + 1) - size / 2
      const box = { x0: x - w / 2 - 0.3, y0: y - 0.3, x1: x + w / 2 + 0.3, y1: y + size + 0.3 }
      if (svg.free(box) || d === dirs[dirs.length - 1]) {
        svg.boxes.push(box)
        svg.text(x, y, text, size, { anchor: 'middle', weight: 600 })
        return
      }
    }
  }

  // 1. Geometry of every view; their areas are obstacles for the texts of the other views.
  for (const plan of plans) {
    const v = plan.view
    const o = pl.origin.get(v.id) as P2
    svg.raw(viewGroup(v, scaleOf(v), o, H, defs, `v-${v.id}`))
    svg.views.push({ id: v.id, box: boxOf(v, o, scaleOf(v)) })
  }
  for (const d of pl.details) {
    const od = pl.detailOrigin.get(d.label)!
    const c: P2 = [od[0] + d.scale * d.center[0], od[1] + d.scale * d.center[1]]
    const r = d.scale * d.radius
    svg.views.push({ id: `detail-${d.label}`, box: { x0: c[0] - r, y0: c[1] - r, x1: c[0] + r, y1: c[1] + r } })
  }
  // 2. Section designations and cutting lines (ISO 128-44), before the dimensions so that values avoid them.
  const sectionInfo = new Map<ViewId, NonNullable<DrawingLayout['views'][number]['section']>>()
  for (const plan of plans) {
    const v = plan.view
    if (!v.section) continue
    const o = pl.origin.get(v.id) as P2
    const box = boxOf(v, o, s)
    const lab = v.section.label
    const title = `${lab}-${lab}`
    const ty = box.y1 + plan.reserve.top + 1
    svg.text((box.x0 + box.x1) / 2, ty, title, 5, { anchor: 'middle', weight: 600 })
    svg.boxes.push({ x0: (box.x0 + box.x1) / 2 - textWidth(title, 5) / 2, y0: ty - 0.5, x1: (box.x0 + box.x1) / 2 + textWidth(title, 5) / 2, y1: ty + 5 })
    // Cutting line in the parent view: thin chain line, thick ends, arrows in the viewing direction.
    const parent = sectionParent(v, views)
    if (!parent) continue
    const po = pl.origin.get(parent.id) as P2
    const k = v.section.axis
    // The cutting plane is the line {p[k] = at} in the parent view: vertical when the parent's H is along k.
    const alongV = Math.abs(Math.abs(parent.H[k]) - 1) < 1e-6
    const ext = 6 / s
    const pa: P2 = alongV ? [v.section.at * parent.H[k], parent.min[1] - ext] : [parent.min[0] - ext, v.section.at * parent.V[k]]
    const pb: P2 = alongV ? [v.section.at * parent.H[k], parent.max[1] + ext] : [parent.max[0] + ext, v.section.at * parent.V[k]]
    const A: P2 = [po[0] + s * pa[0], po[1] + s * pa[1]]
    const B: P2 = [po[0] + s * pb[0], po[1] + s * pb[1]]
    svg.line(A[0], A[1], B[0], B[1], 'center')
    // Direction of viewing: from the section view's viewer into the kept material (-N), seen in the parent.
    const kd: P2 = [-dot3(v.N, parent.H), -dot3(v.N, parent.V)]
    const t: P2 = alongV ? [0, 1] : [1, 0]
    for (const [E, sign] of [
      [A, 1],
      [B, -1],
    ] as const) {
      const e2: P2 = [E[0] + t[0] * 6 * sign, E[1] + t[1] * 6 * sign]
      svg.line(E[0], E[1], e2[0], e2[1], 'cut')
      const tip: P2 = [E[0] + t[0] * 3 * sign + kd[0] * 7, E[1] + t[1] * 3 * sign + kd[1] * 7]
      svg.line(E[0] + t[0] * 3 * sign, E[1] + t[1] * 3 * sign, tip[0], tip[1], 'thin')
      svg.arrow(tip, kd)
      // The letter beyond the arrow, on the outer side of the cutting line.
      const out: P2 = [-t[0] * sign, -t[1] * sign]
      letter(tip, lab, 5, [
        [kd[0] + out[0], kd[1] + out[1]],
        [kd[0], kd[1]],
        [out[0], out[1]],
      ])
    }
    // CATIA: profile in parent view coordinates; side 0 = clockwise of the profile direction.
    const cw: P2 = [t[1], -t[0]]
    const side: 0 | 1 = cw[0] * kd[0] + cw[1] * kd[1] > 0 ? 0 : 1
    sectionInfo.set(v.id, { label: lab, parent: parent.id, profile: [pa[0], pa[1], pb[0], pb[1]], side })
  }
  // 3. Dimensions, centre lines and callouts of every view.
  for (const plan of plans) {
    const v = plan.view
    const vs = scaleOf(v)
    const o = pl.origin.get(v.id) as P2
    const S = (p: P2): P2 => [o[0] + vs * p[0], o[1] + vs * p[1]]
    const box = boxOf(v, o, vs)
    svg.current = v.id
    const drawn = drawItems(svg, plan.items, S, box, vs)
    for (const c of drawn.callouts) {
      callouts.push({ view: v.id, lines: c.it.lines, anchor: c.it.anchor, at: [(c.elbow[0] - o[0]) / vs, (c.elbow[1] - o[1]) / vs] })
    }
    for (const { atSheet, ...d } of drawn.dims) dimensions.push({ ...d, view: v.id, at: [(atSheet[0] - o[0]) / vs, (atSheet[1] - o[1]) / vs] })
    const lv: DrawingLayout['views'][number] = { id: v.id, name: VIEW_NAME[v.id], H: v.H, V: v.V, ox: o[0], oy: o[1], scale: vs }
    if (v.section) lv.name = `Sección ${v.section.label}-${v.section.label}`
    const sec = sectionInfo.get(v.id)
    if (sec) lv.section = sec
    if (v.id === 'iso' && vs < s - 1e-9) {
      // A view at another scale carries its scale (ISO 5455).
      lv.name = `Isométrica (${scaleText(vs)})`
      svg.text((box.x0 + box.x1) / 2, box.y0 - 5, `(${scaleText(vs)})`, 3.5, { anchor: 'middle' })
    }
    layoutViews.push(lv)
  }

  // 4. Detail views: circle and letter on the parent view, enlarged view with its own dimensions.
  for (const d of pl.details) {
    const po = pl.origin.get(d.parent.id) as P2
    const pc: P2 = [po[0] + s * d.center[0], po[1] + s * d.center[1]]
    const pr = s * d.radius
    svg.circle(pc[0], pc[1], pr, 'thin')
    const k = Math.SQRT1_2
    const corner = (dx: number, dy: number): P2 => [pc[0] + (pr + 1) * k * dx, pc[1] + (pr + 1) * k * dy]
    // Letter outside the circle, on a free diagonal.
    const dirs: Array<[number, number]> = [
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ]
    const free = dirs.find(([dx, dy]) => {
      const p = corner(dx, dy)
      const x = p[0] + dx * 2.5
      const y = p[1] + (dy > 0 ? 0 : -5)
      return svg.free({ x0: x - 2.5, y0: y - 0.3, x1: x + 2.5, y1: y + 5.3 })
    }) ?? dirs[0]!
    {
      const p = corner(free[0], free[1])
      const x = p[0] + free[0] * 2.5
      const y = p[1] + (free[1] > 0 ? 0 : -5)
      svg.text(x, y, d.label, 5, { anchor: 'middle', weight: 600 })
      svg.boxes.push({ x0: x - 2.5, y0: y - 0.3, x1: x + 2.5, y1: y + 5.3 })
    }
    const od = pl.detailOrigin.get(d.label)!
    const ds = d.scale
    svg.raw(viewGroup(d.parent, ds, od, H, defs, `d-${d.label}`, { c: d.center, r: d.radius }))
    const dc: P2 = [od[0] + ds * d.center[0], od[1] + ds * d.center[1]]
    svg.circle(dc[0], dc[1], ds * d.radius, 'thin')
    const name = `DETALLE ${d.label} (${scaleText(ds)})`
    svg.text(dc[0], dc[1] + ds * d.radius + 4, name, 3.5, { anchor: 'middle', weight: 600 })
    svg.boxes.push({ x0: dc[0] - textWidth(name, 3.5) / 2, y0: dc[1] + ds * d.radius + 3.5, x1: dc[0] + textWidth(name, 3.5) / 2, y1: dc[1] + ds * d.radius + 8 })
    const S = (p: P2): P2 => [od[0] + ds * p[0], od[1] + ds * p[1]]
    const box: Box = { x0: dc[0] - ds * d.radius, y0: dc[1] - ds * d.radius, x1: dc[0] + ds * d.radius, y1: dc[1] + ds * d.radius }
    const id: SheetViewId = `detail-${d.label}`
    svg.current = id
    const drawn = drawItems(svg, d.items, S, box, ds)
    for (const c of drawn.callouts) {
      callouts.push({ view: id, lines: c.it.lines, anchor: c.it.anchor, at: [(c.elbow[0] - od[0]) / ds, (c.elbow[1] - od[1]) / ds] })
    }
    for (const { atSheet, ...dd } of drawn.dims) dimensions.push({ ...dd, view: id, at: [(atSheet[0] - od[0]) / ds, (atSheet[1] - od[1]) / ds] })
    layoutViews.push({
      id,
      name: `Detalle ${d.label} (${scaleText(ds)})`,
      H: d.parent.H,
      V: d.parent.V,
      ox: od[0],
      oy: od[1],
      scale: ds,
      detail: { label: d.label, parent: d.parent.id, center: d.center, radius: d.radius },
    })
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
    orientation: geom.orientation,
    views: layoutViews,
    callouts,
    dimensions,
    hiddenLines: opt.hiddenLines,
    notes,
    title,
    bom: geom.bom,
    frame,
    titleRect,
    warnings,
  }
  return { svg: out, layout }
}
