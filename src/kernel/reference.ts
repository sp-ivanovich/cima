/**
 * Reference geometry: an existing part or assembly brought from CATIA (or any STEP file) that new CIMA
 * parts are designed against. It is shown in the viewer, summarised for the LLM (overall size, holes,
 * main planar faces) and used by the audit (interference with the new parts).
 *
 * Environment independent (Web Worker and Node tests); OpenCascade must be initialised with setOC().
 */
import { importSTEP, makeCompound, measureArea, measureVolume, type AnyShape, type Edge, type Face, type Shape3D, type Wire } from 'replicad'
import { v3, type V3 } from '../shared/model/geometry'
import { canonicalAxis as canonical, type ReferenceOpening, type ReferencePlane, type ReferenceSummary } from '../shared/reference'

export type { ReferenceSummary } from '../shared/reference'
export { referenceText } from '../shared/reference'

const MAX_HOLES = 40
const MAX_PLANES = 12
const MAX_OPENINGS = 20
const tuple = (p: { x: number; y: number; z: number }): V3 => [p.x, p.y, p.z]

/** Reads a STEP file into a single shape. */
export async function loadReferenceStep(data: ArrayBuffer | Uint8Array): Promise<Shape3D> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  const shape = (await importSTEP(new Blob([bytes as BlobPart]))) as AnyShape
  if (!shape || !(shape as Shape3D).faces?.length) throw new Error('El STEP no contiene sólidos ni caras')
  return shape as Shape3D
}

/**
 * Solids of a STEP shape. CATIA exports of sheet-metal (ASD) and other parts often carry surfaces too (webs,
 * working elements): booleans on such a mixed compound fail ("shape is null"), and loose faces would pollute
 * the summary. Returns the single solid, a compound of the solids, or null when there is no solid at all.
 */
export function referenceSolids(shape: Shape3D): Shape3D | null {
  let solids: Shape3D[] = []
  try {
    solids = ((shape as unknown as { solids: Shape3D[] }).solids ?? []).filter(Boolean)
  } catch {
    solids = []
  }
  if (solids.length === 0) return null
  if (solids.length === 1) return solids[0]!.clone() as Shape3D
  return makeCompound(solids.map((s) => s.clone() as Shape3D)) as unknown as Shape3D
}

/** Circle through three points: centre and radius (null when collinear). */
function circleThrough(a: V3, b: V3, c: V3): { center: V3; radius: number } | null {
  const ab = v3.sub(b, a)
  const ac = v3.sub(c, a)
  const n = v3.cross(ab, ac)
  const n2 = v3.dot(n, n)
  if (n2 < 1e-12) return null
  const t1 = v3.scale(v3.cross(n, ab), v3.dot(ac, ac))
  const t2 = v3.scale(v3.cross(ac, n), v3.dot(ab, ab))
  const off = v3.scale(v3.add(t1, t2), 1 / (2 * n2))
  return { center: v3.add(a, off), radius: v3.len(off) }
}

interface CylPiece {
  radius: number
  axis: V3
  /** Point on the axis (circle centre at mid v). */
  center: V3
  /** Angular span (radians). */
  span: number
  vMin: number
  vMax: number
  concave: boolean
}

/** Cylindrical face -> radius, axis, angular span and orientation, from UV sampling (u = angle, v = height). */
function cylinderPiece(f: Face): CylPiece | null {
  const b = f.UVBounds as unknown as { uMin: number; uMax: number; vMin: number; vMax: number }
  const span = b.uMax - b.uMin
  if (!(span > 0.05)) return null
  const vm = (b.vMin + b.vMax) / 2
  const p = (u: number, v: number) => tuple(f.pointOnSurface(u, v))
  const circ = circleThrough(p(b.uMin, vm), p(b.uMin + span / 2, vm), p(b.uMax - span * 0.01, vm))
  if (!circ || !(circ.radius > 1e-4)) return null
  let axis = v3.sub(p(b.uMin, b.vMax), p(b.uMin, b.vMin))
  if (v3.len(axis) < 1e-9) return null
  axis = v3.norm(axis)
  // Concave (hole) when the outward face normal points towards the axis.
  const mid = p(b.uMin + span / 2, vm)
  const normal = tuple(f.normalAt(f.pointOnSurface(b.uMin + span / 2, vm)))
  const radial = v3.sub(mid, circ.center)
  return { radius: circ.radius, axis, center: circ.center, span, vMin: b.vMin, vMax: b.vMax, concave: v3.dot(normal, radial) < 0 }
}


