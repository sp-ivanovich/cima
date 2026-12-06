/**
 * Load arrows of the FEM set-up (pure): a few well-spread points on the loaded faces with the direction of
 * the load. Arrows that push into the part end on the surface; arrows that pull start on it.
 */
import { faceTriangles } from '@shared/fem/geometry'
import { DIRECTIONS } from '@shared/fem/bc'
import type { LoadDirection, LoadKind, SurfaceMesh, Vec3 } from '@shared/fem/types'

export interface LoadArrow {
  at: Vec3
  /** Unit direction of the load. */
  dir: Vec3
  /** True when the arrow ends at `at` (pushes into the part). */
  tipAtPoint: boolean
}

/** Deterministic pseudo-random sequence. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/**
 * Arrows for a load on the given faces. `flip` = −1 when the mesh is oriented inwards. Candidate points are
 * spread over the faces by area, then the most spread `max` of them are kept (farthest-point sampling).
 */
export function loadArrows(
  mesh: SurfaceMesh,
  faceIds: number[],
  kind: LoadKind,
  direction: LoadDirection,
  max = 9,
  flip = 1,
): LoadArrow[] {
  const tris = faceTriangles(mesh, faceIds)
  if (tris.length === 0) return []
  const V = mesh.vertices
  const T = mesh.triangles
  const areas: number[] = []
  const normals: Vec3[] = []
  let total = 0
  const mean: Vec3 = [0, 0, 0]
  for (const t of tris) {
    const a = 3 * T[3 * t]!, b = 3 * T[3 * t + 1]!, c = 3 * T[3 * t + 2]!
    const ux = V[b]! - V[a]!, uy = V[b + 1]! - V[a + 1]!, uz = V[b + 2]! - V[a + 2]!
    const wx = V[c]! - V[a]!, wy = V[c + 1]! - V[a + 1]!, wz = V[c + 2]! - V[a + 2]!
    const n: Vec3 = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx]
    const l = Math.hypot(n[0], n[1], n[2])
    areas.push(l / 2)
    total += l / 2
    normals.push(l > 0 ? [(flip * n[0]) / l, (flip * n[1]) / l, (flip * n[2]) / l] : [0, 0, 1])
    mean[0] += (flip * n[0]) / 2
    mean[1] += (flip * n[1]) / 2
    mean[2] += (flip * n[2]) / 2
  }
  if (!(total > 0)) return []
  const ml = Math.hypot(mean[0], mean[1], mean[2])
  const meanUnit: Vec3 = ml > 1e-12 ? [mean[0] / ml, mean[1] / ml, mean[2] / ml] : [0, 0, 1]
  // Candidates: about 160 points spread by area.
  const rand = rng(12345)
  const cand: Array<{ p: Vec3; n: Vec3 }> = []
  const want = 160
  tris.forEach((t, q) => {
    const k = Math.max(areas[q]! > 0 ? 1 : 0, Math.round((areas[q]! / total) * want))
    const a = 3 * T[3 * t]!, b = 3 * T[3 * t + 1]!, c = 3 * T[3 * t + 2]!
    for (let i = 0; i < k; i++) {
      let u = rand()
      let v = rand()
      if (u + v > 1) {
        u = 1 - u
        v = 1 - v
      }
      // Keep away from the triangle edges a little (shrink towards the centroid).
      u = 1 / 3 + 0.8 * (u - 1 / 3)
      v = 1 / 3 + 0.8 * (v - 1 / 3)
      const w = 1 - u - v
      cand.push({
        p: [V[a]! * w + V[b]! * u + V[c]! * v, V[a + 1]! * w + V[b + 1]! * u + V[c + 1]! * v, V[a + 2]! * w + V[b + 2]! * u + V[c + 2]! * v],
        n: normals[q]!,
      })
    }
  })
  if (cand.length === 0) return []
  // Farthest-point sampling, starting near the centroid of the candidates.
  const cx = cand.reduce((s, c) => s + c.p[0], 0) / cand.length
  const cy = cand.reduce((s, c) => s + c.p[1], 0) / cand.length
  const cz = cand.reduce((s, c) => s + c.p[2], 0) / cand.length
  const d2 = (p: Vec3, x: number, y: number, z: number) => (p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2
  let first = 0
  for (let i = 1; i < cand.length; i++) if (d2(cand[i]!.p, cx, cy, cz) < d2(cand[first]!.p, cx, cy, cz)) first = i
  const chosen = [first]
  const dist = cand.map((c) => d2(c.p, ...cand[first]!.p))
  while (chosen.length < Math.min(max, cand.length)) {
    let best = -1
    for (let i = 0; i < cand.length; i++) if (best < 0 || dist[i]! > dist[best]!) best = i
    if (dist[best]! <= 1e-12) break
    chosen.push(best)
    for (let i = 0; i < cand.length; i++) dist[i] = Math.min(dist[i]!, d2(cand[i]!.p, ...cand[best]!.p))
  }
  return chosen.map((i) => {
    const c = cand[i]!
    let dir: Vec3
    if (kind === 'pressure') dir = [-c.n[0], -c.n[1], -c.n[2]]
    else if (direction === 'normal') dir = [-meanUnit[0], -meanUnit[1], -meanUnit[2]]
    else dir = DIRECTIONS[direction]
    const outward = c.n[0] * dir[0] + c.n[1] * dir[1] + c.n[2] * dir[2]
    return { at: c.p, dir, tipAtPoint: outward <= 0 }
  })
}
