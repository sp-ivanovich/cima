/**
 * Boundary conditions on the voxel mesh.
 *
 * A picked B-rep face maps to the boundary nodes of the voxel mesh (nodes with an empty cell around them)
 * that lie within 0.75 × the cell size of the face's triangles and look outwards on the same side as the
 * face. Loads are spread over those nodes by tributary area: the face is sampled finely and each sample's
 * area (and outward normal) goes to the nearest node of the set.
 *
 * Constraints: "fixed" = the three displacements zero; "sliding" = zero displacement along the face normal,
 * kept as a 3×3 projector per node (I − n·nᵀ) so that faces in any direction work. Both are applied to the
 * conjugate gradient by projection.
 */
import { faceTriangles, meshVolume } from './geometry'
import { nodePosition, type FemSystem } from './system'
import type { FemSolveInput, LoadDirection, SurfaceMesh, Vec3 } from './types'

export interface BoundaryData {
  boundary: Uint8Array
  /** Unit outward direction of each boundary node (towards its empty cells). */
  outward: Float32Array
}

export function boundaryNodes(sys: FemSystem): BoundaryData {
  const boundary = new Uint8Array(sys.nNodes)
  const outward = new Float32Array(3 * sys.nNodes)
  const [hx, hy, hz] = sys.grid.h
  for (let n = 0; n < sys.nNodes; n++) {
    const m = sys.mask[n]!
    if (m === 255) continue
    boundary[n] = 1
    let x = 0
    let y = 0
    let z = 0
    for (let b = 0; b < 8; b++) {
      if (m & (1 << b)) continue
      x += ((b & 1) - 0.5) * hx
      y += (((b >> 1) & 1) - 0.5) * hy
      z += (((b >> 2) & 1) - 0.5) * hz
    }
    const l = Math.hypot(x, y, z)
    if (l > 0) {
      outward[3 * n] = x / l
      outward[3 * n + 1] = y / l
      outward[3 * n + 2] = z / l
    }
  }
  return { boundary, outward }
}

/** Squared distance from p to triangle abc (closest point by Voronoi regions). */
export function pointTriangleDist2(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
): number {
  const abx = bx - ax, aby = by - ay, abz = bz - az
  const acx = cx - ax, acy = cy - ay, acz = cz - az
  const apx = px - ax, apy = py - ay, apz = pz - az
  const d1 = abx * apx + aby * apy + abz * apz
  const d2 = acx * apx + acy * apy + acz * apz
  const sq = (x: number, y: number, z: number) => x * x + y * y + z * z
  if (d1 <= 0 && d2 <= 0) return sq(apx, apy, apz)
  const bpx = px - bx, bpy = py - by, bpz = pz - bz
  const d3 = abx * bpx + aby * bpy + abz * bpz
  const d4 = acx * bpx + acy * bpy + acz * bpz
  if (d3 >= 0 && d4 <= d3) return sq(bpx, bpy, bpz)
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3)
    return sq(apx - v * abx, apy - v * aby, apz - v * abz)
  }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz
  const d5 = abx * cpx + aby * cpy + abz * cpz
  const d6 = acx * cpx + acy * cpy + acz * cpz
  if (d6 >= 0 && d5 <= d6) return sq(cpx, cpy, cpz)
  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6)
    return sq(apx - w * acx, apy - w * acy, apz - w * acz)
  }
  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6))
    return sq(bpx - w * (cx - bx), bpy - w * (cy - by), bpz - w * (cz - bz))
  }
  const denom = 1 / (va + vb + vc)
  const v = vb * denom
  const w = vc * denom
  return sq(apx - abx * v - acx * w, apy - aby * v - acy * w, apz - abz * v - acz * w)
}

/** Voxel nodes of a set of faces with their tributary areas and outward normals. */
export interface FaceNodes {
  nodes: number[]
  /** Tributary area (mm²) per node. */
  weight: Float64Array
  /** Area-weighted outward normal per node (3 values; its length is the node's area). */
  normal: Float64Array
  /** Unit outward normal per node (from its area, or the closest triangle). */
  unit: Float64Array
  /** Face area (mm²) and area-weighted mean outward normal (length 1 for a plane). */
  area: number
  meanNormal: Vec3
}

/**
 * Maps triangles (of one or more faces) to voxel nodes. `flip` = −1 when the mesh triangles are oriented
 * inwards.
 */
