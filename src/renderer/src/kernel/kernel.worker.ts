/// <reference lib="webworker" />
/** Geometry kernel Web Worker: OpenCascade (replicad) builds, meshes and exports CIMA models. */
import opencascade from 'replicad-opencascadejs'
import wasmUrl from 'replicad-opencascadejs/wasm?url'
import { makeCompound, setOC, type Shape3D } from 'replicad'
import { buildModel, errorMessage, modelToStep, placeShape, type ModelBuildResult } from '@kernel/builder'
import { auditModel } from '@kernel/audit'
import { analyzeReference, loadReferenceStep, referenceSolids } from '@kernel/reference'
import { computeDrawingGeometry } from '@kernel/drawing'
import type { DrawingGeometry } from '@shared/drawing/types'
import type { CadModel } from '@shared/model/schema'
import type { ParamOverrides } from '@shared/model/evaluate'
import type { BuildResponse, BuiltPart, KernelRequest, KernelResponse } from './protocol'

declare const self: DedicatedWorkerGlobalScope

let ready: Promise<void> | null = null
function init(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      const factory = opencascade as unknown as (opts: object) => Promise<unknown>
      const OC = await factory({ locateFile: () => wasmUrl })
      setOC(OC as Parameters<typeof setOC>[0])
    })()
  }
  return ready
}

let cache: { key: string; built: ModelBuildResult } | null = null
/**
 * Reference geometry (existing part from CATIA): context for the audit, and the starting solid of a part
 * with base "reference" (modifications of the existing part).
 */
let reference: Shape3D | null = null
/** Changes whenever the reference is loaded or cleared (part of the cache key of models based on it). */
let referenceVersion = 0
/** Last drawing geometry (HLR is the slow part; options that only change the sheet layout reuse it). */
let drawingCache: { key: string; geometry: DrawingGeometry } | null = null

/** Cache key that ignores display colors (a color change must not rebuild the geometry). */
function geometryKey(model: CadModel, overrides: ParamOverrides): string {
  const usesReference = model.parts.some((p) => p.base === 'reference')
  return JSON.stringify([model, overrides, usesReference ? referenceVersion : 0], (k, v) => (k === 'color' ? undefined : v))
}

function build(model: CadModel, overrides: ParamOverrides): ModelBuildResult {
  const key = geometryKey(model, overrides)
  if (cache?.key === key) {
    // Same geometry: only refresh the colors of the placements from the new model.
    const parts = new Map(model.parts.map((p) => [p.id, p]))
    const insts = new Map((model.instances ?? []).map((i) => [i.id, i]))
    cache.built.placements = cache.built.placements.map((pl) => ({
      ...pl,
      color: insts.get(pl.instanceId)?.color ?? parts.get(pl.partId)?.color,
    }))
    return cache.built
  }
  const built = buildModel(model, overrides, { reference })
  cache = { key, built }
  return built
}

function meshPart(shape: Shape3D | null): Pick<BuiltPart, 'mesh' | 'bbox'> {
  if (!shape) return { mesh: null, bbox: null }
  const m = shape.mesh({ tolerance: 0.05, angularTolerance: 0.2 })
  const e = shape.meshEdges({ tolerance: 0.05, angularTolerance: 0.2 })
  const bb = shape.boundingBox.bounds as BuiltPart['bbox']
  return {
    mesh: {
      vertices: Float32Array.from(m.vertices),
      normals: Float32Array.from(m.normals),
      triangles: Uint32Array.from(m.triangles),
      faceGroups: m.faceGroups.map((g) => ({ start: g.start, count: g.count, faceId: g.faceId })),
      edges: Float32Array.from(e.lines),
    },
    bbox: bb,
  }
}

function reply(msg: KernelResponse, transfer: Transferable[] = []): void {
  self.postMessage(msg, transfer)
}

