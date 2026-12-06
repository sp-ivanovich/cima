/**
 * 8-node hexahedron with incompatible modes (Wilson–Taylor, the "C3D8I" family) for a box of size hx × hy × hz.
 *
 * The displacement field adds three bubble modes (1-ξ², 1-η², 1-ζ²) per displacement component to the
 * trilinear one: 9 internal parameters, condensed statically, so the element bends without the shear locking
 * of the plain trilinear hexahedron (thin walls with two elements across behave). Every voxel has the same
 * shape, so one 24×24 stiffness matrix serves the whole mesh. 2×2×2 Gauss integration is exact for a box.
 *
 * Local node a = ax + 2·ay + 4·az with corner (ax, ay, az) ∈ {0,1}³; DOF 3a + c (c = x, y, z).
 * Voigt order of stresses/strains: xx, yy, zz, xy, yz, zx (engineering shear strains).
 */
import type { Vec3 } from './types'

export interface ElementMatrices {
  h: Vec3
  /** Condensed stiffness, 24 × 24 row-major (N/mm). */
  K: Float64Array
  /**
   * Stress recovery matrices (6 × 24 each, MPa per mm) at the 8 corners (index = local node) and the centre
   * (index 8): σ = S_p · u_e, the internal modes recovered from the nodal displacements.
   */
  S: Float64Array
}

/** Isotropic elasticity matrix (6 × 6 row-major). */
export function elasticity(E: number, nu: number): Float64Array {
  const lam = (E * nu) / ((1 + nu) * (1 - 2 * nu))
  const mu = E / (2 * (1 + nu))
  const D = new Float64Array(36)
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) D[i * 6 + j] = lam
    D[i * 6 + i] = lam + 2 * mu
    D[(i + 3) * 6 + i + 3] = mu
  }
  return D
}

/** Strain-displacement matrix (6 × 33: 24 nodal DOFs then 9 internal ones) at natural point (ξ, η, ζ). */
function strainMatrix(h: Vec3, xi: number, eta: number, zeta: number): Float64Array {
  const B = new Float64Array(6 * 33)
  const fx = 2 / h[0]
  const fy = 2 / h[1]
  const fz = 2 / h[2]
  const put = (col: number, gx: number, gy: number, gz: number) => {
    // col = first of the three DOF columns (x, y, z) sharing the gradient (gx, gy, gz).
    B[0 * 33 + col] = gx
    B[1 * 33 + col + 1] = gy
    B[2 * 33 + col + 2] = gz
    B[3 * 33 + col] = gy
    B[3 * 33 + col + 1] = gx
    B[4 * 33 + col + 1] = gz
    B[4 * 33 + col + 2] = gy
    B[5 * 33 + col] = gz
    B[5 * 33 + col + 2] = gx
  }
  for (let a = 0; a < 8; a++) {
    const s = 2 * (a & 1) - 1
    const t = 2 * ((a >> 1) & 1) - 1
    const r = 2 * ((a >> 2) & 1) - 1
    const gx = (s * (1 + t * eta) * (1 + r * zeta)) / 8
    const gy = ((1 + s * xi) * t * (1 + r * zeta)) / 8
    const gz = ((1 + s * xi) * (1 + t * eta) * r) / 8
    put(3 * a, gx * fx, gy * fy, gz * fz)
  }
  // Incompatible modes P0 = 1-ξ², P1 = 1-η², P2 = 1-ζ².
  put(24, -2 * xi * fx, 0, 0)
  put(27, 0, -2 * eta * fy, 0)
  put(30, 0, 0, -2 * zeta * fz)
  return B
}

/** Inverse of a small dense symmetric positive-definite matrix (Gauss–Jordan). */
function invert(A: Float64Array, n: number): Float64Array {
  const M = new Float64Array(n * 2 * n)
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) M[i * 2 * n + j] = A[i * n + j]!
    M[i * 2 * n + n + i] = 1
  }
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r * 2 * n + c]!) > Math.abs(M[p * 2 * n + c]!)) p = r
    if (p !== c) {
      for (let j = 0; j < 2 * n; j++) {
        const tmp = M[c * 2 * n + j]!
        M[c * 2 * n + j] = M[p * 2 * n + j]!
        M[p * 2 * n + j] = tmp
      }
    }
    const d = M[c * 2 * n + c]!
    for (let j = 0; j < 2 * n; j++) M[c * 2 * n + j]! /= d
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = M[r * 2 * n + c]!
      if (f === 0) continue
      for (let j = 0; j < 2 * n; j++) M[r * 2 * n + j]! -= f * M[c * 2 * n + j]!
    }
  }
  const out = new Float64Array(n * n)
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out[i * n + j] = M[i * 2 * n + n + j]!
  return out
}

