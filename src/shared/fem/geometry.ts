/**
 * Surface-mesh helpers for the FEM module: B-rep faces as triangle ranges, bounds, volume, face signatures
 * and re-finding a face after the model changes.
 */
import type { FaceRef, SurfaceMesh, Vec3 } from './types'

/** Triangle range [t0, t1) of one B-rep face (triangle units). */
export interface FaceRange {
  faceId: number
  t0: number
  t1: number
}

/**
 * faceGroups as triangle ranges. The geometry kernel gives start/count in index units (3 per triangle); a mesh
 * whose counts add up to the number of triangles is read in triangle units.
 */
export function faceRanges(mesh: SurfaceMesh): FaceRange[] {
  const nTri = Math.floor(mesh.triangles.length / 3)
  let total = 0
  for (const g of mesh.faceGroups) total += g.count
  const unit = total === nTri && total !== mesh.triangles.length ? 1 : 3
  return mesh.faceGroups.map((g) => ({ faceId: g.faceId, t0: Math.floor(g.start / unit), t1: Math.floor((g.start + g.count) / unit) }))
}

/** Face id of every triangle (-1 when not in any group). */
export function triangleFaces(mesh: SurfaceMesh): Int32Array {
  const out = new Int32Array(Math.floor(mesh.triangles.length / 3)).fill(-1)
  for (const r of faceRanges(mesh)) for (let t = r.t0; t < r.t1 && t < out.length; t++) out[t] = r.faceId
  return out
}

/** Triangles of the given faces. */
export function faceTriangles(mesh: SurfaceMesh, faceIds: Iterable<number>): number[] {
  const want = new Set(faceIds)
  const out: number[] = []
  for (const r of faceRanges(mesh)) if (want.has(r.faceId)) for (let t = r.t0; t < r.t1; t++) out.push(t)
  return out
}

export function meshBounds(mesh: SurfaceMesh): { min: Vec3; max: Vec3 } {
  const v = mesh.vertices
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  // Only vertices used by triangles.
  const t = mesh.triangles
  for (let i = 0; i < t.length; i++) {
    const k = 3 * t[i]!
    for (let a = 0; a < 3; a++) {
      const x = v[k + a]!
      if (x < min[a]!) min[a] = x
      if (x > max[a]!) max[a] = x
    }
  }
  return { min, max }
}

/** Signed volume enclosed by the triangles (positive when they are oriented outwards). */
export function meshVolume(mesh: SurfaceMesh): number {
  const v = mesh.vertices
  const t = mesh.triangles
  let vol = 0
  for (let i = 0; i + 2 < t.length; i += 3) {
    const a = 3 * t[i]!
    const b = 3 * t[i + 1]!
    const c = 3 * t[i + 2]!
    const ax = v[a]!, ay = v[a + 1]!, az = v[a + 2]!
    const bx = v[b]!, by = v[b + 1]!, bz = v[b + 2]!
    const cx = v[c]!, cy = v[c + 1]!, cz = v[c + 2]!
    vol += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)
  }
  return vol / 6
}

export function meshArea(mesh: SurfaceMesh): number {
  let area = 0
  const n = Math.floor(mesh.triangles.length / 3)
  const out: number[] = [0, 0, 0]
  for (let i = 0; i < n; i++) area += triangleNormal(mesh, i, out)
  return area
}

/** Unit normal of triangle `t` into `out`; returns its area. */
export function triangleNormal(mesh: SurfaceMesh, t: number, out: number[]): number {
  const v = mesh.vertices
  const T = mesh.triangles
  const a = 3 * T[3 * t]!
  const b = 3 * T[3 * t + 1]!
  const c = 3 * T[3 * t + 2]!
  const ux = v[b]! - v[a]!, uy = v[b + 1]! - v[a + 1]!, uz = v[b + 2]! - v[a + 2]!
  const wx = v[c]! - v[a]!, wy = v[c + 1]! - v[a + 1]!, wz = v[c + 2]! - v[a + 2]!
  const nx = uy * wz - uz * wy
  const ny = uz * wx - ux * wz
  const nz = ux * wy - uy * wx
  const l = Math.hypot(nx, ny, nz)
  if (l === 0) {
    out[0] = out[1] = out[2] = 0
    return 0
  }
  out[0] = nx / l
  out[1] = ny / l
  out[2] = nz / l
  return l / 2
}

