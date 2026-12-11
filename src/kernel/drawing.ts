/**
 * Drawing views of a built model: hidden-line removal projections (OpenCascade HLR through replicad) for the
 * front, top, side and isometric views, full sections with their cut faces for hatching, the automatic
 * annotations and the parts list. Environment independent (Web Worker and Node tests).
 *
 * Also decides what depends on the solid: the orientation of the main view ("auto"), where a section cuts when
 * its position is not given, and whether an automatic section is worth drawing.
 */
import { ProjectionCamera, drawProjection, makeBox, makeCompound, makeCylinder, type Drawing, type Shape3D } from 'replicad'
import type { CadModel, Part } from '../shared/model/schema'
import { planeFrame, type V3 } from '../shared/model/geometry'
import { partContext } from '../shared/model/evaluate'
import { isWebPart, resolveSheetMetal } from '../shared/model/sheet-metal'
import { deriveAnnotations, holeHasDetail } from '../shared/drawing/annotate'
import type {
  Annotation3D,
  BomRow,
  DrawingGeometry,
  DrawingOptions,
  DrawingOrientation,
  HatchRegion,
  MainView,
  SectionSpec,
  ViewGeometry,
  ViewId,
} from '../shared/drawing/types'
import { MAIN_VIEW_DIR, axisIndex, dot3, inViewPlane, mainBasis, seenEndOn, viewBasis, type ViewBasis } from '../shared/drawing/views'
import { errorMessage, placeShape, type ModelBuildResult } from './builder'

const r3 = (n: number) => String(Math.round(n * 1000) / 1000)

function paths(d: Drawing): string[] {
  try {
    const p = d.toSVGPaths() as string[] | string[][]
    return (p as Array<string | string[]>).flat().filter((x): x is string => typeof x === 'string' && x.length > 0)
  } catch {
    return []
  }
}

function bounds2d(d: Drawing): { min: [number, number]; max: [number, number] } | null {
  try {
    const b = d.boundingBox.bounds
    const min: [number, number] = [b[0][0], b[0][1]]
    const max: [number, number] = [b[1][0], b[1][1]]
    if (![...min, ...max].every(Number.isFinite) || max[0] - min[0] < 1e-9 && max[1] - min[1] < 1e-9) return null
    return { min, max }
  } catch {
    return null
  }
}

/** 2D box of the projected 3D bounding box (fallback when HLR returns nothing). */
function projectedBox(bbox: [V3, V3], H: V3, V: V3): { min: [number, number]; max: [number, number] } {
  const us: number[] = []
  const vs: number[] = []
  for (const x of [bbox[0][0], bbox[1][0]])
    for (const y of [bbox[0][1], bbox[1][1]])
      for (const z of [bbox[0][2], bbox[1][2]]) {
        us.push(dot3([x, y, z], H))
        vs.push(dot3([x, y, z], V))
      }
  return { min: [Math.min(...us), Math.min(...vs)], max: [Math.max(...us), Math.max(...vs)] }
}

const extent = (bbox: [V3, V3], i: number) => bbox[1][i]! - bbox[0][i]!

// ---------------------------------------------------------------------------
// Orientation of the main view
// ---------------------------------------------------------------------------

const SIDE_LABEL: Record<MainView, string> = {
  front: 'frente (−Y)',
  back: 'detrás (+Y)',
  left: 'izquierda (−X)',
  right: 'derecha (+X)',
  top: 'superior (+Z)',
  bottom: 'inferior (−Z)',
}

function sideOf(axis: 0 | 1 | 2, sign: 1 | -1): MainView {
  return (Object.keys(MAIN_VIEW_DIR) as MainView[]).find((m) => MAIN_VIEW_DIR[m][axis] === sign)!
}