export function mapTriangles(sys: FemSystem, bd: BoundaryData, mesh: SurfaceMesh, tris: number[], flip: number): FaceNodes {
  const V = mesh.vertices
  const T = mesh.triangles
  const { origin: o, h, n: cells } = sys.grid
  const NX = cells[0] + 1
  const NY = cells[1] + 1
  const hmax = Math.max(h[0], h[1], h[2])
  const hmin = Math.min(h[0], h[1], h[2])
  const triN = new Float64Array(3 * tris.length)
  const triA = new Float64Array(tris.length)
  let area = 0
  const mean: Vec3 = [0, 0, 0]
  tris.forEach((t, q) => {
    const a = 3 * T[3 * t]!, b = 3 * T[3 * t + 1]!, c = 3 * T[3 * t + 2]!
    const ux = V[b]! - V[a]!, uy = V[b + 1]! - V[a + 1]!, uz = V[b + 2]! - V[a + 2]!
    const wx = V[c]! - V[a]!, wy = V[c + 1]! - V[a + 1]!, wz = V[c + 2]! - V[a + 2]!
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx
    const l = Math.hypot(nx, ny, nz)
    if (l === 0) return
    triN[3 * q] = (flip * nx) / l
    triN[3 * q + 1] = (flip * ny) / l
    triN[3 * q + 2] = (flip * nz) / l
    triA[q] = l / 2
    area += l / 2
    mean[0] += (flip * nx) / 2
    mean[1] += (flip * ny) / 2
    mean[2] += (flip * nz) / 2
  })
  if (area > 0) for (let a = 0; a < 3; a++) mean[a]! /= area

  const pick = (tol: number, normalTest: boolean): Map<number, { d: number; q: number }> => {
    const found = new Map<number, { d: number; q: number }>()
    const tol2 = tol * tol
    tris.forEach((t, q) => {
      if (triA[q] === 0) return
      const a = 3 * T[3 * t]!, b = 3 * T[3 * t + 1]!, c = 3 * T[3 * t + 2]!
      const ax = V[a]!, ay = V[a + 1]!, az = V[a + 2]!
      const bx = V[b]!, by = V[b + 1]!, bz = V[b + 2]!
      const cx = V[c]!, cy = V[c + 1]!, cz = V[c + 2]!
      const lo = [Math.min(ax, bx, cx) - tol, Math.min(ay, by, cy) - tol, Math.min(az, bz, cz) - tol]
      const hi = [Math.max(ax, bx, cx) + tol, Math.max(ay, by, cy) + tol, Math.max(az, bz, cz) + tol]
      const i0 = Math.max(0, Math.ceil((lo[0]! - o[0]) / h[0])), i1 = Math.min(cells[0], Math.floor((hi[0]! - o[0]) / h[0]))
      const j0 = Math.max(0, Math.ceil((lo[1]! - o[1]) / h[1])), j1 = Math.min(cells[1], Math.floor((hi[1]! - o[1]) / h[1]))
      const k0 = Math.max(0, Math.ceil((lo[2]! - o[2]) / h[2])), k1 = Math.min(cells[2], Math.floor((hi[2]! - o[2]) / h[2]))
      const tnx = triN[3 * q]!, tny = triN[3 * q + 1]!, tnz = triN[3 * q + 2]!
      for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const n = sys.nodeOf[i + NX * (j + NY * k)]!
        if (n < 0 || !bd.boundary[n]) continue
        if (normalTest && bd.outward[3 * n]! * tnx + bd.outward[3 * n + 1]! * tny + bd.outward[3 * n + 2]! * tnz < 0.05) continue
        const d = pointTriangleDist2(o[0] + i * h[0], o[1] + j * h[1], o[2] + k * h[2], ax, ay, az, bx, by, bz, cx, cy, cz)
        if (d > tol2) continue
        const prev = found.get(n)
        if (!prev || d < prev.d) found.set(n, { d, q })
      }
    })
    return found
  }
  let found = pick(0.75 * hmax, true)
  if (found.size === 0) found = pick(0.75 * hmax, false)
  if (found.size === 0) found = pick(1.5 * hmax, false)
  const nodes = [...found.keys()].sort((a, b) => a - b)
  const index = new Map<number, number>()
  nodes.forEach((n, i) => index.set(sys.nodeGrid[n]!, i))
  const weight = new Float64Array(nodes.length)
  const normal = new Float64Array(3 * nodes.length)
  const unit = new Float64Array(3 * nodes.length)
  nodes.forEach((n, i) => {
    const q = found.get(n)!.q
    unit[3 * i] = triN[3 * q]!
    unit[3 * i + 1] = triN[3 * q + 1]!
    unit[3 * i + 2] = triN[3 * q + 2]!
  })
  if (nodes.length === 0) return { nodes, weight, normal, unit, area, meanNormal: mean }

  // Tributary areas (consistent nodal loads): the face is sampled at sub-triangle centroids (spacing ≤ h/3)
  // and each sample's area goes to the face nodes of the cell around it with trilinear weights (the
  // nearest face node when none of them belongs to the face).
  const pos = nodes.map((n) => nodePosition(sys, n))
  const share = new Float64Array(8)
  const slot = new Int32Array(8)
  const distribute = (x: number, y: number, z: number, w: number, nx: number, ny: number, nz: number): void => {
    const ux = (x - o[0]) / h[0]
    const uy = (y - o[1]) / h[1]
    const uz = (z - o[2]) / h[2]
    const i0 = Math.min(cells[0] - 1, Math.max(0, Math.floor(ux)))
    const j0 = Math.min(cells[1] - 1, Math.max(0, Math.floor(uy)))
    const k0 = Math.min(cells[2] - 1, Math.max(0, Math.floor(uz)))
    const fx = Math.min(1, Math.max(0, ux - i0))
    const fy = Math.min(1, Math.max(0, uy - j0))
    const fz = Math.min(1, Math.max(0, uz - k0))
    let W = 0
    let cnt = 0
    for (let b = 0; b < 8; b++) {
      const dx = b & 1
      const dy = (b >> 1) & 1
      const dz = (b >> 2) & 1
      const s = index.get(i0 + dx + NX * (j0 + dy + NY * (k0 + dz)))
      if (s === undefined) continue
      const wt = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz)
      if (wt <= 0) continue
      slot[cnt] = s
      share[cnt++] = wt
      W += wt
    }
    if (W < 1e-6) {
      cnt = 1
      W = 1
      share[0] = 1
      slot[0] = nearest(x, y, z)
    }
    for (let q = 0; q < cnt; q++) {
      const s = slot[q]!
      const f = share[q]! / W
      weight[s]! += w * f
      normal[3 * s]! += nx * f
      normal[3 * s + 1]! += ny * f
      normal[3 * s + 2]! += nz * f
    }
  }
  const nearest = (x: number, y: number, z: number): number => {
    const ci = Math.round((x - o[0]) / h[0])
    const cj = Math.round((y - o[1]) / h[1])
    const ck = Math.round((z - o[2]) / h[2])
    let best = -1
    let bestD = Infinity
    for (let r = 1; r <= 3 && best < 0; r++) {
      for (let k = ck - r; k <= ck + r; k++) for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
        if (i < 0 || j < 0 || k < 0 || i > cells[0] || j > cells[1] || k > cells[2]) continue
        const s = index.get(i + NX * (j + NY * k))
        if (s === undefined) continue
        const p = pos[s]!
        const d = (p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2
        if (d < bestD) {
          bestD = d
          best = s
        }
      }
    }
    if (best >= 0) return best
    for (let s = 0; s < pos.length; s++) {
      const p = pos[s]!
      const d = (p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2
      if (d < bestD) {
        bestD = d
        best = s
      }
    }
    return best
  }
  tris.forEach((t, q) => {
    const A = triA[q]!
    if (A === 0) return
    const a = 3 * T[3 * t]!, b = 3 * T[3 * t + 1]!, c = 3 * T[3 * t + 2]!
    const ax = V[a]!, ay = V[a + 1]!, az = V[a + 2]!
    const ex = V[b]! - ax, ey = V[b + 1]! - ay, ez = V[b + 2]! - az
    const fx = V[c]! - ax, fy = V[c + 1]! - ay, fz = V[c + 2]! - az
    const edge = Math.max(Math.hypot(ex, ey, ez), Math.hypot(fx, fy, fz), Math.hypot(fx - ex, fy - ey, fz - ez))
    const m = Math.max(1, Math.min(400, Math.ceil(edge / (hmin / 3))))
    const w = A / (m * m)
    const nx = triN[3 * q]! * w, ny = triN[3 * q + 1]! * w, nz = triN[3 * q + 2]! * w
    const add = (u: number, v: number) => distribute(ax + u * ex + v * fx, ay + u * ey + v * fy, az + u * ez + v * fz, w, nx, ny, nz)
    for (let i = 0; i < m; i++) {
      for (let j = 0; j < m - i; j++) {
        add((i + 1 / 3) / m, (j + 1 / 3) / m)
        if (i + j < m - 1) add((i + 2 / 3) / m, (j + 2 / 3) / m)
      }
    }
  })
  for (let i = 0; i < nodes.length; i++) {
    const l = Math.hypot(normal[3 * i]!, normal[3 * i + 1]!, normal[3 * i + 2]!)
    if (l > 1e-12 * area) for (let a = 0; a < 3; a++) unit[3 * i + a] = normal[3 * i + a]! / l
  }
  return { nodes, weight, normal, unit, area, meanNormal: mean }
}

