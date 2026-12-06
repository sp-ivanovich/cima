/**
 * Voxel mesh of a closed triangle surface.
 *
 * - voxelize(): a cell is solid when its centre is inside the surface. Rays along +Z through the cell centres
 *   of every (i, j) column cross the triangles binned to that column; crossings closer than a tiny tolerance
 *   merge (rays through shared edges/vertices), and the solid spans between pairs of crossings (parity). The
 *   rays are offset by a tiny jitter so they rarely hit edges exactly; a column with an odd number of
 *   crossings is cast again with other jitters.
 * - estimateWall(): thinnest wall of the part, from a fine voxelization: for every solid cell the shortest
 *   run of solid cells through it along X, Y or Z; a low percentile of those runs.
 * - planGrid(): element size for a target element count, refined so that the thinnest wall gets at least two
 *   elements when the budget allows. The spacing of each axis is tuned (within ±20 %) so that the bounding
 *   box and the main axis-aligned planar faces fall on cell boundaries: prismatic walls are then represented
 *   with their exact thickness instead of a staircase that is one cell too thick or too thin.
 */
import { meshArea, meshBounds, meshVolume, triangleNormal } from './geometry'
import type { GridSpec, SurfaceMesh, Vec3 } from './types'

/** Ray offsets (fractions of the cell size): the first one is used, the others for columns that fail. */
const JITTERS: Array<[number, number]> = [
  [1.234e-4, 2.171e-4],
  [3.13e-3, -2.29e-3],
  [-4.71e-3, 3.87e-3],
  [6.07e-3, 5.51e-3],
]

export function cellCount(grid: GridSpec): number {
  return grid.n[0] * grid.n[1] * grid.n[2]
}

