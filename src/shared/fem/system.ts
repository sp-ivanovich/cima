/**
 * Matrix-free stiffness operator of a voxel mesh.
 *
 * Every element is the same box, so the global matrix row of a node only depends on which of its 8 surrounding
 * cells are solid (an 8-bit mask): the 27 neighbour blocks (3×3) of each of the 256 masks are precomputed from
 * the element matrix ("stencils"), and K·x is evaluated node by node from them. About half the work of an
 * element-by-element product and no assembled sparse matrix.
 *
 * Grid nodes: (nx+1)·(ny+1)·(nz+1), index i + NX·(j + NY·k). Active nodes (touching a solid cell) are numbered
 * in grid order; vectors hold 3 values per active node.
 */
import type { GridSpec } from './types'

export interface FemSystem {
  grid: GridSpec
  solid: Uint8Array
  nElements: number
  nNodes: number
  /** Active node → grid node, grid node → active node (−1 when inactive). */
  nodeGrid: Int32Array
  nodeOf: Int32Array
  /** Bit b (b = dx + 2·dy + 4·dz) set when cell (i−1+dx, j−1+dy, k−1+dz) is solid. */
  mask: Uint8Array
  /** Neighbour active node for each of the 27 offsets (−1 when the block is zero). */
  nbr: Int32Array
  /** 256 masks × 27 neighbours × 3×3 blocks. */
  stencil: Float64Array
}

/** Offset index of a neighbour (ox, oy, oz) ∈ {−1, 0, 1}³. */
export const offsetIndex = (ox: number, oy: number, oz: number) => ox + 1 + 3 * (oy + 1) + 9 * (oz + 1)
export const CENTER = 13

export function buildStencils(K: Float64Array): { stencil: Float64Array; nonzero: Uint8Array } {
  const stencil = new Float64Array(256 * 243)
  const nonzero = new Uint8Array(256 * 27)
  for (let m = 1; m < 256; m++) {
    for (let b = 0; b < 8; b++) {
      if (!(m & (1 << b))) continue
      const ax = 1 - (b & 1)
      const ay = 1 - ((b >> 1) & 1)
      const az = 1 - ((b >> 2) & 1)
      const a = ax + 2 * ay + 4 * az
      for (let a2 = 0; a2 < 8; a2++) {
        const k = offsetIndex((a2 & 1) - ax, ((a2 >> 1) & 1) - ay, ((a2 >> 2) & 1) - az)
        nonzero[m * 27 + k] = 1
        const s = m * 243 + k * 9
        for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) stencil[s + 3 * p + q]! += K[(3 * a + p) * 24 + 3 * a2 + q]!
      }
    }
  }
  return { stencil, nonzero }
}

export function buildSystem(grid: GridSpec, solid: Uint8Array, K: Float64Array): FemSystem {
  const [nx, ny, nz] = grid.n
  const NX = nx + 1
  const NY = ny + 1
  const NZ = nz + 1
  const nodeOf = new Int32Array(NX * NY * NZ).fill(-1)
  let nElements = 0
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!solid[i + nx * (j + ny * k)]) continue
    nElements++
    const g = i + NX * (j + NY * k)
    nodeOf[g] = nodeOf[g + 1] = nodeOf[g + NX] = nodeOf[g + NX + 1] = 0
    const g2 = g + NX * NY
    nodeOf[g2] = nodeOf[g2 + 1] = nodeOf[g2 + NX] = nodeOf[g2 + NX + 1] = 0
  }
  let nNodes = 0
  for (let g = 0; g < nodeOf.length; g++) if (nodeOf[g] === 0) nodeOf[g] = nNodes++
  const nodeGrid = new Int32Array(nNodes)
  const mask = new Uint8Array(nNodes)
  const solidAt = (i: number, j: number, k: number) => i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz && solid[i + nx * (j + ny * k)] === 1
  for (let k = 0, n = 0; k < NZ; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const g = i + NX * (j + NY * k)
    if (nodeOf[g]! < 0) continue
    nodeGrid[n] = g
    let m = 0
    for (let b = 0; b < 8; b++) if (solidAt(i - 1 + (b & 1), j - 1 + ((b >> 1) & 1), k - 1 + ((b >> 2) & 1))) m |= 1 << b
    mask[n++] = m
  }
  const { stencil, nonzero } = buildStencils(K)
  const nbr = new Int32Array(nNodes * 27).fill(-1)
  for (let n = 0; n < nNodes; n++) {
    const g = nodeGrid[n]!
    const m = mask[n]!
    for (let oz = -1; oz <= 1; oz++) for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const k = offsetIndex(ox, oy, oz)
      if (!nonzero[m * 27 + k]) continue
      nbr[n * 27 + k] = nodeOf[g + ox + NX * (oy + NY * oz)]!
    }
  }
  return { grid, solid, nElements, nNodes, nodeGrid, nodeOf, mask, nbr, stencil }
}

/**
 * y = K·x. K is symmetric, so each node only reads its centre block and the blocks of its 13 "forward"
 * neighbours (offset index > 13) and adds the transposed contribution to them.
 */