export const DIRECTIONS: Record<Exclude<LoadDirection, 'normal'>, Vec3> = {
  '+X': [1, 0, 0],
  '-X': [-1, 0, 0],
  '+Y': [0, 1, 0],
  '-Y': [0, -1, 0],
  '+Z': [0, 0, 1],
  '-Z': [0, 0, -1],
}

export const GRAVITY = 9.80665

/** Constraints as projections: fixed nodes, and 3×3 projectors (I − Σ n·nᵀ) of the sliding nodes. */
export interface Constraints {
  fixed: Uint8Array
  /** The fixed nodes as a list. */
  fixedNodes: Int32Array
  projNodes: Int32Array
  projP: Float64Array
}

export interface AppliedBcs {
  force: Float64Array
  constraints: Constraints
  applied: Vec3
  emptyFixtures: number[]
  emptyLoads: number[]
  warnings: string[]
}

export function applyBoundaryConditions(sys: FemSystem, mesh: SurfaceMesh, input: FemSolveInput): AppliedBcs {
  const bd = boundaryNodes(sys)
  const flip = meshVolume(mesh) < 0 ? -1 : 1
  const force = new Float64Array(3 * sys.nNodes)
  const fixed = new Uint8Array(sys.nNodes)
  const slide = new Map<number, Vec3[]>()
  const warnings: string[] = []
  const emptyFixtures: number[] = []
  const emptyLoads: number[] = []
  const applied: Vec3 = [0, 0, 0]

  input.fixtures.forEach((fx, idx) => {
    const fn = mapTriangles(sys, bd, mesh, faceTriangles(mesh, fx.faces), flip)
    if (fn.nodes.length === 0) {
      emptyFixtures.push(idx)
      return
    }
    fn.nodes.forEach((n, i) => {
      if (fx.kind === 'fixed') fixed[n] = 1
      else {
        const list = slide.get(n) ?? []
        list.push([fn.unit[3 * i]!, fn.unit[3 * i + 1]!, fn.unit[3 * i + 2]!])
        slide.set(n, list)
      }
    })
  })

  input.loads.forEach((ld, idx) => {
    const fn = mapTriangles(sys, bd, mesh, faceTriangles(mesh, ld.faces), flip)
    if (fn.nodes.length === 0 || !(fn.area > 0)) {
      emptyLoads.push(idx)
      return
    }
    if (!Number.isFinite(ld.value) || ld.value === 0) return
    if (ld.kind === 'pressure') {
      // Positive pressure pushes into the part: f = −p · n · A.
      fn.nodes.forEach((n, i) => {
        for (let a = 0; a < 3; a++) {
          const f = -ld.value * fn.normal[3 * i + a]!
          force[3 * n + a]! += f
          applied[a]! += f
        }
      })
      return
    }
    let d: Vec3
    if (ld.direction === 'normal') {
      const m = fn.meanNormal
      const l = Math.hypot(m[0], m[1], m[2])
      if (l < 0.5) warnings.push('Una carga «normal a la cara» está sobre una cara curva: su dirección media es poco definida; elige mejor una dirección global.')
      d = l > 1e-9 ? [-m[0] / l, -m[1] / l, -m[2] / l] : [0, 0, -1]
    } else d = DIRECTIONS[ld.direction]
    const W = fn.weight.reduce((s, w) => s + w, 0) || 1
    fn.nodes.forEach((n, i) => {
      const s = (ld.value * fn.weight[i]!) / W
      for (let a = 0; a < 3; a++) {
        force[3 * n + a]! += s * d[a]!
        applied[a]! += s * d[a]!
      }
    })
  })

  if (input.gravity && input.material.density > 0) {
    const [hx, hy, hz] = sys.grid.h
    // Element weight (N): ρ [kg/m³] · V [mm³] · 1e-9 · g, an eighth to each node, along −Z.
    const w = (input.material.density * hx * hy * hz * 1e-9 * GRAVITY) / 8
    for (let n = 0; n < sys.nNodes; n++) {
      let m = sys.mask[n]!
      let c = 0
      while (m) {
        c += m & 1
        m >>= 1
      }
      force[3 * n + 2]! -= w * c
      applied[2] -= w * c
    }
  }

  // Sliding normals → orthonormal constrained directions → projector.
  const projNodes: number[] = []
  const projP: number[] = []
  for (const [n, normals] of slide) {
    if (fixed[n]) continue
    const q: Vec3[] = []
    for (const v of normals) {
      const w: Vec3 = [...v]
      for (const b of q) {
        const d = w[0] * b[0] + w[1] * b[1] + w[2] * b[2]
        for (let a = 0; a < 3; a++) w[a]! -= d * b[a]!
      }
      const l = Math.hypot(w[0], w[1], w[2])
      if (l > 0.2) q.push([w[0] / l, w[1] / l, w[2] / l])
    }
    if (q.length === 0) continue
    if (q.length >= 3) {
      fixed[n] = 1
      continue
    }
    projNodes.push(n)
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      let v = r === c ? 1 : 0
      for (const b of q) v -= b[r]! * b[c]!
      projP.push(v)
    }
  }
  const lost = (list: number[], what: string) =>
    list.length && warnings.push(`${list.length === 1 ? `Una ${what}` : `${list.length} ${what}s`} no ${list.length === 1 ? 'alcanza' : 'alcanzan'} ningún nodo de la malla (cara demasiado pequeña): no se ${list.length === 1 ? 'aplica' : 'aplican'}.`)
  lost(emptyFixtures, 'fijación')
  lost(emptyLoads, 'carga')
  return {
    force,
    constraints: { fixed, fixedNodes: fixedList(fixed), projNodes: Int32Array.from(projNodes), projP: Float64Array.from(projP) },
    applied,
    emptyFixtures,
    emptyLoads,
    warnings,
  }
}