/** Groups cylinder pieces sharing axis line and radius (holes are usually split in two half faces). */
function groupCylinders(pieces: CylPiece[]): Array<{ radius: number; axis: V3; center: V3; span: number; length: number; concave: boolean }> {
  const groups: Array<{ radius: number; axis: V3; centers: V3[]; span: number; lo: number; hi: number; concave: boolean }> = []
  for (const p of pieces) {
    const axis = canonical(p.axis)
    const g = groups.find((g) => {
      if (g.concave !== p.concave || Math.abs(g.radius - p.radius) > 1e-3 * Math.max(1, p.radius)) return false
      if (Math.abs(Math.abs(v3.dot(g.axis, axis)) - 1) > 1e-4) return false
      // Same axis line: the vector between centres is parallel to the axis.
      const d = v3.sub(p.center, g.centers[0]!)
      const perp = v3.sub(d, v3.scale(g.axis, v3.dot(d, g.axis)))
      return v3.len(perp) < 1e-3 * Math.max(1, p.radius)
    })
    // Position along the axis of the piece's ends.
    const along = v3.dot(p.center, axis)
    const half = Math.abs(p.vMax - p.vMin) / 2
    if (g) {
      g.span += p.span
      g.centers.push(p.center)
      g.lo = Math.min(g.lo, along - half)
      g.hi = Math.max(g.hi, along + half)
    } else {
      groups.push({ radius: p.radius, axis, centers: [p.center], span: p.span, lo: along - half, hi: along + half, concave: p.concave })
    }
  }
  return groups.map((g) => {
    const c0 = g.centers[0]!
    // Centre on the axis at mid length.
    const base = v3.sub(c0, v3.scale(g.axis, v3.dot(c0, g.axis)))
    const center = v3.add(base, v3.scale(g.axis, (g.lo + g.hi) / 2))
    return { radius: g.radius, axis: g.axis, center, span: g.span, length: g.hi - g.lo, concave: g.concave }
  })
}

/** Radius of a circular edge (null when it cannot be measured). */
function arcRadius(e: Edge): number | null {
  try {
    const a = tuple(e.pointAt(0))
    const b = tuple(e.pointAt(0.25))
    const c = tuple(e.pointAt(0.5))
    return circleThrough(a, b, c)?.radius ?? null
  } catch {
    return null
  }
}

type RawOpening = Omit<ReferenceOpening, 'through'>

/** Classifies an inner loop of a planar face (normal n). Round loops return null: the hole list covers them. */
function classifyOpening(w: Wire, n: V3): RawOpening | null {
  const edges = w.edges
  if (!edges.length) return null
  const lines: Edge[] = []
  const arcs: Edge[] = []
  for (const e of edges) {
    const t = e.geomType
    if (t === 'LINE') lines.push(e)
    else if (t === 'CIRCLE') arcs.push(e)
  }
  if (lines.length === 0 && arcs.length === edges.length) return null
  // In-plane frame: u along the longest straight edge.
  let u: V3 | null = null
  let longest = 0
  for (const e of lines) {
    const d = v3.sub(tuple(e.endPoint), tuple(e.startPoint))
    const L = v3.len(d)
    if (L > longest) {
      longest = L
      u = v3.scale(d, 1 / L)
    }
  }
  if (!u) u = v3.norm(v3.cross(n, Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]))
  const v = v3.norm(v3.cross(n, u))
  const pts: V3[] = []
  for (const e of edges) for (const t of [0, 0.25, 0.5, 0.75, 1]) pts.push(tuple(e.pointAt(t)))
  const o = pts[0]!
  let [u0, u1, w0, w1] = [Infinity, -Infinity, Infinity, -Infinity]
  for (const p of pts) {
    const d = v3.sub(p, o)
    const pu = v3.dot(d, u)
    const pv = v3.dot(d, v)
    u0 = Math.min(u0, pu)
    u1 = Math.max(u1, pu)
    w0 = Math.min(w0, pv)
    w1 = Math.max(w1, pv)
  }
  const lu = u1 - u0
  const lv = w1 - w0
  if (!(lu > 1e-3 && lv > 1e-3)) return null
  const center = v3.add(o, v3.add(v3.scale(u, (u0 + u1) / 2), v3.scale(v, (w0 + w1) / 2)))
  const radii = arcs.map(arcRadius).filter((r): r is number => r !== null)
  const sameRadius = radii.length === arcs.length && radii.every((r) => Math.abs(r - radii[0]!) < 1e-3 * Math.max(1, r))
  const long = lu >= lv ? u : v
  const base = { center, normal: canonical(n), direction: canonical(long), length: Math.max(lu, lv), width: Math.min(lu, lv) }
  if (lines.length === 2 && arcs.length === 2 && sameRadius) return { kind: 'slot', ...base, direction: canonical(u), length: lu, width: 2 * radii[0]! }
  if (lines.length === 4 && arcs.length === 0) return { kind: 'rect', ...base }
  if (lines.length === 4 && arcs.length === 4 && sameRadius) return { kind: 'rect', ...base, radius: radii[0] }
  return { kind: 'cutout', ...base }
}

