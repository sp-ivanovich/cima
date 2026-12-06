/// <reference lib="webworker" />
/**
 * FEM Web Worker: plans the voxel mesh of a part and solves linear static studies, off the UI thread and
 * off the geometry worker. Progress is posted while the conjugate gradient runs; the client cancels a solve
 * by terminating the worker.
 */
import { MESH_PRESETS, FemSetupError, planMesh, prepareMesh, solveStudy, type PreparedMesh } from '@shared/fem/study'
import type { MeshPreset } from '@shared/fem/types'
import type { FemRequest, FemResponse, PlanSummary } from './protocol'

declare const self: DedicatedWorkerGlobalScope

/** Geometry analysis of the last part (bounds, planar faces, thinnest wall). */
let cache: { key: string; prepared: PreparedMesh } | null = null

function prepared(key: string, mesh: PreparedMesh['mesh']): PreparedMesh {
  if (cache?.key !== key) cache = { key, prepared: prepareMesh(mesh) }
  return cache.prepared
}

function reply(msg: FemResponse, transfer: Transferable[] = []): void {
  self.postMessage(msg, transfer)
}

self.onmessage = (ev: MessageEvent<FemRequest>) => {
  const req = ev.data
  try {
    if (req.type === 'plan') {
      const prep = prepared(req.key, req.mesh)
      const plans = {} as Record<MeshPreset, PlanSummary>
      for (const p of MESH_PRESETS) {
        const plan = planMesh(prep, { targetElements: p.elements })
        plans[p.id] = { elements: plan.elements, size: plan.size, h: plan.grid.h, wall: plan.wall, wallElements: plan.wallElements, warnings: plan.warnings }
      }
      return reply({ id: req.id, ok: true, type: 'plan', plans })
    }
    if (req.type === 'solve') {
      const { result } = solveStudy(req.input, {
        prepared: prepared(req.key, req.input.mesh),
        onProgress: (progress) => reply({ id: req.id, type: 'progress', progress }),
      })
      const transfer: Transferable[] = result.samples ? [result.samples.disp.buffer, result.samples.vonMises.buffer] : []
      return reply({ id: req.id, ok: true, type: 'solve', result }, transfer)
    }
  } catch (e) {
    const setup = e instanceof FemSetupError
    reply({ id: req.id, ok: false, error: e instanceof Error ? e.message : String(e), setup })
  }
}