/** Signature (centroid, mean normal, area) of every face, keyed by face id. */
export function faceSignatures(mesh: SurfaceMesh): Map<number, FaceRef> {
  const out = new Map<number, FaceRef>()
  const v = mesh.vertices
  const T = mesh.triangles
  const flip = meshVolume(mesh) < 0 ? -1 : 1
  const n: number[] = [0, 0, 0]
  for (const r of faceRanges(mesh)) {
    let A = 0
    let cx = 0, cy = 0, cz = 0
    let nx = 0, ny = 0, nz = 0
    for (let t = r.t0; t < r.t1; t++) {
      const a = triangleNormal(mesh, t, n)
      if (a === 0) continue
      const i = 3 * T[3 * t]!
      const j = 3 * T[3 * t + 1]!
      const k = 3 * T[3 * t + 2]!
      A += a
      cx += (a * (v[i]! + v[j]! + v[k]!)) / 3
      cy += (a * (v[i + 1]! + v[j + 1]! + v[k + 1]!)) / 3
      cz += (a * (v[i + 2]! + v[j + 2]! + v[k + 2]!)) / 3
      nx += a * n[0]!
      ny += a * n[1]!
      nz += a * n[2]!
    }
    if (A === 0) continue
    const prev = out.get(r.faceId)
    if (prev) {
      // A face split in several groups: merge.
      const B = prev.area
      const S = A + B
      out.set(r.faceId, {
        faceId: r.faceId,
        area: S,
        centroid: [(prev.centroid[0] * B + cx) / S, (prev.centroid[1] * B + cy) / S, (prev.centroid[2] * B + cz) / S],
        normal: [(prev.normal[0] * B + flip * nx) / S, (prev.normal[1] * B + flip * ny) / S, (prev.normal[2] * B + flip * nz) / S],
      })
      continue
    }
    out.set(r.faceId, { faceId: r.faceId, area: A, centroid: [cx / A, cy / A, cz / A], normal: [(flip * nx) / A, (flip * ny) / A, (flip * nz) / A] })
  }
  return out
}

const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2])
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

function normDot(a: Vec3, b: Vec3): number {
  const la = len(a)
  const lb = len(b)
  if (la < 1e-9 || lb < 1e-9) return 1
  return (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb)
}

/** Same face (unchanged geometry) within a tight tolerance. */
export function sameFace(a: FaceRef, b: FaceRef, size: number): boolean {
  const tol = 1e-4 * size + 1e-6
  return dist(a.centroid, b.centroid) <= tol && Math.abs(a.area - b.area) <= 1e-3 * Math.max(a.area, b.area) + 1e-9 && dist(a.normal, b.normal) <= 1e-3
}

/**
 * Finds a referenced face in the faces of a new mesh: the same id if its signature still matches, otherwise
 * the most similar face (normal, position, area) when it is similar enough and clearly better than the rest.
 * `size` = model size (bounding-box diagonal). Returns null when the face cannot be matched.
 */
export function matchFace(ref: FaceRef, faces: Map<number, FaceRef>, size: number): FaceRef | null {
  const same = faces.get(ref.faceId)
  if (same && sameFace(ref, same, size)) return same
  const s = Math.max(size, 1e-6)
  const refCurved = len(ref.normal) < 0.98
  let best: FaceRef | null = null
  let bestScore = Infinity
  let second = Infinity
  for (const f of faces.values()) {
    const curved = len(f.normal) < 0.98
    if (curved !== refCurved) continue
    const nd = normDot(ref.normal, f.normal)
    if (nd < (refCurved ? 0.7 : 0.995)) continue
    const ratio = f.area / Math.max(ref.area, 1e-12)
    if (ratio < 0.33 || ratio > 3) continue
    const d = dist(ref.centroid, f.centroid) / s
    if (d > 0.35) continue
    const score = d * 4 + (1 - nd) * 10 + Math.abs(Math.log(ratio)) + Math.abs(len(ref.normal) - len(f.normal)) * 2
    if (score < bestScore) {
      second = bestScore
      bestScore = score
      best = f
    } else if (score < second) second = score
  }
  if (!best) return null
  // Ambiguous: two candidates almost equally similar (e.g. symmetric faces after a big change).
  if (bestScore > 0.05 && second - bestScore < 0.02) return null
  return best
}
