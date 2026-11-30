/**
 * Reference geometry: an existing part or assembly brought from CATIA (or any STEP file) that new CIMA
 * parts are designed against. It is shown in the viewer, summarised for the LLM (overall size, holes,
 * main planar faces) and used by the audit (interference with the new parts).
 *
 * Environment independent (Web Worker and Node tests); OpenCascade must be initialised with setOC().
 */
import { importSTEP, measureArea, measureVolume, type AnyShape, type Face, type Shape3D } from 'replicad'
import { v3, type V3 } from '../shared/model/geometry'
import { canonicalAxis as canonical, type ReferencePlane, type ReferenceSummary } from '../shared/reference'

export type { ReferenceSummary } from '../shared/reference'
export { referenceText } from '../shared/reference'

const MAX_HOLES = 40
const MAX_PLANES = 12
const tuple = (p: { x: number; y: number; z: number }): V3 => [p.x, p.y, p.z]

/** Reads a STEP file into a single shape. */
export async function loadReferenceStep(data: ArrayBuffer | Uint8Array): Promise<Shape3D> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  const shape = (await importSTEP(new Blob([bytes as BlobPart]))) as AnyShape
  if (!shape || !(shape as Shape3D).faces?.length) throw new Error('El STEP no contiene sólidos ni caras')
  return shape as Shape3D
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
      }
    } catch {
      /* skip faces that cannot be analysed */
    }
  }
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
    size: v3.sub(max, min),
    volume,
    faces: faces.length,
    holes,
    bosses,
    planes: planes.slice(0, MAX_PLANES),
  }
}