/** Direction of the characteristic contour: normal of the sketch of the first pad or shaft of the part. */
function contourAxis(model: CadModel, part: Part | undefined, built: ModelBuildResult): 0 | 1 | 2 | null {
  if (!part) return null
  // Sheet metal with a web and flanges: the profile (web + flanges) is seen along the edge of the first flange.
  if (isWebPart(part)) {
    try {
      const sm = resolveSheetMetal(part, partContext(model, part.id, built.resolution))
      return axisIndex(sm.flanges[0]?.e ?? sm.frame.n)
    } catch {
      return null
    }
  }
  const base = part.features.find((f) => !f.suppressed && (f.type === 'pad' || f.type === 'shaft'))
  if (!base || (base.type !== 'pad' && base.type !== 'shaft')) return null
  try {
    return axisIndex(planeFrame(base.sketch.plane, partContext(model, part.id, built.resolution)).n)
  } catch {
    return null
  }
}

/**
 * Automatic choice of the main view (alzado). Heuristic, per global axis X, Y, Z the view could look along:
 *  - projected area: the product of the two extents seen (normalised to the largest), weight 1;
 *  - holes and circular profiles seen as true circles along that axis (normalised), weight 0.8;
 *  - characteristic contour: the axis normal to the sketch of the base pad / shaft, which shows the profile in
 *    true shape, weight 0.6 (an L profile, a stepped shaft outline).
 * Only flat parts (height at most 0.3 x the smaller plan dimension: plates, flanges) may be drawn seen from above;
 * the others keep their functional position with Z up (ISO 128-30: the most informative view as the front view,
 * in the functional position). Ties keep the earlier default: Y (front), then Z, then X. Between the two sides of the chosen axis, the side the
 * holes are drilled from (their entries and heads drawn with visible lines instead of hidden ones) wins; without
 * holes: front (-Y), top (+Z) or right (+X). Turned parts are drawn with their axis horizontal and flat parts seen
 * from above with their longest side horizontal. Assemblies keep the front view (assembly position).
 */
export function chooseOrientation(
  annotations: Annotation3D[],
  bbox: [V3, V3],
  contour: 0 | 1 | 2 | null,
  isAssembly: boolean,
): { main: MainView; reason: string } {
  if (isAssembly) return { main: 'front', reason: 'conjunto: vista de frente en posición de montaje' }
  const area = [0, 1, 2].map((k) => {
    const o = [0, 1, 2].filter((i) => i !== k)
    return Math.max(extent(bbox, o[0]!), 1e-6) * Math.max(extent(bbox, o[1]!), 1e-6)
  })
  const maxArea = Math.max(...area)
  const circles = [0, 0, 0]
  /** Hole entries seen from +axis (index 0) and from -axis (index 1). */
  const entries = [0, 1, 2].map(() => [0, 0])
  for (const a of annotations) {
    if (a.kind === 'hole') {
      const k = axisIndex(a.axis)
      if (k === null) continue
      circles[k]! += a.count
      // Drilled along -axis: the entry faces +axis.
      entries[k]![a.axis[k]! < 0 ? 0 : 1]! += a.count * (a.head ? 2 : 1)
    } else if (a.kind === 'diameter') {
      const k = axisIndex(a.axis)
      if (k !== null) circles[k]! += 1
    }
  }
  const maxCircles = Math.max(1, ...circles)
  const score = [0, 1, 2].map((k) => area[k]! / maxArea + (0.8 * circles[k]!) / maxCircles + (contour === k ? 0.6 : 0))
  // Seen from above only flat parts (plates, flanges): the others keep the functional position, Z up.
  const flat = extent(bbox, 2) <= 0.3 * Math.min(extent(bbox, 0), extent(bbox, 1))
  const order: Array<0 | 1 | 2> = flat ? [1, 2, 0] : [1, 0]
  let best: 0 | 1 | 2 = 1
  for (const k of order) if (score[k]! > score[best]! + 1e-6) best = k
  const fromPlus = entries[best]![0]!
  const fromMinus = entries[best]![1]!
  const defaultSign: 1 | -1 = best === 1 ? -1 : 1
  const sign: 1 | -1 = fromPlus > fromMinus ? 1 : fromMinus > fromPlus ? -1 : defaultSign
  const main = sideOf(best, sign)
  const why: string[] = []
  if (area[best] === maxArea) why.push('mayor superficie proyectada')
  if (circles[best]! > 0 && circles[best] === Math.max(...circles)) why.push(`${circles[best]} taladro${circles[best] === 1 ? '' : 's'} o círculo${circles[best] === 1 ? '' : 's'} en verdadera forma`)
  if (contour === best) why.push('muestra el perfil de la pieza')
  if (fromPlus !== fromMinus) why.push('entradas de los taladros a la vista')
  return { main, reason: `vista desde ${SIDE_LABEL[main]}${why.length ? `: ${why.join(', ')}` : ''}` }
}