self.onmessage = async (ev: MessageEvent<KernelRequest>) => {
  const req = ev.data
  try {
    await init()
    if (req.type === 'init') return reply({ id: req.id, ok: true, type: 'init' })
    if (req.type === 'build') {
      const t0 = performance.now()
      const built = build(req.model, req.overrides)
      const transfer: Transferable[] = []
      const parts: BuiltPart[] = built.parts.map((p) => {
        let meshed: Pick<BuiltPart, 'mesh' | 'bbox'> = { mesh: null, bbox: null }
        try {
          meshed = meshPart(p.shape)
        } catch (e) {
          return { partId: p.partId, features: p.features, volume: p.volume, error: `mesh: ${errorMessage(e)}`, mesh: null, bbox: null }
        }
        if (meshed.mesh) {
          const mm = meshed.mesh
          transfer.push(mm.vertices.buffer, mm.normals.buffer, mm.triangles.buffer, mm.edges.buffer)
        }
        return { partId: p.partId, features: p.features, volume: p.volume, error: p.error, ...meshed }
      })
      const result: BuildResponse = { parts, placements: built.placements, errors: built.errors, durationMs: performance.now() - t0 }
      return reply({ id: req.id, ok: true, type: 'build', result }, transfer)
    }
    if (req.type === 'audit') {
      const built = build(req.model, req.overrides)
      return reply({ id: req.id, ok: true, type: 'audit', findings: auditModel(req.model, built, req.request, reference) })
    }
    if (req.type === 'loadReference') {
      // Only the solids: exports of sheet-metal parts also carry surfaces, which break booleans and the summary.
      const raw = await loadReferenceStep(req.data)
      const shape = referenceSolids(raw) ?? raw
      const summary = analyzeReference(shape, req.name)
      // Coarser mesh than the model: reference parts can be big.
      const extent = Math.max(...summary.size, 1)
      const tol = Math.min(0.5, Math.max(0.05, extent / 2000))
      const m = shape.mesh({ tolerance: tol, angularTolerance: 0.3 })
      const e = shape.meshEdges({ tolerance: tol, angularTolerance: 0.3 })
      const mesh = {
        vertices: Float32Array.from(m.vertices),
        normals: Float32Array.from(m.normals),
        triangles: Uint32Array.from(m.triangles),
        faceGroups: [],
        edges: Float32Array.from(e.lines),
      }
      reference = shape
      referenceVersion++
      return reply({ id: req.id, ok: true, type: 'loadReference', summary, mesh }, [
        mesh.vertices.buffer,
        mesh.normals.buffer,
        mesh.triangles.buffer,
        mesh.edges.buffer,
      ])
    }
    if (req.type === 'drawing') {
      const o = req.options
      const key = JSON.stringify([geometryKey(req.model, req.overrides), o.target, o.views, o.projection, o.sections, o.hiddenLines, o.orientation, o.autoViews])
      if (drawingCache?.key !== key) {
        const built = build(req.model, req.overrides)
        drawingCache = { key, geometry: computeDrawingGeometry(req.model, built, o) }
      }
      return reply({ id: req.id, ok: true, type: 'drawing', geometry: drawingCache.geometry })
    }
    if (req.type === 'preview') {
      const t0 = performance.now()
      const built = buildModel(req.model, {}, { reference })
      const transfer: Transferable[] = []
      const parts: BuiltPart[] = built.parts.map((p) => {
        let meshed: Pick<BuiltPart, 'mesh' | 'bbox'> = { mesh: null, bbox: null }
        try {
          meshed = meshPart(p.shape)
        } catch {
          /* no mesh */
        }
        if (meshed.mesh) transfer.push(meshed.mesh.vertices.buffer, meshed.mesh.normals.buffer, meshed.mesh.triangles.buffer, meshed.mesh.edges.buffer)
        return { partId: p.partId, features: p.features, volume: p.volume, error: p.error, ...meshed }
      })
      const result: BuildResponse = { parts, placements: built.placements, errors: built.errors, durationMs: performance.now() - t0 }
      return reply({ id: req.id, ok: true, type: 'preview', result }, transfer)
    }
    if (req.type === 'clearReference') {
      reference = null
      referenceVersion++
      return reply({ id: req.id, ok: true, type: 'clearReference' })
    }
    if (req.type === 'export') {
      const built = build(req.model, req.overrides)
      let blob: Blob
      if (req.format === 'step') blob = modelToStep(req.model, built)
      else {
        const byId = new Map(built.parts.map((p) => [p.partId, p.shape]))
        const shapes = built.placements
          .map((pl) => {
            const s = byId.get(pl.partId)
            return s ? (req.model.kind === 'assembly' ? placeShape(s, pl.transform) : s) : null
          })
          .filter((s): s is Shape3D => !!s)
        if (shapes.length === 0) throw new Error('No hay geometría que exportar')
        const target = shapes.length === 1 ? shapes[0]! : (makeCompound(shapes) as Shape3D)
        blob = target.blobSTL({ binary: true, tolerance: 0.02, angularTolerance: 0.1 } as never)
      }
      const data = await blob.arrayBuffer()
      return reply({ id: req.id, ok: true, type: 'export', data }, [data])
    }
  } catch (e) {
    reply({ id: req.id, ok: false, error: errorMessage(e) })
  }
}
