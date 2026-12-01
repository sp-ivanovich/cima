/**
 * Mesh helpers of the "what CIMA can do" showcase: line-art edges without seam lines, view-dependent
 * silhouettes of curved faces and orthographic framing. Pure computations (no WebGL, no DOM).
 */
import * as THREE from 'three'
import type { PartMesh } from '../../kernel/protocol'

type P3 = [number, number, number]

const COS_SPLIT = Math.cos((35 * Math.PI) / 180)

function key3(x: number, y: number, z: number, q: number): string {
  return `${Math.round(x * q)},${Math.round(y * q)},${Math.round(z * q)}`
}

interface Chain {
  /** First and one-past-last segment index. */
  s: number
  e: number
  a: P3
  b: P3
  closed: boolean
  curved: boolean
}

/**
 * B-rep edge segments (pairs of points) without the seam lines of revolved faces and the split lines of
 * half cylinders: in a shaded viewer they are harmless, in line art they read as stray lines on smooth
 * cylinders, cones and tori. An open edge is dropped when both its ends lie on full circles (closed edges, or
 * two arcs that close a circle) and it is not one of those arcs itself.
 */
export function cleanEdges(lines: Float32Array): Float32Array {
  const n = Math.floor(lines.length / 6)
  if (n === 0) return new Float32Array(0)
  const P = (i: number): P3 => [lines[i]!, lines[i + 1]!, lines[i + 2]!]
  const chains: Chain[] = []
  let start = 0
  const finish = (s: number, e: number) => {
    const a = P(s * 6)
    const b = P((e - 1) * 6 + 3)
    let len = 0
    for (let i = s; i < e; i++) {
      const o = i * 6
      len += Math.hypot(lines[o + 3]! - lines[o]!, lines[o + 4]! - lines[o + 1]!, lines[o + 5]! - lines[o + 2]!)
    }
    const chord = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    chains.push({ s, e, a, b, closed: e - s >= 2 && chord < 1e-3, curved: e - s >= 3 && chord < len * 0.999 })
  }
  for (let i = 1; i < n; i++) {
    const p = (i - 1) * 6
    const c = i * 6
    const gap = Math.hypot(lines[c]! - lines[p + 3]!, lines[c + 1]! - lines[p + 4]!, lines[c + 2]! - lines[p + 5]!)
    let split = gap > 1e-4
    if (!split) {
      const d1x = lines[p + 3]! - lines[p]!
      const d1y = lines[p + 4]! - lines[p + 1]!
      const d1z = lines[p + 5]! - lines[p + 2]!
      const d2x = lines[c + 3]! - lines[c]!
      const d2y = lines[c + 4]! - lines[c + 1]!
      const d2z = lines[c + 5]! - lines[c + 2]!
      const l1 = Math.hypot(d1x, d1y, d1z)
      const l2 = Math.hypot(d2x, d2y, d2z)
      if (l1 > 1e-9 && l2 > 1e-9 && (d1x * d2x + d1y * d2y + d1z * d2z) / (l1 * l2) < COS_SPLIT) split = true
    }
    if (split) {
      finish(start, i)
      start = i
    }
  }
  finish(start, n)

  const Q = 1000
  const ka = (c: Chain) => key3(c.a[0], c.a[1], c.a[2], Q)
  const kb = (c: Chain) => key3(c.b[0], c.b[1], c.b[2], Q)
  const circleVertex = new Set<string>()
  for (const c of chains) if (c.closed) circleVertex.add(ka(c))
  // Two open arcs sharing both ends close a circle (e.g. a cylinder made of two half faces).
  const byEnds = new Map<string, Chain[]>()
  for (const c of chains) {
    if (c.closed || !c.curved) continue
    const k = [ka(c), kb(c)].sort().join('|')
    const list = byEnds.get(k)
    if (list) list.push(c)
    else byEnds.set(k, [c])
  }
  const loopMember = new Set<Chain>()
  for (const list of byEnds.values()) {
    if (list.length < 2) continue
    for (const c of list) {
      loopMember.add(c)
      circleVertex.add(ka(c))
      circleVertex.add(kb(c))
    }
  }
  const keep = chains.filter((c) => c.closed || loopMember.has(c) || !(circleVertex.has(ka(c)) && circleVertex.has(kb(c))))
  const count = keep.reduce((acc, c) => acc + (c.e - c.s), 0)
  const out = new Float32Array(count * 6)
  let o = 0
  for (const c of keep) {
    out.set(lines.subarray(c.s * 6, c.e * 6), o)
    o += (c.e - c.s) * 6
  }
  return out
}

/**
 * Triangles of the curved faces of a part (their vertex normals differ). The silhouette for a view direction is
 * the zero set of dot(normal, eye) interpolated over them: a smooth curve, independent of the tessellation.
 */
export interface SilhouetteSource {
  pos: Float32Array
  nrm: Float32Array
  /** Vertex index triples of the candidate triangles. */
  tris: Uint32Array
}

/** Prepares the silhouette extraction of a part mesh (null when it has no curved faces). */
export function silhouetteSource(mesh: PartMesh): SilhouetteSource | null {
  const N = mesh.normals
  const T = mesh.triangles
  const keep: number[] = []
  for (let t = 0; t + 2 < T.length; t += 3) {
    const a = T[t]! * 3
    const b = T[t + 1]! * 3
    const c = T[t + 2]! * 3
    const dab = N[a]! * N[b]! + N[a + 1]! * N[b + 1]! + N[a + 2]! * N[b + 2]!
    const dac = N[a]! * N[c]! + N[a + 1]! * N[c + 1]! + N[a + 2]! * N[c + 2]!
    const dbc = N[b]! * N[c]! + N[b + 1]! * N[c + 1]! + N[b + 2]! * N[c + 2]!
    if (Math.min(dab, dac, dbc) < 0.99995) keep.push(T[t]!, T[t + 1]!, T[t + 2]!)
  }
  if (keep.length === 0) return null
  return { pos: mesh.vertices, nrm: N, tris: Uint32Array.from(keep) }
}