/** Axis shown horizontally in the main view: the axis of a turned part, or the longest side seen from above. */
function horizontalAxis(main: MainView, annotations: Annotation3D[], bbox: [V3, V3]): 0 | 1 | 2 | null {
  const N = MAIN_VIEW_DIR[main]
  const rev = annotations.find((a) => a.kind === 'revolved')
  if (rev && rev.kind === 'revolved') {
    const k = axisIndex(rev.axis)
    if (k !== null && Math.abs(N[k]!) < 0.5) return k
  }
  if (axisIndex(N) === 2) return extent(bbox, 1) > extent(bbox, 0) * 1.0001 ? 1 : 0
  return null
}

function resolveOrientation(opt: DrawingOptions, annotations: Annotation3D[], bbox: [V3, V3], contour: 0 | 1 | 2 | null, isAssembly: boolean) {
  let orientation: DrawingOrientation
  if (opt.orientation === 'auto') {
    const c = chooseOrientation(annotations, bbox, contour, isAssembly)
    orientation = { main: c.main, auto: true, reason: c.reason }
  } else orientation = { main: opt.orientation, auto: false }
  const basis = mainBasis(orientation.main, isAssembly ? null : horizontalAxis(orientation.main, annotations, bbox))
  return { orientation, basis }
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

/** Removes the material between the cutting plane and the viewer (the half space dot(p - P0, N) > 0). */
function cutForSection(shape: Shape3D, N: V3, axis: 0 | 1 | 2, at: number, bbox: [V3, V3]): Shape3D {
  const pad = 1 + 0.01 * Math.max(...[0, 1, 2].map((i) => extent(bbox, i)))
  const lo: V3 = [bbox[0][0] - pad, bbox[0][1] - pad, bbox[0][2] - pad]
  const hi: V3 = [bbox[1][0] + pad, bbox[1][1] + pad, bbox[1][2] + pad]
  if (N[axis]! > 0) lo[axis] = at
  else hi[axis] = at
  return shape.clone().cut(makeBox(lo, hi)) as Shape3D
}

/**
 * Cut faces (on the section plane, facing the viewer) as SVG path data of triangles in view coordinates, one region
 * per face with its characteristic width (2 x area / perimeter), used to fill thin sections solid.
 */
function hatchOf(cut: Shape3D, N: V3, axis: 0 | 1 | 2, at: number, H: V3, V: V3): HatchRegion[] {
  const out: HatchRegion[] = []
  for (const f of cut.faces) {
    try {
      if (f.geomType !== 'PLANE') continue
      const n = f.normalAt()
      if (Math.abs(n.x * N[0] + n.y * N[1] + n.z * N[2] - 1) > 1e-4) continue
      const c = f.center
      if (Math.abs([c.x, c.y, c.z][axis]! - at) > 1e-3) continue
      const m = f.mesh({ tolerance: 0.02, angularTolerance: 0.2 })
      // Same convention as replicad's toSVGPaths (SVG y = -v) so hatch and edges share one transform.
      const P = (i: number): [number, number] => {
        const p: V3 = [m.vertices[3 * i]!, m.vertices[3 * i + 1]!, m.vertices[3 * i + 2]!]
        return [dot3(p, H), -dot3(p, V)]
      }
      const d: string[] = []
      let area = 0
      const edges = new Map<string, number>()
      const edgeLen = new Map<string, number>()
      for (let t = 0; t + 2 < m.triangles.length; t += 3) {
        const ids = [m.triangles[t]!, m.triangles[t + 1]!, m.triangles[t + 2]!]
        const [a, b, e] = ids.map(P) as [[number, number], [number, number], [number, number]]
        area += Math.abs((b[0] - a[0]) * (e[1] - a[1]) - (e[0] - a[0]) * (b[1] - a[1])) / 2
        d.push(`M${r3(a[0])} ${r3(a[1])}L${r3(b[0])} ${r3(b[1])}L${r3(e[0])} ${r3(e[1])}Z`)
        for (let j = 0; j < 3; j++) {
          const i0 = ids[j]!
          const i1 = ids[(j + 1) % 3]!
          const key = i0 < i1 ? `${i0}_${i1}` : `${i1}_${i0}`
          edges.set(key, (edges.get(key) ?? 0) + 1)
          const p0 = P(i0)
          const p1 = P(i1)
          edgeLen.set(key, Math.hypot(p1[0] - p0[0], p1[1] - p0[1]))
        }
      }
      // Boundary edges (used by one triangle): perimeter, and their loops (one outer loop plus one per hole).
      let perimeter = 0
      const parent = new Map<number, number>()
      const find = (x: number): number => {
        let r = x
        while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!
        parent.set(x, r)
        return r
      }
      for (const [k, cnt] of edges) {
        if (cnt !== 1) continue
        perimeter += edgeLen.get(k)!
        const [i0, i1] = k.split('_').map(Number) as [number, number]
        if (!parent.has(i0)) parent.set(i0, i0)
        if (!parent.has(i1)) parent.set(i1, i1)
        parent.set(find(i0), find(i1))
      }
      const loops = new Set([...parent.keys()].map(find)).size
      if (area < 1e-9 || !d.length) continue
      out.push({ d: d.join(''), width: perimeter > 1e-9 ? (2 * area) / perimeter : Math.sqrt(area), area, holes: Math.max(0, loops - 1) })
    } catch {
      /* skip faces that cannot be meshed */
    }
  }
  return out
}

const hatchArea = (h: HatchRegion[]) => h.reduce((s, r) => s + r.area, 0)

/**
 * Where a section through a view should cut when the position is not given: the plane (parallel to the view) that
 * holds the most hole, bore and shaft axes (holes with heads, blind bottoms or threads count more); without any,
 * the position with the most material among the middle of the part and the middles between its parallel faces.
 */
function sectionPosition(shape: Shape3D, b: ViewBasis, k: 0 | 1 | 2, annotations: Annotation3D[], bbox: [V3, V3], onlyDetailed: boolean): { at: number; weight: number } | null {
  const mid = (bbox[0][k] + bbox[1][k]) / 2
  const cand = new Map<string, { at: number; weight: number }>()
  const add = (at: number, w: number) => {
    const key = (Math.round(at * 1000) / 1000).toFixed(3)
    const c = cand.get(key) ?? { at, weight: 0 }
    c.weight += w
    cand.set(key, c)
  }
  for (const a of annotations) {
    if (a.kind === 'hole' && inViewPlane(a.axis, b)) {
      if (onlyDetailed && !holeHasDetail(a)) continue
      for (const c of a.centers) add(c[k]!, holeHasDetail(a) ? 3 : 1)
    } else if (!onlyDetailed && a.kind === 'diameter' && inViewPlane(a.axis, b)) add(a.center[k]!, a.inner ? 2 : 1)
    else if (!onlyDetailed && a.kind === 'revolved' && inViewPlane(a.axis, b)) add(a.origin[k]!, 2)
  }
  const list = [...cand.values()].sort((p, q) => q.weight - p.weight || Math.abs(p.at - mid) - Math.abs(q.at - mid))
  if (list.length) return list[0]!
  if (onlyDetailed) return null
  // No axis to cut through: the position that cuts the most material.
  const planes = new Set<number>([bbox[0][k], bbox[1][k]])
  try {
    for (const f of shape.faces) {
      if (f.geomType !== 'PLANE') continue
      const n = f.normalAt()
      if (Math.abs(Math.abs([n.x, n.y, n.z][k]!) - 1) > 1e-6) continue
      planes.add(Math.round([f.center.x, f.center.y, f.center.z][k]! * 1000) / 1000)
    }
  } catch {
    /* faces not available: only the middle */
  }
  const sorted = [...planes].sort((p, q) => p - q)
  const mids = [mid]
  for (let i = 0; i + 1 < sorted.length; i++) if (sorted[i + 1]! - sorted[i]! > 1e-3) mids.push((sorted[i]! + sorted[i + 1]!) / 2)
  const tries = [...new Set(mids.map((m) => Math.round(m * 1000) / 1000))].sort((p, q) => Math.abs(p - mid) - Math.abs(q - mid)).slice(0, 7)
  // Most informative cut: the one that shows the most openings (holes, cavities) in the cut faces; then the middle
  // of the part (tries are sorted by distance to it); a cut through no material only as a last resort.
  let best = { at: mid, holes: -1, area: 0 }
  for (const at of tries) {
    try {
      const h = hatchOf(cutForSection(shape, b.N, k, at, bbox), b.N, k, at, b.H, b.V)
      const area = hatchArea(h)
      if (area <= 1e-9) continue
      const holes = h.reduce((s, r) => s + (r.holes ?? 0), 0)
      if (holes > best.holes) best = { at, holes, area }
    } catch {
      /* try the next one */
    }
  }
  return { at: best.at, weight: 0 }
}

/**
 * Automatic section (option autoViews, no explicit section, single parts): only when holes with heads, blind
 * bottoms or threads, or a shelled cavity, are otherwise only seen with hidden lines. The view must not show holes
 * or circular profiles as circles (the section would hide them); among the candidates the plane with the most
 * detailed hole axes wins, then the main view.
 */
function autoSection(
  shape: Shape3D,
  bases: Map<ViewId, ViewBasis>,
  annotations: Annotation3D[],
  bbox: [V3, V3],
  hasShell: boolean,
): SectionSpec | null {
  const detailed = annotations.some((a) => a.kind === 'hole' && holeHasDetail(a))
  if (!detailed && !hasShell) return null
  let best: { view: 'front' | 'top' | 'side'; at: number; score: number } | null = null
  for (const id of ['front', 'side', 'top'] as const) {
    const b = bases.get(id)
    if (!b) continue
    const k = axisIndex(b.N)
    if (k === null) continue
    const circles = annotations.some((a) => (a.kind === 'hole' || a.kind === 'diameter') && seenEndOn(a.axis, b))
    if (circles) continue
    const pos = detailed ? sectionPosition(shape, b, k, annotations, bbox, true) : null
    if (pos) {
      const score = pos.weight + (id === 'front' ? 0.5 : 0)
      if (!best || score > best.score) best = { view: id, at: pos.at, score }
    } else if (hasShell && id === 'front' && !best) {
      best = { view: id, at: NaN, score: 0.1 }
    }
  }
  if (!best) return null
  return { view: best.view, label: 'A', ...(Number.isFinite(best.at) ? { at: best.at } : {}) }
}

function project(
  shape: Shape3D,
  id: ViewId,
  b: ViewBasis,
  opt: DrawingOptions,
  section: (SectionSpec & { auto?: boolean }) | undefined,
  annotations: Annotation3D[],
  bbox: [V3, V3],
  warnings: string[],
  isAssembly: boolean,
): ViewGeometry {
  let target = shape
  let hatch: HatchRegion[] = []
  let sectionInfo: ViewGeometry['section']
  const k = axisIndex(b.N)
  if (section && id !== 'iso' && k !== null) {
    try {
      const at = section.at ?? sectionPosition(shape, b, k, annotations, bbox, false)?.at ?? (bbox[0][k] + bbox[1][k]) / 2
      target = cutForSection(shape, b.N, k, at, bbox)
      hatch = hatchOf(target, b.N, k, at, b.H, b.V)
      sectionInfo = { label: (section.label || 'A').slice(0, 2).toUpperCase(), at, axis: k, auto: !!section.auto }
      if (!hatch.length) warnings.push(`La sección ${sectionInfo.label}-${sectionInfo.label} no corta material: cambia su posición.`)
    } catch (e) {
      warnings.push(`Sección de la vista ${id}: ${errorMessage(e)}`)
      target = shape
      hatch = []
      sectionInfo = undefined
    }
  }
  let visible: string[] = []
  let hidden: string[] = []
  let box: { min: [number, number]; max: [number, number] } | null = null
  try {
    const cam = new ProjectionCamera([0, 0, 0], b.N, b.H)
    const proj = drawProjection(target, cam)
    visible = paths(proj.visible)
    // Section views show what is cut: no hidden lines (ISO 128-44).
    // Assemblies: no hidden lines either (they only add clutter between the parts).
    if (opt.hiddenLines && id !== 'iso' && !sectionInfo && !isAssembly) hidden = paths(proj.hidden)
    box = bounds2d(proj.visible)
  } catch (e) {
    warnings.push(`Vista ${id}: ${errorMessage(e)}`)
  }
  const bb = box ?? projectedBox(bbox, b.H, b.V)
  return { id, H: b.H, V: b.V, N: b.N, visible, hidden, hatch, min: bb.min, max: bb.max, section: sectionInfo }
}

/**
 * Length of material around a hole along its axis, from its entry point: a thin tube just outside the hole is
 * intersected with the solid. Gives where a through hole really ends (for its centre line in side views).
 */
function holeSpan(shape: Shape3D, entry: V3, axis: V3, diameter: number, maxLen: number): number | undefined {
  try {
    const r = diameter / 2
    const start: V3 = [entry[0] - axis[0] * 0.05, entry[1] - axis[1] * 0.05, entry[2] - axis[2] * 0.05]
    const ring = makeCylinder(r + 0.6, maxLen, start, axis).cut(makeCylinder(r + 0.15, maxLen, start, axis))
    const inter = shape.clone().intersect(ring) as Shape3D
    const b = inter.boundingBox.bounds
    let tMax = 0
    for (const x of [b[0][0], b[1][0]])
      for (const y of [b[0][1], b[1][1]])
        for (const z of [b[0][2], b[1][2]]) tMax = Math.max(tMax, (x - entry[0]) * axis[0] + (y - entry[1]) * axis[1] + (z - entry[2]) * axis[2])
    return tMax > 1e-3 && Number.isFinite(tMax) ? tMax : undefined
  } catch {
    return undefined
  }
}

function bomOf(model: CadModel): BomRow[] {
  if (model.kind !== 'assembly') return []
  const counts = new Map<string, number>()
  for (const i of model.instances ?? []) counts.set(i.part, (counts.get(i.part) ?? 0) + 1)
  return model.parts
    .filter((p) => counts.has(p.id))
    .map((p, i) => ({ item: i + 1, partId: p.id, name: p.name, qty: counts.get(p.id)!, material: p.material }))
}

/**
 * Projected views, annotations and parts list of the model (or of one of its parts) for the drawing composer.
 */
export function computeDrawingGeometry(model: CadModel, built: ModelBuildResult, opt: DrawingOptions): DrawingGeometry {
  const warnings: string[] = []
  const part = opt.target !== 'model' ? model.parts.find((p) => p.id === opt.target) : model.kind === 'part' ? model.parts[0] : undefined
  if (opt.target !== 'model' && !part) warnings.push(`La pieza «${opt.target}» no existe: se dibuja el modelo completo.`)
  let shape: Shape3D | null = null
  if (part) {
    shape = built.parts.find((p) => p.partId === part.id)?.shape ?? null
  } else {
    const byId = new Map(built.parts.map((p) => [p.partId, p.shape]))
    const placed: Shape3D[] = []
    for (const pl of built.placements) {
      const s = byId.get(pl.partId)
      if (!s) continue
      try {
        placed.push(placeShape(s, pl.transform))
      } catch {
        /* skip */
      }
    }
    if (placed.length === 1) shape = placed[0]!
    else if (placed.length > 1) shape = makeCompound(placed) as unknown as Shape3D
  }
  const name = part ? part.name : model.name
  const isAssembly = !part && model.kind === 'assembly'
  if (!shape) {
    return {
      target: part?.id ?? 'model',
      name,
      isAssembly,
      bbox: [[0, 0, 0], [0, 0, 0]],
      orientation: { main: opt.orientation === 'auto' ? 'front' : opt.orientation, auto: opt.orientation === 'auto' },
      views: [],
      annotations: [],
      bom: [],
      warnings: [...warnings, 'No hay geometría que dibujar.'],
    }
  }
  const bb = shape.boundingBox.bounds as [V3, V3]
  const bbox: [V3, V3] = [
    [bb[0][0], bb[0][1], bb[0][2]],
    [bb[1][0], bb[1][1], bb[1][2]],
  ]
  let annotations: DrawingGeometry['annotations'] = []
  try {
    annotations = deriveAnnotations(model, built.resolution, part?.id ?? null, bbox)
  } catch (e) {
    warnings.push(`Anotaciones: ${errorMessage(e)}`)
  }
  const { orientation, basis } = resolveOrientation(opt, annotations, bbox, contourAxis(model, part, built), isAssembly)
  const ids = (['front', 'top', 'side', 'iso'] as ViewId[]).filter((id) => opt.views[id])
  const shown = ids.length ? ids : (['front'] as ViewId[])
  const bases = new Map(shown.map((id) => [id, viewBasis(id, opt.projection, basis)] as const))
  let sections: Array<SectionSpec & { auto?: boolean }> = opt.sections
  if (!sections.length && opt.autoViews && part && !isAssembly) {
    const hasShell = part.features.some((f) => !f.suppressed && f.type === 'shell')
    try {
      const auto = autoSection(shape, bases, annotations, bbox, hasShell)
      if (auto) sections = [{ ...auto, auto: true }]
    } catch {
      /* no automatic section */
    }
  }
  const views = shown.map((id) =>
    project(shape!, id, bases.get(id)!, opt, sections.find((s) => s.view === id), annotations, bbox, warnings, isAssembly),
  )
  // Planar faces perpendicular to the global axes: the steps the dimension chains cover.
  const planes: Array<{ axis: 0 | 1 | 2; at: number }> = []
  if (part && !isAssembly) {
    try {
      for (const f of shape.faces) {
        if (f.geomType !== 'PLANE') continue
        const n = f.normalAt()
        const k = axisIndex([n.x, n.y, n.z])
        if (k === null) continue
        const at = Math.round([f.center.x, f.center.y, f.center.z][k]! * 1e4) / 1e4
        if (!planes.some((p) => p.axis === k && Math.abs(p.at - at) < 1e-3)) planes.push({ axis: k, at })
      }
    } catch {
      /* no faces: no chains */
    }
  }
  const diag = Math.hypot(extent(bbox, 0), extent(bbox, 1), extent(bbox, 2)) + 1
  for (const a of annotations) {
    if (a.kind === 'hole' && a.through && a.centers.length) a.span = holeSpan(shape, a.centers[0]!, a.axis, a.diameter, diag)
  }
  return {
    target: part?.id ?? 'model',
    name,
    isAssembly,
    material: part?.material,
    bbox,
    orientation,
    views,
    annotations,
    planes,
    bom: isAssembly ? bomOf(model) : [],
    warnings,
  }
}