/** Solid flag of every cell (index i + nx·(j + ny·k)). */
export function voxelize(mesh: SurfaceMesh, grid: GridSpec): Uint8Array {
  const [nx, ny, nz] = grid.n
  const [hx, hy, hz] = grid.h
  const [ox, oy, oz] = grid.origin
  const V = mesh.vertices
  const T = mesh.triangles
  const nt = Math.floor(T.length / 3)
  const solid = new Uint8Array(nx * ny * nz)
  const ncol = nx * ny
  // Columns whose centre falls in the xy box of each triangle (expanded to cover every jitter).
  const pad = 0.01
  const range = (t: number, out: Int32Array): boolean => {
    const a = 3 * T[3 * t]!
    const b = 3 * T[3 * t + 1]!
    const c = 3 * T[3 * t + 2]!
    const ax = V[a]!, ay = V[a + 1]!
    const bx = V[b]!, by = V[b + 1]!
    const cx = V[c]!, cy = V[c + 1]!
    // Triangles parallel to the rays never cross them.
    const area2 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    if (Math.abs(area2) < 1e-14 * (hx * hy)) return false
    const x0 = Math.min(ax, bx, cx), x1 = Math.max(ax, bx, cx)
    const y0 = Math.min(ay, by, cy), y1 = Math.max(ay, by, cy)
    out[0] = Math.max(0, Math.ceil((x0 - ox) / hx - 0.5 - pad))
    out[1] = Math.min(nx - 1, Math.floor((x1 - ox) / hx - 0.5 + pad))
    out[2] = Math.max(0, Math.ceil((y0 - oy) / hy - 0.5 - pad))
    out[3] = Math.min(ny - 1, Math.floor((y1 - oy) / hy - 0.5 + pad))
    return out[0]! <= out[1]! && out[2]! <= out[3]!
  }
  const r = new Int32Array(4)
  const start = new Int32Array(ncol + 1)
  for (let t = 0; t < nt; t++) {
    if (!range(t, r)) continue
    for (let j = r[2]!; j <= r[3]!; j++) for (let i = r[0]!; i <= r[1]!; i++) start[i + nx * j + 1]!++
  }
  for (let c = 0; c < ncol; c++) start[c + 1]! += start[c]!
  const items = new Int32Array(start[ncol]!)
  const fill = start.slice(0, ncol)
  for (let t = 0; t < nt; t++) {
    if (!range(t, r)) continue
    for (let j = r[2]!; j <= r[3]!; j++) for (let i = r[0]!; i <= r[1]!; i++) items[fill[i + nx * j]!++] = t
  }

  const tol = 1e-7 * hz * Math.max(1, nz)
  const zs: number[] = []
  const cross = (px: number, py: number, c0: number, c1: number): void => {
    zs.length = 0
    for (let q = c0; q < c1; q++) {
      const t = items[q]!
      const a = 3 * T[3 * t]!
      const b = 3 * T[3 * t + 1]!
      const c = 3 * T[3 * t + 2]!
      const ax = V[a]!, ay = V[a + 1]!
      const bx = V[b]!, by = V[b + 1]!
      const cx = V[c]!, cy = V[c + 1]!
      const d1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax)
      const d2 = (cx - bx) * (py - by) - (cy - by) * (px - bx)
      const d3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx)
      if ((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0)) continue
      const s = d1 + d2 + d3
      if (s === 0) continue
      zs.push((d2 * V[a + 2]! + d3 * V[b + 2]! + d1 * V[c + 2]!) / s)
    }
    zs.sort((p, q) => p - q)
    // Merge crossings of the same point seen by several triangles.
    let w = 0
    for (let q = 0; q < zs.length; q++) if (w === 0 || zs[q]! - zs[w - 1]! > tol) zs[w++] = zs[q]!
    zs.length = w
  }

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const col = i + nx * j
      const c0 = start[col]!
      const c1 = start[col + 1]!
      if (c0 === c1) continue
      for (const [jx, jy] of JITTERS) {
        cross(ox + (i + 0.5 + jx) * hx, oy + (j + 0.5 + jy) * hy, c0, c1)
        if (zs.length % 2 === 0) break
      }
      // Still odd (open or self-touching surface): ignore the last crossing.
      if (zs.length % 2 === 1) zs.length--
      for (let q = 0; q + 1 < zs.length; q += 2) {
        const k0 = Math.max(0, Math.floor((zs[q]! - oz) / hz - 0.5) + 1)
        const k1 = Math.min(nz - 1, Math.ceil((zs[q + 1]! - oz) / hz - 0.5) - 1)
        for (let k = k0; k <= k1; k++) solid[col + ncol * k] = 1
      }
    }
  }
  return solid
}

/** Number of solid cells. */
export function countSolid(solid: Uint8Array): number {
  let n = 0
  for (let i = 0; i < solid.length; i++) n += solid[i]!
  return n
}

/** Geometric summary used to plan the voxel mesh. */
export interface MeshStats {
  min: Vec3
  max: Vec3
  /** Enclosed volume (mm³) and surface area (mm²). */
  volume: number
  area: number
  /** Axis-aligned planar areas per axis: coordinate → area. */
  planes: [Array<{ c: number; a: number }>, Array<{ c: number; a: number }>, Array<{ c: number; a: number }>]
}

export function meshStats(mesh: SurfaceMesh): MeshStats {
  const { min, max } = meshBounds(mesh)
  const size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1e-9)
  const q = 1e-5 * size
  const maps = [new Map<number, { c: number; a: number }>(), new Map<number, { c: number; a: number }>(), new Map<number, { c: number; a: number }>()]
  const n: number[] = [0, 0, 0]
  const V = mesh.vertices
  const T = mesh.triangles
  const nt = Math.floor(T.length / 3)
  for (let t = 0; t < nt; t++) {
    const a = triangleNormal(mesh, t, n)
    if (a === 0) continue
    for (let ax = 0; ax < 3; ax++) {
      if (Math.abs(n[ax]!) < 0.99999) continue
      const c = (V[3 * T[3 * t]! + ax]! + V[3 * T[3 * t + 1]! + ax]! + V[3 * T[3 * t + 2]! + ax]!) / 3
      const key = Math.round(c / q)
      const e = maps[ax]!.get(key)
      if (e) e.a += a
      else maps[ax]!.set(key, { c, a })
    }
  }
  return {
    min,
    max,
    volume: Math.abs(meshVolume(mesh)),
    area: meshArea(mesh),
    planes: [[...maps[0]!.values()], [...maps[1]!.values()], [...maps[2]!.values()]],
  }
}