function fixedList(fixed: Uint8Array): Int32Array {
  let c = 0
  for (let n = 0; n < fixed.length; n++) c += fixed[n]!
  const out = new Int32Array(c)
  for (let n = 0, i = 0; n < fixed.length; n++) if (fixed[n]) out[i++] = n
  return out
}

/** Zeroes the constrained components of a vector (fixed: all three; sliding: the normal part). */
export function project(c: Constraints, v: Float64Array): void {
  const { fixedNodes, projNodes, projP } = c
  for (let i = 0; i < fixedNodes.length; i++) {
    const n = fixedNodes[i]!
    v[3 * n] = v[3 * n + 1] = v[3 * n + 2] = 0
  }
  for (let i = 0; i < projNodes.length; i++) {
    const n = projNodes[i]!
    const o = 9 * i
    const x = v[3 * n]!, y = v[3 * n + 1]!, z = v[3 * n + 2]!
    v[3 * n] = projP[o]! * x + projP[o + 1]! * y + projP[o + 2]! * z
    v[3 * n + 1] = projP[o + 3]! * x + projP[o + 4]! * y + projP[o + 5]! * z
    v[3 * n + 2] = projP[o + 6]! * x + projP[o + 7]! * y + projP[o + 8]! * z
  }
}

/** Eigen-decomposition of a small symmetric matrix (cyclic Jacobi). Returns eigenvalues and column eigenvectors. */
export function symmetricEigen(A: number[], n: number): { values: number[]; vectors: number[] } {
  const a = A.slice()
  const v = new Array<number>(n * n).fill(0)
  for (let i = 0; i < n; i++) v[i * n + i] = 1
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p * n + q]! ** 2
    if (off < 1e-30) break
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q]!
        if (Math.abs(apq) < 1e-300) continue
        const theta = (a[q * n + q]! - a[p * n + p]!) / (2 * apq)
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1))
        const c = 1 / Math.sqrt(t * t + 1)
        const s = t * c
        for (let k = 0; k < n; k++) {
          const akp = a[k * n + p]!
          const akq = a[k * n + q]!
          a[k * n + p] = c * akp - s * akq
          a[k * n + q] = s * akp + c * akq
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p * n + k]!
          const aqk = a[q * n + k]!
          a[p * n + k] = c * apk - s * aqk
          a[q * n + k] = s * apk + c * aqk
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k * n + p]!
          const vkq = v[k * n + q]!
          v[k * n + p] = c * vkp - s * vkq
          v[k * n + q] = s * vkp + c * vkq
        }
      }
    }
  }
  return { values: Array.from({ length: n }, (_, i) => a[i * n + i]!), vectors: v }
}

