/** Closed triangle meshes with B-rep-like face groups for the FEM tests (outward-oriented, index units). */
import type { SurfaceMesh } from '../src/shared/fem/types'

type P3 = [number, number, number]

class MeshBuilder {
  vertices: number[] = []
  triangles: number[] = []
  faceGroups: Array<{ start: number; count: number; faceId: number }> = []
  private face = -1
  private start = 0

  beginFace(): number {
    this.endFace()
    this.face = this.faceGroups.length
    this.start = this.triangles.length
    return this.face
  }

  endFace(): void {
    if (this.face >= 0 && this.triangles.length > this.start) {
      this.faceGroups.push({ start: this.start, count: this.triangles.length - this.start, faceId: this.face })
    }
    this.face = -1
  }

  private v(p: P3): number {
    this.vertices.push(p[0], p[1], p[2])
    return this.vertices.length / 3 - 1
  }

  /** Triangle oriented so that its normal points along `out`. */
  tri(a: P3, b: P3, c: P3, out: P3): void {
    const n = [
      (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
      (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
    ]
    const flip = n[0]! * out[0] + n[1]! * out[1] + n[2]! * out[2] < 0
    const ia = this.v(a)
    const ib = this.v(flip ? c : b)
    const ic = this.v(flip ? b : c)
    this.triangles.push(ia, ib, ic)
  }

  quad(a: P3, b: P3, c: P3, d: P3, out: P3): void {
    this.tri(a, b, c, out)
    this.tri(a, c, d, out)
  }

  build(): SurfaceMesh {
    this.endFace()
    return { vertices: Float32Array.from(this.vertices), triangles: Uint32Array.from(this.triangles), faceGroups: this.faceGroups }
  }
}

/** Axis-aligned box. Face ids: 0 −X, 1 +X, 2 −Y, 3 +Y, 4 −Z, 5 +Z. */
export function boxMesh(min: P3, max: P3): SurfaceMesh {
  const m = new MeshBuilder()
  const c = (i: number, j: number, k: number): P3 => [i ? max[0] : min[0], j ? max[1] : min[1], k ? max[2] : min[2]]
  for (let axis = 0; axis < 3; axis++) {
    for (const side of [0, 1]) {
      m.beginFace()
      const out: P3 = [0, 0, 0]
      out[axis] = side ? 1 : -1
      const q: P3[] = []
      for (const [u, v] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ] as const) {
        const idx = [0, 0, 0]
        idx[axis] = side
        idx[(axis + 1) % 3] = u
        idx[(axis + 2) % 3] = v
        q.push(c(idx[0]!, idx[1]!, idx[2]!))
      }
      m.quad(q[0]!, q[1]!, q[2]!, q[3]!, out)
    }
  }
  return m.build()
}

/** Ear clipping of a simple counter-clockwise polygon. */
function triangulate(poly: Array<[number, number]>): Array<[number, number, number]> {
  const idx = poly.map((_, i) => i)
  const out: Array<[number, number, number]> = []
  const cross = (a: [number, number], b: [number, number], c: [number, number]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  const inside = (p: [number, number], a: [number, number], b: [number, number], c: [number, number]) =>
    cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0
  let guard = 0
  while (idx.length > 3 && guard++ < 10000) {
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i + idx.length - 1) % idx.length]!
      const ib = idx[i]!
      const ic = idx[(i + 1) % idx.length]!
      const a = poly[ia]!, b = poly[ib]!, c = poly[ic]!
      if (cross(a, b, c) <= 0) continue
      if (idx.some((j) => j !== ia && j !== ib && j !== ic && inside(poly[j]!, a, b, c))) continue
      out.push([ia, ib, ic])
      idx.splice(i, 1)
      break
    }
  }
  out.push([idx[0]!, idx[1]!, idx[2]!])
  return out
}

/**
 * Polygon in the XZ plane (points [x, z]) extruded along Y from y0 to y1. Face ids: 0 = cap at y0,
 * 1 = cap at y1, 2 + i = side on the polygon edge from point i to point i + 1.
 */
export function prismXZ(poly: Array<[number, number]>, y0: number, y1: number): SurfaceMesh {
  let area = 0
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!
    const b = poly[(i + 1) % poly.length]!
    area += a[0] * b[1] - b[0] * a[1]
  }
  const p = area > 0 ? poly : [...poly].reverse()
  const m = new MeshBuilder()
  const tris = triangulate(p)
  for (const [y, out] of [
    [y0, [0, -1, 0]],
    [y1, [0, 1, 0]],
  ] as Array<[number, P3]>) {
    m.beginFace()
    for (const [a, b, c] of tris) m.tri([p[a]![0], y, p[a]![1]], [p[b]![0], y, p[b]![1]], [p[c]![0], y, p[c]![1]], out)
  }
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!
    const b = p[(i + 1) % p.length]!
    m.beginFace()
    const out: P3 = [b[1] - a[1], 0, -(b[0] - a[0])]
    m.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], out)
  }
  return m.build()
}

/** Cylinder along Z. Face ids: 0 = side, 1 = bottom, 2 = top. */
export function cylinderMesh(r: number, z0: number, z1: number, segs = 96, center: [number, number] = [0, 0]): SurfaceMesh {
  const m = new MeshBuilder()
  const pt = (i: number, z: number): P3 => {
    const a = (2 * Math.PI * i) / segs
    return [center[0] + r * Math.cos(a), center[1] + r * Math.sin(a), z]
  }
  m.beginFace()
  for (let i = 0; i < segs; i++) {
    const a = (2 * Math.PI * (i + 0.5)) / segs
    m.quad(pt(i, z0), pt(i + 1, z0), pt(i + 1, z1), pt(i, z1), [Math.cos(a), Math.sin(a), 0])
  }
  for (const [z, s] of [
    [z0, -1],
    [z1, 1],
  ] as const) {
    m.beginFace()
    for (let i = 0; i < segs; i++) m.tri([center[0], center[1], z], pt(i, z), pt(i + 1, z), [0, 0, s])
  }
  return m.build()
}

/** Offsets every vertex (moves a mesh). */
export function translate(mesh: SurfaceMesh, d: P3): SurfaceMesh {
  const v = Float32Array.from(mesh.vertices)
  for (let i = 0; i < v.length; i += 3) {
    v[i]! += d[0]
    v[i + 1]! += d[1]
    v[i + 2]! += d[2]
  }
  return { ...mesh, vertices: v }
}