/**
 * Thinnest wall (mm): a fine voxelization, then for each solid cell the shortest run of solid cells through
 * it along the three axes; the 3rd percentile of those runs (a few cells clipped by fillets do not count).
 */
export function estimateWall(mesh: SurfaceMesh, stats: MeshStats): number | null {
  const ext: Vec3 = [stats.max[0] - stats.min[0], stats.max[1] - stats.min[1], stats.max[2] - stats.min[2]]
  const L = Math.max(...ext)
  if (!(L > 0) || !(stats.volume > 0)) return null
  // Mean thickness of a thin-walled part (2V/A) bounds the resolution needed.
  const mean = (2 * stats.volume) / Math.max(stats.area, 1e-12)
  let hf = Math.min(L / 110, mean / 4)
  const maxCells = 2_500_000
  const cellsFor = (h: number) => ext.reduce((p, e) => p * Math.max(1, Math.ceil(e / h)), 1)
  while (cellsFor(hf) > maxCells) hf *= 1.15
  for (let attempt = 0; attempt < 2; attempt++) {
    const n: [number, number, number] = [Math.max(1, Math.ceil(ext[0] / hf)), Math.max(1, Math.ceil(ext[1] / hf)), Math.max(1, Math.ceil(ext[2] / hf))]
    const grid: GridSpec = { origin: [...stats.min], h: [hf, hf, hf], n }
    const solid = voxelize(mesh, grid)
    const count = countSolid(solid)
    if (count * hf ** 3 < 0.6 * stats.volume) {
      // Walls thinner than the cells were missed: finer, if affordable.
      if (cellsFor(hf / 2) <= maxCells * 1.5) {
        hf /= 2
        continue
      }
      return mean
    }
    const [nx, ny, nz] = n
    const runMin = new Uint16Array(solid.length).fill(65535)
    const runs = (stride: number, count: number, lines: Array<number>) => {
      for (const s of lines) {
        let k = 0
        while (k < count) {
          if (!solid[s + k * stride]) {
            k++
            continue
          }
          let e = k
          while (e < count && solid[s + e * stride]) e++
          const len = e - k
          for (let q = k; q < e; q++) {
            const idx = s + q * stride
            if (len < runMin[idx]!) runMin[idx] = len
          }
          k = e
        }
      }
    }
    const linesX: number[] = []
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) linesX.push(nx * (j + ny * k))
    runs(1, nx, linesX)
    const linesY: number[] = []
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) linesY.push(i + nx * ny * k)
    runs(nx, ny, linesY)
    const linesZ: number[] = []
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) linesZ.push(i + nx * j)
    runs(nx * ny, nz, linesZ)
    const hist = new Float64Array(Math.max(nx, ny, nz) + 2)
    for (let c = 0; c < solid.length; c++) if (solid[c]) hist[Math.min(runMin[c]!, hist.length - 1)]!++
    let acc = 0
    const target = 0.03 * count
    for (let r = 1; r < hist.length; r++) {
      acc += hist[r]!
      if (acc >= target) return snapToPlanes(r * hf, hf, stats)
    }
    return mean
  }
  return mean
}

/**
 * The estimate is quantised to the fine cells: when two parallel axis-aligned planar faces are that far apart
 * (within 1,5 cells), their exact distance is the wall.
 */
function snapToPlanes(est: number, hf: number, stats: MeshStats): number {
  let best = est
  let bestErr = 1.5 * hf
  for (const planes of stats.planes) {
    for (let i = 0; i < planes.length; i++) {
      for (let j = i + 1; j < planes.length; j++) {
        const d = Math.abs(planes[i]!.c - planes[j]!.c)
        const err = Math.abs(d - est)
        if (d > 0 && err < bestErr) {
          bestErr = err
          best = d
        }
      }
    }
  }
  return best
}