export function matvec(sys: FemSystem, x: Float64Array, y: Float64Array): void {
  const { nNodes, mask, nbr, stencil: S } = sys
  y.fill(0)
  for (let n = 0; n < nNodes; n++) {
    const sb = mask[n]! * 243
    const nb = n * 27
    const xn0 = x[3 * n]!
    const xn1 = x[3 * n + 1]!
    const xn2 = x[3 * n + 2]!
    let s = sb + CENTER * 9
    let y0 = S[s]! * xn0 + S[s + 1]! * xn1 + S[s + 2]! * xn2
    let y1 = S[s + 3]! * xn0 + S[s + 4]! * xn1 + S[s + 5]! * xn2
    let y2 = S[s + 6]! * xn0 + S[s + 7]! * xn1 + S[s + 8]! * xn2
    for (let k = CENTER + 1; k < 27; k++) {
      const m = nbr[nb + k]!
      if (m < 0) continue
      s = sb + k * 9
      const j = 3 * m
      const x0 = x[j]!
      const x1 = x[j + 1]!
      const x2 = x[j + 2]!
      const a = S[s]!, b = S[s + 1]!, c = S[s + 2]!
      const d = S[s + 3]!, e = S[s + 4]!, f = S[s + 5]!
      const g = S[s + 6]!, h = S[s + 7]!, i = S[s + 8]!
      y0 += a * x0 + b * x1 + c * x2
      y1 += d * x0 + e * x1 + f * x2
      y2 += g * x0 + h * x1 + i * x2
      y[j]! += a * xn0 + d * xn1 + g * xn2
      y[j + 1]! += b * xn0 + e * xn1 + h * xn2
      y[j + 2]! += c * xn0 + f * xn1 + i * xn2
    }
    y[3 * n]! += y0
    y[3 * n + 1]! += y1
    y[3 * n + 2]! += y2
  }
}

/** Inverse of the 3×3 diagonal block of every node (block Jacobi preconditioner), 9 values per node. */
export function blockJacobi(sys: FemSystem): Float64Array {
  const out = new Float64Array(sys.nNodes * 9)
  const S = sys.stencil
  for (let n = 0; n < sys.nNodes; n++) {
    const s = sys.mask[n]! * 243 + 13 * 9
    const a = S[s]!, b = S[s + 1]!, c = S[s + 2]!
    const d = S[s + 3]!, e = S[s + 4]!, f = S[s + 5]!
    const g = S[s + 6]!, h = S[s + 7]!, i = S[s + 8]!
    const A = e * i - f * h
    const B = -(d * i - f * g)
    const C = d * h - e * g
    const det = a * A + b * B + c * C
    const o = 9 * n
    if (!(Math.abs(det) > 0)) {
      out[o] = out[o + 4] = out[o + 8] = 1 / Math.max(Math.abs(a) + Math.abs(e) + Math.abs(i), 1e-30)
      continue
    }
    const r = 1 / det
    out[o] = A * r
    out[o + 1] = -(b * i - c * h) * r
    out[o + 2] = (b * f - c * e) * r
    out[o + 3] = B * r
    out[o + 4] = (a * i - c * g) * r
    out[o + 5] = -(a * f - c * d) * r
    out[o + 6] = C * r
    out[o + 7] = -(a * h - b * g) * r
    out[o + 8] = (a * e - b * d) * r
  }
  return out
}

/** Grid coordinates (i, j, k) of an active node. */
export function nodeIJK(sys: FemSystem, n: number): [number, number, number] {
  const NX = sys.grid.n[0] + 1
  const NY = sys.grid.n[1] + 1
  const g = sys.nodeGrid[n]!
  const i = g % NX
  const r = (g - i) / NX
  const j = r % NY
  return [i, j, (r - j) / NY]
}

/** Position (mm) of an active node. */
export function nodePosition(sys: FemSystem, n: number): [number, number, number] {
  const [i, j, k] = nodeIJK(sys, n)
  const { origin: o, h } = sys.grid
  return [o[0] + i * h[0], o[1] + j * h[1], o[2] + k * h[2]]
}

/** Face-connected (6-connectivity) components of the solid cells: label per cell (−1 = empty) and count. */
export function cellComponents(grid: GridSpec, solid: Uint8Array): { label: Int32Array; count: number; sizes: number[] } {
  const [nx, ny, nz] = grid.n
  const label = new Int32Array(solid.length).fill(-1)
  const sizes: number[] = []
  const stack = new Int32Array(solid.length)
  let count = 0
  for (let c0 = 0; c0 < solid.length; c0++) {
    if (!solid[c0] || label[c0]! >= 0) continue
    let top = 0
    stack[top++] = c0
    label[c0] = count
    let size = 0
    while (top > 0) {
      const c = stack[--top]!
      size++
      const i = c % nx
      const r = (c - i) / nx
      const j = r % ny
      const k = (r - j) / ny
      const push = (d: number) => {
        if (solid[d] && label[d]! < 0) {
          label[d] = count
          stack[top++] = d
        }
      }
      if (i > 0) push(c - 1)
      if (i < nx - 1) push(c + 1)
      if (j > 0) push(c - nx)
      if (j < ny - 1) push(c + nx)
      if (k > 0) push(c - nx * ny)
      if (k < nz - 1) push(c + nx * ny)
    }
    sizes.push(size)
    count++
  }
  return { label, count, sizes }
}