/** The same opening seen on both faces of a wall becomes one opening through the wall. */
function mergeOpenings(list: RawOpening[]): ReferenceOpening[] {
  const out: ReferenceOpening[] = []
  const used = new Set<number>()
  list.forEach((a, i) => {
    if (used.has(i)) return
    used.add(i)
    let merged: ReferenceOpening = a
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j]!
      if (used.has(j) || a.kind !== b.kind) continue
      if (Math.abs(Math.abs(v3.dot(a.normal, b.normal)) - 1) > 1e-4) continue
      if (Math.abs(a.length - b.length) > 0.05 || Math.abs(a.width - b.width) > 0.05) continue
      const d = v3.sub(b.center, a.center)
      const along = v3.dot(d, a.normal)
      if (v3.len(v3.sub(d, v3.scale(a.normal, along))) > 0.05 || Math.abs(along) < 1e-6 || Math.abs(along) > 50) continue
      merged = { ...a, center: v3.add(a.center, v3.scale(d, 0.5)), through: Math.abs(along) }
      used.add(j)
      break
    }
    out.push(merged)
  })
  return out
}

/** Dominant distance between opposite parallel overlapping planar faces (sheet / wall thickness). */
function dominantThickness(planes: ReferencePlane[], size: V3): number | undefined {
  const votes = new Map<number, number>()
  let total = 0
  const limit = 0.25 * Math.max(...size)
  for (let i = 0; i < planes.length; i++) {
    const a = planes[i]!
    total += a.area
    for (let j = i + 1; j < planes.length; j++) {
      const b = planes[j]!
      if (v3.dot(a.normal, b.normal) > -0.9999) continue
      // Opposite normals: plane b is n_a . x = -offset_b.
      const d = Math.abs(a.offset + b.offset)
      if (d < 0.2 || d > limit) continue
      let overlap = true
      for (let k = 0; k < 3; k++) {
        if (Math.abs(a.normal[k]!) > 0.5) continue
        if (Math.min(a.max[k]!, b.max[k]!) - Math.max(a.min[k]!, b.min[k]!) < -1e-6) overlap = false
      }
      if (!overlap) continue
      const key = Math.round(d * 100) / 100
      votes.set(key, (votes.get(key) ?? 0) + Math.min(a.area, b.area))
    }
  }
  let best: [number, number] | null = null
  for (const [d, w] of votes) if (!best || w > best[1]) best = [d, w]
  return best && best[1] >= 0.2 * total ? best[0] : undefined
}

export function analyzeReference(shape: Shape3D, name: string): ReferenceSummary {
  const bb = shape.boundingBox.bounds as [V3, V3]
  const [min, max] = bb
  let volume = 0
  try {
    volume = measureVolume(shape)
  } catch {
    volume = 0
  }
  const faces = shape.faces
  const pieces: CylPiece[] = []
  const planes: ReferencePlane[] = []
  const rawOpenings: RawOpening[] = []
  for (const f of faces) {
    try {
      const t = f.geomType
      if (t === 'CYLINDRE') {
        const c = cylinderPiece(f)
        if (c) pieces.push(c)
      } else if (t === 'PLANE') {
        const n = v3.norm(tuple(f.normalAt()))
        const fb = f.boundingBox.bounds as [V3, V3]
        planes.push({ normal: n, offset: v3.dot(n, tuple(f.center)), area: measureArea(f), min: fb[0], max: fb[1] })
        for (const w of f.innerWires()) {
          try {
            const o = classifyOpening(w, n)
            if (o) rawOpenings.push(o)
          } catch {
            /* skip loops that cannot be analysed */
          }
        }
      }
    } catch {
      /* skip faces that cannot be analysed */
    }
  }
  const size = v3.sub(max, min)
  const wallThickness = dominantThickness(planes, size)
  const openings = mergeOpenings(rawOpenings)
    .sort((a, b) => b.length * b.width - a.length * a.width)
    .slice(0, MAX_OPENINGS)
  // Full cylinders only (>= ~330 degrees in total): partial ones are fillets and rounded edges.
  const cyl = groupCylinders(pieces).filter((g) => g.span >= (330 * Math.PI) / 180)
  const holes = cyl
    .filter((g) => g.concave)
    .sort((a, b) => b.radius - a.radius)
    .slice(0, MAX_HOLES)
    .map((g) => ({ diameter: 2 * g.radius, center: g.center, axis: g.axis, depth: g.length }))
  const bosses = cyl
    .filter((g) => !g.concave)
    .sort((a, b) => b.radius - a.radius)
    .slice(0, MAX_HOLES)
    .map((g) => ({ diameter: 2 * g.radius, center: g.center, axis: g.axis, length: g.length }))
  planes.sort((a, b) => b.area - a.area)
  return {
    name,
    min,
    max,
    size,
    volume,
    faces: faces.length,
    holes,
    bosses,
    planes: planes.slice(0, MAX_PLANES),
    openings,
    ...(wallThickness !== undefined ? { wallThickness } : {}),
  }
}