/**
 * Cells along one axis: the spacing stays within [0.8, 1.15] × the target size and puts the axis-aligned
 * planar faces (weighted by area) as close to cell boundaries as possible. The bounding box faces always
 * fall on boundaries (origin at the box minimum, spacing = extent / cells).
 */
export function chooseCells(extent: number, min: number, planes: ReadonlyArray<{ c: number; a: number }>, target: number): number {
  if (!(extent > 0)) return 1
  const lo = Math.max(2, Math.ceil(extent / (1.15 * target)))
  const hi = Math.max(lo, Math.floor(extent / (0.8 * target)))
  const total = planes.reduce((s, p) => s + p.a, 0) || 1
  let best = lo
  let bestCost = Infinity
  for (let n = lo; n <= Math.min(hi, lo + 4000); n++) {
    const h = extent / n
    let mis = 0
    for (const p of planes) {
      const u = (p.c - min) / h
      const f = Math.abs(u - Math.round(u))
      mis += p.a * 4 * f * f
    }
    const cost = mis / total + 0.25 * (h / target - 1) ** 2
    if (cost < bestCost - 1e-12) {
      bestCost = cost
      best = n
    }
  }
  return best
}

export interface GridPlan {
  grid: GridSpec
  /** Target cubic size before the per-axis tuning. */
  target: number
  wall: number | null
  wallElements: number | null
  warnings: string[]
}

const dec = (x: number, d = 1) => x.toFixed(d).replace('.', ',')

/**
 * Element size for a target number of elements (`maxElements` = how far the thin-wall rule may raise it).
 * `h` forces a size (tests): the grid then starts at the box minimum with that exact spacing.
 */
export function planGrid(
  stats: MeshStats,
  wall: number | null,
  opts: { targetElements?: number; maxElements?: number; h?: number | Vec3 },
): GridPlan {
  const ext: Vec3 = [stats.max[0] - stats.min[0], stats.max[1] - stats.min[1], stats.max[2] - stats.min[2]]
  const warnings: string[] = []
  if (opts.h !== undefined) {
    const h: Vec3 = typeof opts.h === 'number' ? [opts.h, opts.h, opts.h] : opts.h
    const n: [number, number, number] = [0, 1, 2].map((a) => Math.max(1, Math.ceil(ext[a]! / h[a]! - 1e-6))) as [number, number, number]
    const mean = Math.cbrt(h[0] * h[1] * h[2])
    return { grid: { origin: [...stats.min], h, n }, target: mean, wall, wallElements: wall ? wall / Math.max(...h) : null, warnings }
  }
  const N = Math.max(100, opts.targetElements ?? 20000)
  const maxN = Math.max(N, opts.maxElements ?? N * 2.5)
  const V = Math.max(stats.volume, 1e-9)
  let target = Math.cbrt(V / N)
  if (wall && wall > 0 && wall / target < 2) {
    const hWall = wall / 2
    if (V / hWall ** 3 <= maxN) target = hWall
    else target = Math.cbrt(V / maxN)
  }
  const n: [number, number, number] = [0, 1, 2].map((a) => chooseCells(ext[a]!, stats.min[a]!, stats.planes[a as 0 | 1 | 2], target)) as [
    number,
    number,
    number,
  ]
  const h: Vec3 = [ext[0] / n[0], ext[1] / n[1], ext[2] / n[2]]
  const wallElements = wall ? wall / Math.max(...h) : null
  if (wall && wallElements !== null && wallElements < 1.8) {
    warnings.push(
      `La pared más fina (≈${dec(wall)} mm) queda con ${wallElements < 1.2 ? 'un solo elemento' : 'menos de dos elementos'} en el espesor: ` +
        'la flexión de esa zona es menos precisa. Usa una malla más fina si es crítica.',
    )
  }
  return { grid: { origin: [...stats.min], h, n }, target, wall, wallElements, warnings }
}
