/**
 * Linear static study of one part on a voxel mesh: plan the mesh, voxelize, apply the boundary conditions,
 * solve with the projected conjugate gradient and post-process. Pure TypeScript (runs in the FEM Web Worker
 * and in the tests).
 */
import { applyBoundaryConditions, freeRigidMotion, type AppliedBcs } from './bc'
import { hexIncompatible, type ElementMatrices } from './element'
import { pcg } from './pcg'
import { reactionSum, recoverStresses, sampleNodal, type StressFields } from './post'
import { buildSystem, cellComponents, nodePosition, type FemSystem } from './system'
import type { FemProgress, FemResult, FemSolveInput, MeshPlan, MeshPreset, SurfaceMesh, Vec3 } from './types'
import { countSolid, estimateWall, meshStats, planGrid, voxelize, type MeshStats } from './voxel'

export const MESH_PRESETS: ReadonlyArray<{ id: MeshPreset; label: string; elements: number }> = [
  { id: 'coarse', label: 'Gruesa', elements: 20000 },
  { id: 'medium', label: 'Media', elements: 60000 },
  { id: 'fine', label: 'Fina', elements: 150000 },
]

/** Hard cap of the thin-wall refinement (memory and solve time in the app). */
export const MAX_ELEMENTS = 300000

export function presetElements(p: MeshPreset): number {
  return MESH_PRESETS.find((x) => x.id === p)?.elements ?? 20000
}

const dec = (x: number, d = 1) => x.toFixed(d).replace('.', ',')
const int = (x: number) => Math.round(x).toLocaleString('es-ES').replace(/,/g, '.')

/** Geometry analysis shared by the mesh plans of one part (bounds, volume, planar faces, thinnest wall). */
export interface PreparedMesh {
  mesh: SurfaceMesh
  stats: MeshStats
  wall: number | null
}

export function prepareMesh(mesh: SurfaceMesh): PreparedMesh {
  const stats = meshStats(mesh)
  return { mesh, stats, wall: estimateWall(mesh, stats) }
}

export function planMesh(prep: PreparedMesh, opts: { targetElements?: number; h?: number | Vec3 }): MeshPlan & { solid: Uint8Array } {
  const target = opts.targetElements ?? 20000
  const plan = planGrid(prep.stats, prep.wall, { targetElements: target, maxElements: Math.min(MAX_ELEMENTS, target * 2.5), h: opts.h })
  const solid = voxelize(prep.mesh, plan.grid)
  const elements = countSolid(solid)
  const h = plan.grid.h
  return {
    grid: plan.grid,
    solid,
    elements,
    wall: plan.wall,
    wallElements: plan.wallElements,
    size: Math.cbrt(h[0] * h[1] * h[2]),
    warnings: plan.warnings,
  }
}

export interface FemFields {
  sys: FemSystem
  element: ElementMatrices
  u: Float64Array
  stress: StressFields
  bcs: AppliedBcs
}

export interface SolveHooks {
  onProgress?: (p: FemProgress) => void
  shouldCancel?: () => boolean
  /** Reuses the geometry analysis of the part. */
  prepared?: PreparedMesh
}

/** Error shown to the user as is (set-up problems, mechanisms). */
export class FemSetupError extends Error {}

