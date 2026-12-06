/** Messages between the renderer and the FEM Web Worker. */
import type { FemProgress, FemResult, FemSolveInput, MeshPreset, SurfaceMesh, Vec3 } from '@shared/fem/types'

/** Element size and count of a mesh preset for the current part. */
export interface PlanSummary {
  elements: number
  /** Mean element size and the size along each axis (mm). */
  size: number
  h: Vec3
  wall: number | null
  wallElements: number | null
  warnings: string[]
}

export type FemRequest =
  /** Element size and count of every preset (`key` identifies the part geometry; the analysis is cached). */
  | { id: number; type: 'plan'; key: string; mesh: SurfaceMesh }
  | { id: number; type: 'solve'; key: string; input: FemSolveInput }

export type FemResponse =
  | { id: number; type: 'progress'; progress: FemProgress }
  | { id: number; ok: true; type: 'plan'; plans: Record<MeshPreset, PlanSummary> }
  | { id: number; ok: true; type: 'solve'; result: FemResult }
  /** `setup` = a problem of the study set-up (shown as is), otherwise an internal error. */
  | { id: number; ok: false; error: string; setup: boolean }