const AXES = ['X', 'Y', 'Z']

/**
 * Rigid-body motion the constraints of a group of nodes do not prevent, described for the user
 * ("desplazarse en X", "girar alrededor de Z"), or null when the group is held.
 */
export function freeRigidMotion(sys: FemSystem, c: Constraints, nodes: ArrayLike<number>): string | null {
  const projIndex = new Map<number, number>()
  for (let i = 0; i < c.projNodes.length; i++) projIndex.set(c.projNodes[i]!, i)
  // Centre and size of the group.
  let cx = 0, cy = 0, cz = 0
  for (let i = 0; i < nodes.length; i++) {
    const p = nodePosition(sys, nodes[i]!)
    cx += p[0]
    cy += p[1]
    cz += p[2]
  }
  cx /= nodes.length
  cy /= nodes.length
  cz /= nodes.length
  let L = 0
  for (let i = 0; i < nodes.length; i++) {
    const p = nodePosition(sys, nodes[i]!)
    L = Math.max(L, Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz))
  }
  L = Math.max(L, 1e-9)
  const G = new Array<number>(36).fill(0)
  const C = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  let any = false
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!
    const pi = projIndex.get(n)
    if (c.fixed[n]) for (let r = 0; r < 9; r++) C[r] = r % 4 === 0 ? 1 : 0
    else if (pi !== undefined) for (let r = 0; r < 9; r++) C[r] = (r % 4 === 0 ? 1 : 0) - c.projP[9 * pi + r]!
    else continue
    any = true
    const p = nodePosition(sys, n)
    const qx = (p[0] - cx) / L, qy = (p[1] - cy) / L, qz = (p[2] - cz) / L
    // Φ (3 × 6) = [I | W], W·ω = ω × q.
    const Phi = [1, 0, 0, 0, qz, -qy, 0, 1, 0, -qz, 0, qx, 0, 0, 1, qy, -qx, 0]
    // G += Φᵀ C Φ.
    const CP = new Array<number>(18).fill(0)
    for (let r = 0; r < 3; r++) for (let k = 0; k < 6; k++) CP[r * 6 + k] = C[r * 3]! * Phi[k]! + C[r * 3 + 1]! * Phi[6 + k]! + C[r * 3 + 2]! * Phi[12 + k]!
    for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) G[a * 6 + b]! += Phi[a]! * CP[b]! + Phi[6 + a]! * CP[6 + b]! + Phi[12 + a]! * CP[12 + b]!
  }
  if (!any) return 'moverse libremente (no tiene ninguna fijación)'
  const { values, vectors } = symmetricEigen(G, 6)
  const max = Math.max(...values.map(Math.abs), 1e-300)
  let k = 0
  for (let i = 1; i < 6; i++) if (values[i]! < values[k]!) k = i
  if (values[k]! > 1e-7 * max) return null
  const ev = [0, 1, 2, 3, 4, 5].map((i) => vectors[i * 6 + k]!)
  const t = Math.hypot(ev[0]!, ev[1]!, ev[2]!)
  const r = Math.hypot(ev[3]!, ev[4]!, ev[5]!)
  const part = t >= r ? ev.slice(0, 3) : ev.slice(3)
  let ax = 0
  for (let i = 1; i < 3; i++) if (Math.abs(part[i]!) > Math.abs(part[ax]!)) ax = i
  return t >= r ? `desplazarse en ${AXES[ax]}` : `girar alrededor de ${AXES[ax]}`
}

