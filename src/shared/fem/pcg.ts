/**
 * Conjugate gradient on the constrained subspace (projected PCG) with the block-Jacobi preconditioner,
 * matrix-free (system.matvec), in Float64. Constraints are applied by projecting the residual, the
 * preconditioned residual and K·p.
 */
import { project, type Constraints } from './bc'
import { blockJacobi, matvec, type FemSystem } from './system'

export interface PcgOptions {
  tolerance: number
  maxIterations: number
  /** Called every few iterations (and at the end) with the relative residual. */
  onProgress?: (iteration: number, residual: number) => void
  /** Checked every few iterations; returning true stops the solve with an error. */
  shouldCancel?: () => boolean
}

export interface PcgResult {
  x: Float64Array
  iterations: number
  residual: number
  converged: boolean
  /** p·Kp ≤ 0: the constrained stiffness is singular (a mechanism). */
  breakdown: boolean
}

export class CancelledError extends Error {
  constructor() {
    super('Cálculo cancelado')
  }
}

const dot = (a: Float64Array, b: Float64Array) => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!
  return s
}

export function pcg(sys: FemSystem, f: Float64Array, c: Constraints, opts: PcgOptions): PcgResult {
  const N = 3 * sys.nNodes
  const x = new Float64Array(N)
  const r = Float64Array.from(f)
  project(c, r)
  const fnorm = Math.sqrt(dot(r, r))
  if (!(fnorm > 0)) {
    opts.onProgress?.(0, 0)
    return { x, iterations: 0, residual: 0, converged: true, breakdown: false }
  }
  const Minv = blockJacobi(sys)
  const z = new Float64Array(N)
  /** z = P·M⁻¹·r; returns r·z. */
  const precond = (): number => {
    for (let n = 0; n < sys.nNodes; n++) {
      const o = 9 * n
      const r0 = r[3 * n]!, r1 = r[3 * n + 1]!, r2 = r[3 * n + 2]!
      z[3 * n] = Minv[o]! * r0 + Minv[o + 1]! * r1 + Minv[o + 2]! * r2
      z[3 * n + 1] = Minv[o + 3]! * r0 + Minv[o + 4]! * r1 + Minv[o + 5]! * r2
      z[3 * n + 2] = Minv[o + 6]! * r0 + Minv[o + 7]! * r1 + Minv[o + 8]! * r2
    }
    project(c, z)
    return dot(r, z)
  }
  let rz = precond()
  const p = Float64Array.from(z)
  const q = new Float64Array(N)
  let res = 1
  /** Smallest residual so far (the residual of CG is not monotonic): what progress reports. */
  let best = 1
  let last = Date.now()
  for (let it = 1; it <= opts.maxIterations; it++) {
    matvec(sys, p, q)
    project(c, q)
    const pq = dot(p, q)
    if (!(pq > 1e-300 * rz) || !Number.isFinite(pq)) {
      return { x, iterations: it, residual: res, converged: false, breakdown: true }
    }
    const alpha = rz / pq
    let rr = 0
    for (let i = 0; i < N; i++) {
      x[i]! += alpha * p[i]!
      const ri = r[i]! - alpha * q[i]!
      r[i] = ri
      rr += ri * ri
    }
    res = Math.sqrt(rr) / fnorm
    if (res < best) best = res
    if (res <= opts.tolerance) {
      opts.onProgress?.(it, res)
      return { x, iterations: it, residual: res, converged: true, breakdown: false }
    }
    if (it % 16 === 0) {
      if (opts.shouldCancel?.()) throw new CancelledError()
      const now = Date.now()
      if (now - last > 120) {
        last = now
        opts.onProgress?.(it, best)
      }
    }
    const rzNew = precond()
    const beta = rzNew / rz
    rz = rzNew
    for (let i = 0; i < N; i++) p[i] = z[i]! + beta * p[i]!
  }
  opts.onProgress?.(opts.maxIterations, res)
  return { x, iterations: opts.maxIterations, residual: res, converged: false, breakdown: false }
}