export function solveStudy(input: FemSolveInput, hooks: SolveHooks = {}): { result: FemResult; fields: FemFields } {
  const t0 = performance.now()
  const progress = hooks.onProgress ?? (() => {})
  progress({ phase: 'mesh' })
  const mat = input.material
  if (!(mat.E > 0) || !(mat.nu > -1 && mat.nu < 0.5)) throw new FemSetupError('Material no válido: revisa el módulo de Young y el coeficiente de Poisson (entre 0 y 0,5).')
  if (input.fixtures.length === 0) throw new FemSetupError('Añade al menos una fijación: sin sujeción la pieza se movería como un sólido rígido.')
  const prep = hooks.prepared ?? prepareMesh(input.mesh)
  if (!(prep.stats.volume > 0)) throw new FemSetupError('La pieza no tiene volumen: no hay sólido que calcular.')
  const plan = planMesh(prep, { targetElements: input.targetElements, h: input.h })
  let solid = plan.solid
  if (plan.elements === 0) throw new FemSetupError('La malla de vóxeles ha quedado vacía: la pieza no es un sólido cerrado o es demasiado fina.')
  const warnings = [...plan.warnings]
  const element = hexIncompatible(plan.grid.h, mat.E, mat.nu)
  let sys = buildSystem(plan.grid, solid, element.K)
  progress({ phase: 'setup', elements: sys.nElements })
  const t1 = performance.now()

  let bcs = applyBoundaryConditions(sys, input.mesh, input)
  // Pieces of the voxel mesh that no fixture holds (thin features below the cell size, loose islands) are
  // left out: they would make the stiffness singular.
  const comps = cellComponents(plan.grid, solid)
  const held = new Uint8Array(comps.count)
  const isConstrained = (b: AppliedBcs) => {
    const out = Uint8Array.from(b.constraints.fixed)
    for (let i = 0; i < b.constraints.projNodes.length; i++) out[b.constraints.projNodes[i]!] = 1
    return out
  }
  const con = isConstrained(bcs)
  for (let n = 0; n < sys.nNodes; n++) if (con[n]) forNodeCells(sys, n, (c) => (held[comps.label[c]!] = 1))
  if (!held.some((x) => x === 1)) {
    throw new FemSetupError('Las fijaciones no alcanzan ningún nodo de la malla: revisa las caras elegidas.')
  }
  if (held.some((x) => x === 0)) {
    let dropped = 0
    solid = Uint8Array.from(solid)
    for (let c = 0; c < solid.length; c++) {
      if (solid[c] && !held[comps.label[c]!]) {
        solid[c] = 0
        dropped++
      }
    }
    const appliedBefore = bcs.applied
    sys = buildSystem(plan.grid, solid, element.K)
    bcs = applyBoundaryConditions(sys, input.mesh, input)
    const share = dropped / (dropped + sys.nElements)
    warnings.push(
      `${share < 0.001 ? 'Unos pocos elementos sueltos' : `Un ${dec(share * 100)} % del volumen`} no ${share < 0.001 ? 'están unidos' : 'está unido'} a ninguna fijación y se ${share < 0.001 ? 'han dejado' : 'ha dejado'} fuera del cálculo.`,
    )
    const lostLoad = Math.hypot(...(appliedBefore.map((v, a) => v - bcs.applied[a]!) as Vec3))
    if (lostLoad > 1e-6 * Math.max(1, Math.hypot(...appliedBefore))) warnings.push(`Una parte de las cargas (${dec(lostLoad)} N) cae sobre esos trozos y no se aplica.`)
  }
  warnings.push(...bcs.warnings)

  // Rigid-body motions left free by the constraints of each held piece.
  {
    const groups = new Map<number, number[]>()
    for (let n = 0; n < sys.nNodes; n++) {
      let c = -1
      forNodeCells(sys, n, (cell) => {
        if (c < 0) c = comps.label[cell]!
      })
      if (c < 0) continue
      const list = groups.get(c)
      if (list) list.push(n)
      else groups.set(c, [n])
    }
    for (const nodes of groups.values()) {
      const free = freeRigidMotion(sys, bcs.constraints, nodes)
      if (free) {
        throw new FemSetupError(
          `La pieza no está bien sujeta: puede ${free}. Añade fijaciones (una cara deslizante solo impide el movimiento perpendicular a ella).`,
        )
      }
    }
  }
  const totalLoad = Math.hypot(...bcs.applied)
  if (!(totalLoad > 0)) warnings.push('No hay cargas aplicadas: los desplazamientos y las tensiones son nulos.')

  const t2 = performance.now()
  progress({ phase: 'solve', iteration: 0, residual: 1, elements: sys.nElements })
  const tol = input.tolerance ?? 1e-6
  const maxIt = input.maxIterations ?? Math.max(4000, Math.round(40 * Math.cbrt(sys.nNodes) * 10))
  const sol = pcg(sys, bcs.force, bcs.constraints, {
    tolerance: tol,
    maxIterations: maxIt,
    onProgress: (iteration, residual) => progress({ phase: 'solve', iteration, residual, elements: sys.nElements }),
    shouldCancel: hooks.shouldCancel,
  })
  if (sol.breakdown) {
    throw new FemSetupError('La rigidez es singular (mecanismo): alguna zona de la pieza puede moverse sin deformarse. Revisa las fijaciones.')
  }
  if (!sol.converged) warnings.push(`El cálculo no ha convergido del todo (residuo ${sol.residual.toExponential(1).replace('.', ',')}): resultados aproximados.`)
  const t3 = performance.now()
  progress({ phase: 'post', elements: sys.nElements })

  const u = sol.x
  const stress = recoverStresses(sys, element, u)
  const reaction = reactionSum(sys, u, bcs.force, bcs.constraints)
  let vmMax = -Infinity
  let vmMin = Infinity
  let vmAt = 0
  let dMax = -1
  let dAt = 0
  for (let n = 0; n < sys.nNodes; n++) {
    const v = stress.vmNode[n]!
    if (v > vmMax) {
      vmMax = v
      vmAt = n
    }
    if (v < vmMin) vmMin = v
    const d = Math.hypot(u[3 * n]!, u[3 * n + 1]!, u[3 * n + 2]!)
    if (d > dMax) {
      dMax = d
      dAt = n
    }
  }
  const disp = (n: number): Vec3 => [u[3 * n]!, u[3 * n + 1]!, u[3 * n + 2]!]
  const applied = bcs.applied
  const eqErr = totalLoad > 0 ? Math.hypot(applied[0] + reaction[0], applied[1] + reaction[1], applied[2] + reaction[2]) / totalLoad : 0
  if (totalLoad > 0 && eqErr > 0.01) warnings.push(`Las reacciones no equilibran del todo las cargas (diferencia del ${dec(eqErr * 100)} %).`)
  if (sys.nElements < 3000) warnings.push(`Malla gruesa (${int(sys.nElements)} elementos): las tensiones son solo orientativas.`)
  const size = Math.hypot(prep.stats.max[0] - prep.stats.min[0], prep.stats.max[1] - prep.stats.min[1], prep.stats.max[2] - prep.stats.min[2])
  if (dMax > 0.02 * size) {
    warnings.push(`Desplazamiento grande (${dec((dMax / size) * 100)} % del tamaño de la pieza): fuera del rango de validez del cálculo lineal.`)
  }
  let samples: FemResult['samples'] = null
  if (input.samplePoints && input.samplePoints.length >= 3) {
    samples = {
      disp: sampleNodal(sys, u, 3, input.samplePoints),
      vonMises: sampleNodal(sys, stress.vmNode, 1, input.samplePoints),
    }
  }
  const t4 = performance.now()
  const result: FemResult = {
    grid: plan.grid,
    elements: sys.nElements,
    nodes: sys.nNodes,
    dofs: 3 * sys.nNodes,
    wall: plan.wall,
    wallElements: plan.wallElements,
    converged: sol.converged,
    iterations: sol.iterations,
    residual: sol.residual,
    maxVonMises: { value: vmMax, at: nodePosition(sys, vmAt), disp: disp(vmAt) },
    minVonMises: vmMin,
    maxDisplacement: { value: dMax, at: nodePosition(sys, dAt), disp: disp(dAt) },
    minSafetyFactor: vmMax > 0 ? mat.yield / vmMax : Infinity,
    applied,
    reaction,
    equilibriumError: eqErr,
    samples,
    warnings,
    emptyFixtures: bcs.emptyFixtures,
    emptyLoads: bcs.emptyLoads,
    timings: { meshMs: t1 - t0, setupMs: t2 - t1, solveMs: t3 - t2, postMs: t4 - t3, totalMs: t4 - t0 },
  }
  return { result, fields: { sys, element, u, stress, bcs } }
}

/** Calls fn with every solid cell around an active node. */
function forNodeCells(sys: FemSystem, n: number, fn: (cell: number) => void): void {
  const [nx, ny] = sys.grid.n
  const NX = nx + 1
  const NY = ny + 1
  const g = sys.nodeGrid[n]!
  const i = g % NX
  const r = (g - i) / NX
  const j = r % NY
  const k = (r - j) / NY
  const m = sys.mask[n]!
  for (let b = 0; b < 8; b++) {
    if (m & (1 << b)) fn(i - 1 + (b & 1) + nx * (j - 1 + ((b >> 1) & 1) + ny * (k - 1 + ((b >> 2) & 1))))
  }
}

/** Displacement and von Mises stress at a point (trilinear over the voxel nodes). */
export function probe(fields: FemFields, p: Vec3): { disp: Vec3; vonMises: number } {
  const pts = Float32Array.from(p)
  const d = sampleNodal(fields.sys, fields.u, 3, pts)
  const s = sampleNodal(fields.sys, fields.stress.vmNode, 1, pts)
  return { disp: [d[0]!, d[1]!, d[2]!], vonMises: s[0]! }
}