export function hexIncompatible(h: Vec3, E: number, nu: number): ElementMatrices {
  const D = elasticity(E, nu)
  const g = 1 / Math.sqrt(3)
  const detJ = (h[0] * h[1] * h[2]) / 8
  const K33 = new Float64Array(33 * 33)
  const DB = new Float64Array(6 * 33)
  for (const xi of [-g, g]) {
    for (const eta of [-g, g]) {
      for (const zeta of [-g, g]) {
        const B = strainMatrix(h, xi, eta, zeta)
        DB.fill(0)
        for (let i = 0; i < 6; i++) for (let k = 0; k < 6; k++) {
          const d = D[i * 6 + k]!
          if (d === 0) continue
          for (let j = 0; j < 33; j++) DB[i * 33 + j]! += d * B[k * 33 + j]!
        }
        for (let p = 0; p < 33; p++) for (let i = 0; i < 6; i++) {
          const b = B[i * 33 + p]!
          if (b === 0) continue
          const w = b * detJ
          for (let q = 0; q < 33; q++) K33[p * 33 + q]! += w * DB[i * 33 + q]!
        }
      }
    }
  }
  const Kii = new Float64Array(81)
  for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) Kii[i * 9 + j] = K33[(24 + i) * 33 + 24 + j]!
  const Kinv = invert(Kii, 9)
  // R = Kii⁻¹ · Kic (9 × 24): internal parameters α = −R · u.
  const R = new Float64Array(9 * 24)
  for (let i = 0; i < 9; i++) for (let j = 0; j < 24; j++) {
    let s = 0
    for (let k = 0; k < 9; k++) s += Kinv[i * 9 + k]! * K33[(24 + k) * 33 + j]!
    R[i * 24 + j] = s
  }
  const K = new Float64Array(24 * 24)
  for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) {
    let s = K33[i * 33 + j]!
    for (let k = 0; k < 9; k++) s -= K33[i * 33 + 24 + k]! * R[k * 24 + j]!
    K[i * 24 + j] = s
  }
  // Exact symmetry.
  for (let i = 0; i < 24; i++) for (let j = i + 1; j < 24; j++) {
    const m = (K[i * 24 + j]! + K[j * 24 + i]!) / 2
    K[i * 24 + j] = m
    K[j * 24 + i] = m
  }
  const S = new Float64Array(9 * 6 * 24)
  const pts: Array<[number, number, number]> = []
  for (let a = 0; a < 8; a++) pts.push([2 * (a & 1) - 1, 2 * ((a >> 1) & 1) - 1, 2 * ((a >> 2) & 1) - 1])
  pts.push([0, 0, 0])
  const Be = new Float64Array(6 * 24)
  pts.forEach(([xi, eta, zeta], p) => {
    const B = strainMatrix(h, xi, eta, zeta)
    // Effective strain matrix B_c − B_i · R.
    for (let i = 0; i < 6; i++) for (let j = 0; j < 24; j++) {
      let s = B[i * 33 + j]!
      for (let k = 0; k < 9; k++) s -= B[i * 33 + 24 + k]! * R[k * 24 + j]!
      Be[i * 24 + j] = s
    }
    for (let i = 0; i < 6; i++) for (let j = 0; j < 24; j++) {
      let s = 0
      for (let k = 0; k < 6; k++) s += D[i * 6 + k]! * Be[k * 24 + j]!
      S[p * 144 + i * 24 + j] = s
    }
  })
  return { h, K, S }
}

/** Von Mises equivalent stress of a Voigt stress vector (xx, yy, zz, xy, yz, zx) at offset `o`. */
export function vonMises(s: ArrayLike<number>, o = 0): number {
  const sx = s[o]!, sy = s[o + 1]!, sz = s[o + 2]!
  const txy = s[o + 3]!, tyz = s[o + 4]!, tzx = s[o + 5]!
  return Math.sqrt(0.5 * ((sx - sy) ** 2 + (sy - sz) ** 2 + (sz - sx) ** 2) + 3 * (txy * txy + tyz * tyz + tzx * tzx))
}
