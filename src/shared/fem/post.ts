/**
 * Results of a solved voxel model: stresses (element corners → nodal averages, element centres), reactions
 * and sampling of nodal fields at arbitrary points (the part's own surface vertices).
 */
import type { Constraints } from './bc'
import type { ElementMatrices } from './element'
import { vonMises } from './element'
import { matvec, nodePosition, type FemSystem } from './system'
import type { Vec3 } from './types'

export interface StressFields {
  /** Nodal-averaged stress tensor (6 per node, Voigt) and its von Mises value (MPa). */
  nodeStress: Float32Array
  vmNode: Float32Array
  /** Von Mises at the element centres, per grid cell (NaN for empty cells). */
  vmElem: Float32Array
}

export function recoverStresses(sys: FemSystem, el: ElementMatrices, u: Float64Array): StressFields {
  const [nx, ny, nz] = sys.grid.n
  const NX = nx + 1
  const NY = ny + 1
  const sum = new Float64Array(6 * sys.nNodes)
  const cnt = new Uint8Array(sys.nNodes)
  const vmElem = new Float32Array(sys.solid.length).fill(NaN)
  const ue = new Float64Array(24)
  const nodes = new Int32Array(8)
  const s = new Float64Array(6)
  const S = el.S
  const corner = [0, 1, NX, NX + 1, NX * NY, NX * NY + 1, NX * NY + NX, NX * NY + NX + 1]
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const c = i + nx * (j + ny * k)
    if (!sys.solid[c]) continue
    const g = i + NX * (j + NY * k)
    for (let a = 0; a < 8; a++) {
      const n = sys.nodeOf[g + corner[a]!]!
      nodes[a] = n
      ue[3 * a] = u[3 * n]!
      ue[3 * a + 1] = u[3 * n + 1]!
      ue[3 * a + 2] = u[3 * n + 2]!
    }
    for (let p = 0; p < 9; p++) {
      const base = p * 144
      for (let r = 0; r < 6; r++) {
        let v = 0
        const o = base + r * 24
        for (let q = 0; q < 24; q++) v += S[o + q]! * ue[q]!
        s[r] = v
      }
      if (p === 8) vmElem[c] = vonMises(s)
      else {
        const n = nodes[p]!
        for (let r = 0; r < 6; r++) sum[6 * n + r]! += s[r]!
        cnt[n]!++
      }
    }
  }
  const nodeStress = new Float32Array(6 * sys.nNodes)
  const vmNode = new Float32Array(sys.nNodes)
  for (let n = 0; n < sys.nNodes; n++) {
    const m = cnt[n]! || 1
    for (let r = 0; r < 6; r++) s[r] = sum[6 * n + r]! / m
    for (let r = 0; r < 6; r++) nodeStress[6 * n + r] = s[r]!
    vmNode[n] = vonMises(s)
  }
  return { nodeStress, vmNode, vmElem }
}

/** Sum of the support reactions (N): K·u − f at the constrained nodes (normal part for sliding ones). */
export function reactionSum(sys: FemSystem, u: Float64Array, f: Float64Array, c: Constraints): Vec3 {
  const ku = new Float64Array(u.length)
  matvec(sys, u, ku)
  const R: Vec3 = [0, 0, 0]
  for (let n = 0; n < sys.nNodes; n++) {
    if (!c.fixed[n]) continue
    for (let a = 0; a < 3; a++) R[a]! += ku[3 * n + a]! - f[3 * n + a]!
  }
  for (let i = 0; i < c.projNodes.length; i++) {
    const n = c.projNodes[i]!
    const r = [0, 1, 2].map((a) => ku[3 * n + a]! - f[3 * n + a]!)
    for (let a = 0; a < 3; a++) {
      // (I − P) · r
      let v = r[a]!
      for (let b = 0; b < 3; b++) v -= c.projP[9 * i + 3 * a + b]! * r[b]!
      R[a]! += v
    }
  }
  return R
}

/**
 * Nodal field (`ncomp` values per node) at points: trilinear interpolation over the active corners of the
 * cell containing the point; the nearest active node when none of them is active.
 */
export function sampleNodal(sys: FemSystem, values: ArrayLike<number>, ncomp: number, points: ArrayLike<number>): Float32Array {
  const np = Math.floor(points.length / 3)
  const out = new Float32Array(np * ncomp)
  const { origin: o, h, n: cells } = sys.grid
  const NX = cells[0] + 1
  const NY = cells[1] + 1
  const acc = new Float64Array(ncomp)
  let boundaryList: number[] | null = null
  for (let p = 0; p < np; p++) {
    const x = points[3 * p]!
    const y = points[3 * p + 1]!
    const z = points[3 * p + 2]!
    const ux = (x - o[0]) / h[0]
    const uy = (y - o[1]) / h[1]
    const uz = (z - o[2]) / h[2]
    const i = Math.min(cells[0] - 1, Math.max(0, Math.floor(ux)))
    const j = Math.min(cells[1] - 1, Math.max(0, Math.floor(uy)))
    const k = Math.min(cells[2] - 1, Math.max(0, Math.floor(uz)))
    const fx = Math.min(1, Math.max(0, ux - i))
    const fy = Math.min(1, Math.max(0, uy - j))
    const fz = Math.min(1, Math.max(0, uz - k))
    acc.fill(0)
    let W = 0
    for (let b = 0; b < 8; b++) {
      const dx = b & 1
      const dy = (b >> 1) & 1
      const dz = (b >> 2) & 1
      const n = sys.nodeOf[i + dx + NX * (j + dy + NY * (k + dz))]!
      if (n < 0) continue
      const w = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz)
      if (w <= 0) continue
      W += w
      for (let c = 0; c < ncomp; c++) acc[c]! += w * values[ncomp * n + c]!
    }
    if (W > 1e-6) {
      for (let c = 0; c < ncomp; c++) out[p * ncomp + c] = acc[c]! / W
      continue
    }
    // Outside the voxel solid: nearest active node, searching growing shells, then every boundary node.
    const ci = Math.round(ux)
    const cj = Math.round(uy)
    const ck = Math.round(uz)
    let best = -1
    let bestD = Infinity
    for (let r = 1; r <= 4 && best < 0; r++) {
      for (let kk = ck - r; kk <= ck + r; kk++) for (let jj = cj - r; jj <= cj + r; jj++) for (let ii = ci - r; ii <= ci + r; ii++) {
        if (ii < 0 || jj < 0 || kk < 0 || ii > cells[0] || jj > cells[1] || kk > cells[2]) continue
        const n = sys.nodeOf[ii + NX * (jj + NY * kk)]!
        if (n < 0) continue
        const d = ((ii - ux) * h[0]) ** 2 + ((jj - uy) * h[1]) ** 2 + ((kk - uz) * h[2]) ** 2
        if (d < bestD) {
          bestD = d
          best = n
        }
      }
    }
    if (best < 0) {
      if (!boundaryList) {
        boundaryList = []
        for (let n = 0; n < sys.nNodes; n++) if (sys.mask[n] !== 255) boundaryList.push(n)
      }
      for (const n of boundaryList) {
        const q = nodePosition(sys, n)
        const d = (q[0] - x) ** 2 + (q[1] - y) ** 2 + (q[2] - z) ** 2
        if (d < bestD) {
          bestD = d
          best = n
        }
      }
    }
    if (best >= 0) for (let c = 0; c < ncomp; c++) out[p * ncomp + c] = values[ncomp * best + c]!
  }
  return out
}
