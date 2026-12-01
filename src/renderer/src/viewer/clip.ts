/**
 * Clipping view helpers (pure, no DOM): the world plane that projects onto a vertical screen line, and the
 * vertices of the B-rep edge polylines drawn as points on the wireframe side.
 */
import * as THREE from 'three'

const _right = new THREE.Vector3()
const _up = new THREE.Vector3()
const _eye = new THREE.Vector3()
const _p = new THREE.Vector3()
const _n = new THREE.Vector3()

/**
 * World plane that projects onto the vertical screen line at `ndcX` (-1 = left edge, 1 = right edge).
 * Its normal points to the right half of the screen: `material.clippingPlanes = [plane]` keeps what is drawn
 * right of the line, the negated plane what is drawn left of it. Recomputed on every frame, so the cut
 * stays vertical on screen while the camera orbits, pans or zooms.
 *  - Perspective: plane through the camera position containing the camera up vector and the view ray
 *    through (ndcX, 0).
 *  - Orthographic: normal = camera right, through the unprojected point (ndcX, 0).
 */
export function screenClipPlane(camera: THREE.PerspectiveCamera | THREE.OrthographicCamera, ndcX: number, out = new THREE.Plane()): THREE.Plane {
  camera.updateMatrixWorld()
  const e = camera.matrixWorld.elements
  _right.set(e[0]!, e[1]!, e[2]!).normalize()
  if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
    _p.set(ndcX, 0, 0).unproject(camera)
    return out.setFromNormalAndCoplanarPoint(_right, _p)
  }
  _up.set(e[4]!, e[5]!, e[6]!).normalize()
  _eye.setFromMatrixPosition(camera.matrixWorld)
  _p.set(ndcX, 0, 0.5).unproject(camera).sub(_eye).normalize()
  _n.crossVectors(_p, _up).normalize()
  if (_n.dot(_right) < 0) _n.negate()
  return out.setFromNormalAndCoplanarPoint(_n, _eye)
}

export interface EdgePoints {
  /** Every distinct polyline vertex (xyz triples). */
  points: Float32Array
  /** The subset where the polylines end, branch or turn sharply: the B-rep vertices / corners. */
  corners: Float32Array
}

/**
 * Distinct end points of line segments (pairs of xyz points, as in PartMesh.edges). Points closer than
 * `relTol` × the size of the bounding box merge. Corners are vertices that do not have exactly two segments
 * continuing almost straight (turn above `cornerDeg`).
 */
export function edgePoints(segments: ArrayLike<number>, relTol = 1e-5, cornerDeg = 25): EdgePoints {
  const count = Math.floor(segments.length / 3)
  if (count < 2) return { points: new Float32Array(0), corners: new Float32Array(0) }
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (let i = 0; i < count; i++) {
    const x = segments[3 * i]!
    const y = segments[3 * i + 1]!
    const z = segments[3 * i + 2]!
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
    if (z > maxZ) maxZ = z
  }
  const size = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-9)
  const q = 1 / (size * relTol)
  // Quantized cells fit in 17 bits per axis (relTol >= 1e-5): one exact numeric key per point.
  const B = 131072
  const index = new Map<number, number>()
  const pts: number[] = []
  const valence: number[] = []
  /** Up to two unit directions per vertex (towards its neighbours), for the straightness test. */
  const dirs: number[] = []
  const id = (k: number): number => {
    const x = segments[3 * k]!
    const y = segments[3 * k + 1]!
    const z = segments[3 * k + 2]!
    const key = (Math.round((x - minX) * q) * B + Math.round((y - minY) * q)) * B + Math.round((z - minZ) * q)
    let i = index.get(key)
    if (i === undefined) {
      i = valence.length
      index.set(key, i)
      pts.push(x, y, z)
      valence.push(0)
      dirs.push(0, 0, 0, 0, 0, 0)
    }
    return i
  }
  const addDir = (i: number, dx: number, dy: number, dz: number) => {
    const v = valence[i]!
    if (v < 2) {
      const l = Math.hypot(dx, dy, dz) || 1
      dirs[6 * i + 3 * v] = dx / l
      dirs[6 * i + 3 * v + 1] = dy / l
      dirs[6 * i + 3 * v + 2] = dz / l
    }
    valence[i] = v + 1
  }
  for (let s = 0; s + 1 < count; s += 2) {
    const a = id(s)
    const b = id(s + 1)
    if (a === b) continue
    const dx = pts[3 * b]! - pts[3 * a]!
    const dy = pts[3 * b + 1]! - pts[3 * a + 1]!
    const dz = pts[3 * b + 2]! - pts[3 * a + 2]!
    addDir(a, dx, dy, dz)
    addDir(b, -dx, -dy, -dz)
  }
  // Two segments continuing straight point in opposite directions: dot ≈ -1.
  const straight = -Math.cos((cornerDeg * Math.PI) / 180)
  const corners: number[] = []
  for (let i = 0; i < valence.length; i++) {
    let corner = valence[i] !== 2
    if (!corner) {
      const d = 6 * i
      const dot = dirs[d]! * dirs[d + 3]! + dirs[d + 1]! * dirs[d + 4]! + dirs[d + 2]! * dirs[d + 5]!
      corner = dot > straight
    }
    if (corner) corners.push(pts[3 * i]!, pts[3 * i + 1]!, pts[3 * i + 2]!)
  }
  return { points: Float32Array.from(pts), corners: Float32Array.from(corners) }
}