/**
 * Writes the silhouette segments for an eye direction (part coordinates) into out (length >= tris.length * 2):
 * in every candidate triangle where dot(normal, eye) changes sign, the segment joining the two zero crossings.
 * Returns the number of points written.
 */
export function computeSilhouette(src: SilhouetteSource, eye: THREE.Vector3, out: Float32Array): number {
  const { pos, nrm, tris } = src
  const ex = eye.x
  const ey = eye.y
  const ez = eye.z
  let o = 0
  const cross = (i: number, j: number, gi: number, gj: number) => {
    const u = gi / (gi - gj)
    out[o++] = pos[i]! + (pos[j]! - pos[i]!) * u
    out[o++] = pos[i + 1]! + (pos[j + 1]! - pos[i + 1]!) * u
    out[o++] = pos[i + 2]! + (pos[j + 2]! - pos[i + 2]!) * u
  }
  for (let t = 0; t + 2 < tris.length; t += 3) {
    const a = tris[t]! * 3
    const b = tris[t + 1]! * 3
    const c = tris[t + 2]! * 3
    const ga = nrm[a]! * ex + nrm[a + 1]! * ey + nrm[a + 2]! * ez
    const gb = nrm[b]! * ex + nrm[b + 1]! * ey + nrm[b + 2]! * ez
    const gc = nrm[c]! * ex + nrm[c + 1]! * ey + nrm[c + 2]! * ez
    const sa = ga >= 0
    const sb = gb >= 0
    const sc = gc >= 0
    if (sa === sb && sb === sc) continue
    if (sa !== sb) cross(a, b, ga, gb)
    if (sb !== sc) cross(b, c, gb, gc)
    if (sc !== sa) cross(c, a, gc, ga)
  }
  return o / 3
}

/** Eye direction (model centre -> camera) for an azimuth and elevation in degrees; azimuth 0 = front (-Y). */
export function eyeDir(azDeg: number, elDeg: number, out = new THREE.Vector3()): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azDeg)
  const el = THREE.MathUtils.degToRad(elDeg)
  return out.set(Math.sin(az) * Math.cos(el), -Math.cos(az) * Math.cos(el), Math.sin(el))
}

/** Screen right / up of an orthographic camera looking along -eye with Z up. */
export function screenBasis(eye: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3): void {
  right.set(-eye.y, eye.x, 0)
  if (right.lengthSq() < 1e-12) right.set(1, 0, 0)
  right.normalize()
  // up = right x (-eye)
  up.set(right.y * -eye.z - right.z * -eye.y, right.z * -eye.x - right.x * -eye.z, right.x * -eye.y - right.y * -eye.x).normalize()
}

const _r = new THREE.Vector3()
const _u = new THREE.Vector3()

/** Half extents (screen right, screen up) of a point cloud around a centre, for an eye direction. */
export function halfExtents(points: Float32Array, center: THREE.Vector3, eye: THREE.Vector3): { u: number; v: number } {
  screenBasis(eye, _r, _u)
  let u = 0
  let v = 0
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i]! - center.x
    const y = points[i + 1]! - center.y
    const z = points[i + 2]! - center.z
    u = Math.max(u, Math.abs(x * _r.x + y * _r.y + z * _r.z))
    v = Math.max(v, Math.abs(x * _u.x + y * _u.y + z * _u.z))
  }
  return { u, v }
}

/**
 * Framing of a model seen from a range of azimuths (the model turns slowly): the largest half extents over the
 * range, so the zoom never "breathes" while it rotates.
 */
export function framingOver(points: Float32Array, center: THREE.Vector3, az0: number, az1: number, el: number): { u: number; v: number } {
  const e = new THREE.Vector3()
  let u = 0
  let v = 0
  const steps = Math.max(2, Math.ceil(Math.abs(az1 - az0) / 4))
  for (let i = 0; i <= steps; i++) {
    const h = halfExtents(points, center, eyeDir(az0 + ((az1 - az0) * i) / steps, el, e))
    u = Math.max(u, h.u)
    v = Math.max(v, h.v)
  }
  return { u, v }
}

/**
 * Places an orthographic camera. shiftX / shiftY move the model on screen by a fraction of the view size
 * (positive = right / up) without changing the projection centre in depth.
 */
export function aimCamera(
  cam: THREE.OrthographicCamera,
  target: THREE.Vector3,
  eye: THREE.Vector3,
  halfH: number,
  aspect: number,
  radius: number,
  shiftX = 0,
  shiftY = 0,
): void {
  cam.up.set(0, 0, 1)
  cam.position.copy(target).addScaledVector(eye, radius * 4)
  cam.lookAt(target)
  const hw = halfH * aspect
  cam.left = -hw * (1 + 2 * shiftX)
  cam.right = hw * (1 - 2 * shiftX)
  cam.top = halfH * (1 - 2 * shiftY)
  cam.bottom = -halfH * (1 + 2 * shiftY)
  cam.near = radius * 0.5
  cam.far = radius * 8
  cam.updateProjectionMatrix()
  cam.updateMatrixWorld()
}

const _p = new THREE.Vector3()

/** Projects a world point to CSS pixels of a view (origin top-left). */
export function toScreen(cam: THREE.Camera, x: number, y: number, z: number, w: number, h: number): [number, number] {
  _p.set(x, y, z).project(cam)
  return [((_p.x + 1) / 2) * w, ((1 - _p.y) / 2) * h]
}
