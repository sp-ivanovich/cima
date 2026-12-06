/**
 * FEM study of the current part: set-up (saved with the project), face picking on the 3D view, the solve in
 * the FEM worker and the results on screen. Results belong to the model state and set-up they were computed
 * for; any change makes them stale (and the FEM stage of the workflow is no longer "done").
 */
import { create } from 'zustand'
import { faceSignatures, matchFace, meshVolume } from '@shared/fem/geometry'
import { matchMaterial } from '@shared/fem/materials'
import { presetElements } from '@shared/fem/study'
import type {
  FaceRef,
  FemFixture,
  FemLoad,
  FemMaterial,
  FemProgress,
  FemResult,
  FemStudySetup,
  FixtureKind,
  LoadKind,
  MeshPreset,
} from '@shared/fem/types'
import type { PartMesh } from '../kernel/protocol'
import { FemCancelled, FemSetupProblem, femClient } from '../fem/client'
import type { PlanSummary } from '../fem/protocol'
import type { FemField } from '../fem/display'
import { errorText, uid } from '../lib/labels'
import { useModel } from './model'
import { currentModelKey, useWorkflow } from './workflow'

export type { FemField }
export interface BcTarget {
  kind: 'fixture' | 'load'
  id: string
}

/** Results on screen and what they were computed for. */
export interface FemResultView {
  result: FemResult
  modelKey: string
  setupKey: string
  partId: string
  /** Surface vertices of the mesh the samples belong to (the edge points follow them). */
  vertexCount: number
  material: FemMaterial
  solvedAt: number
}

interface FemState {
  /** Null until the FEM stage is opened for a model (then created from the part's material). */
  setup: FemStudySetup | null
  picking: BcTarget | null
  status: 'idle' | 'running' | 'error'
  progress: FemProgress | null
  startedAt: number
  error: string | null
  result: FemResultView | null
  field: FemField
  deformed: boolean
  /** Multiplier of the automatic deformation scale. */
  scaleMul: number
  plans: { key: string; plans: Record<MeshPreset, PlanSummary> | null; error: string | null } | null

  load(setup: FemStudySetup | null | undefined): void
  data(): FemStudySetup | undefined
  ensureSetup(): void
  setPart(partId: string): void
  setMaterial(m: FemMaterial): void
  setMesh(p: MeshPreset): void
  setGravity(on: boolean): void
  addFixture(kind: FixtureKind): void
  addLoad(kind: LoadKind): void
  updateFixture(id: string, patch: Partial<Omit<FemFixture, 'id'>>): void
  updateLoad(id: string, patch: Partial<Omit<FemLoad, 'id'>>): void
  remove(target: BcTarget): void
  setPicking(target: BcTarget | null): void
  toggleFace(faceId: number): void
  solve(): Promise<void>
  cancel(): void
  clearResult(): void
  setField(f: FemField): void
  setDeformed(on: boolean): void
  setScaleMul(m: number): void
  requestPlans(): void
}

// ---------------------------------------------------------------------------- part and faces

export interface FemPart {
  partId: string
  name: string
  material?: string
  mesh: PartMesh
}

/** Parts of the current model that have a mesh (the analysable ones). */
export function femParts(): FemPart[] {
  const { model, build } = useModel.getState()
  if (!model || !build.result) return []
  const meshes = new Map(build.result.parts.filter((p) => p.mesh && p.mesh.triangles.length > 0).map((p) => [p.partId, p.mesh!]))
  return model.parts.filter((p) => meshes.has(p.id)).map((p) => ({ partId: p.id, name: p.name, material: p.material, mesh: meshes.get(p.id)! }))
}

/** Part analysed by the study: the chosen one, or the first part with a mesh. */
export function femPart(): FemPart | null {
  const parts = femParts()
  const id = useFem.getState().setup?.partId
  return parts.find((p) => p.partId === id) ?? parts[0] ?? null
}

interface FaceIndex {
  sigs: Map<number, FaceRef>
  /** Bounding-box diagonal (mm). */
  size: number
  /** −1 when the triangles are oriented inwards. */
  flip: number
}
const faceCache = new WeakMap<PartMesh, FaceIndex>()

export function faceIndex(mesh: PartMesh): FaceIndex {
  let f = faceCache.get(mesh)
  if (!f) {
    const sigs = faceSignatures(mesh)
    let lo = [Infinity, Infinity, Infinity]
    let hi = [-Infinity, -Infinity, -Infinity]
    const v = mesh.vertices
    for (let i = 0; i < v.length; i += 3) {
      lo = [Math.min(lo[0]!, v[i]!), Math.min(lo[1]!, v[i + 1]!), Math.min(lo[2]!, v[i + 2]!)]
      hi = [Math.max(hi[0]!, v[i]!), Math.max(hi[1]!, v[i + 1]!), Math.max(hi[2]!, v[i + 2]!)]
    }
    const size = Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) || 1
    f = { sigs, size, flip: meshVolume(mesh) < 0 ? -1 : 1 }
    faceCache.set(mesh, f)
  }
  return f
}

/** Face ids of the current mesh for a list of face references, and how many could not be found. */
export function resolveFaces(refs: FaceRef[], mesh: PartMesh): { ids: number[]; missing: number } {
  const idx = faceIndex(mesh)
  const ids: number[] = []
  let missing = 0
  for (const r of refs) {
    const m = matchFace(r, idx.sigs, idx.size)
    if (m) {
      if (!ids.includes(m.faceId)) ids.push(m.faceId)
    } else missing++
  }
  return { ids, missing }
}

// ---------------------------------------------------------------------------- helpers

export const FIXTURE_LABELS: Record<FixtureKind, string> = { fixed: 'Empotramiento', sliding: 'Apoyo deslizante' }
export const LOAD_LABELS: Record<LoadKind, string> = { force: 'Fuerza', pressure: 'Presión' }

function defaultSetup(): FemStudySetup {
  const part = femParts()[0]
  return { ...(part ? { partId: part.partId } : {}), material: matchMaterial(part?.material).material, fixtures: [], loads: [], gravity: false, mesh: 'coarse' }
}

/** Stable key of what a result depends on in the set-up. */
export function setupKey(s: FemStudySetup | null, partId: string | null): string {
  if (!s) return ''
  return JSON.stringify([partId, s.material.E, s.material.nu, s.material.yield, s.material.density, s.fixtures, s.loads, !!s.gravity, s.mesh], (k, v) =>
    k === 'id' ? undefined : v,
  )
}

/** Results on screen belong to the current model, part and set-up. */
export function isFresh(view: FemResultView | null): boolean {
  if (!view) return false
  const s = useFem.getState()
  const part = femPart()
  return (
    !!part &&
    view.partId === part.partId &&
    view.modelKey === currentModelKey() &&
    view.setupKey === setupKey(s.setup, part.partId) &&
    view.vertexCount === part.mesh.vertices.length / 3
  )
}

function markDirty(): void {
  useModel.getState().markDirty()
}

/** Geometry key of the analysed part (the worker caches its analysis by it). */
function geometryKey(part: FemPart): string {
  return `${currentModelKey() ?? ''}|${part.partId}|${part.mesh.vertices.length}`
}

let planSeq = 0

// ---------------------------------------------------------------------------- store

export const useFem = create<FemState>((set, get) => {
  const edit = (fn: (s: FemStudySetup) => FemStudySetup) => {
    const cur = get().setup ?? defaultSetup()
    set({ setup: fn(cur) })
    markDirty()
  }
  return {
    setup: null,
    picking: null,
    status: 'idle',
    progress: null,
    startedAt: 0,
    error: null,
    result: null,
    field: 'vonMises',
    deformed: true,
    scaleMul: 1,
    plans: null,

    load(setup) {
      if (get().status === 'running') femClient.cancel()
      set({ setup: setup ?? null, picking: null, status: 'idle', progress: null, error: null, result: null, plans: null })
    },

    data() {
      return get().setup ?? undefined
    },

    ensureSetup() {
      const parts = femParts()
      if (parts.length === 0) return
      const s = get().setup
      if (!s) {
        set({ setup: defaultSetup() })
        return
      }
      // Another model (its part is gone): the study starts again for the new part.
      if (s.partId && !parts.some((p) => p.partId === s.partId)) {
        if (get().status === 'running') femClient.cancel()
        set({ setup: defaultSetup(), result: null, picking: null, status: 'idle', progress: null, error: null, plans: null })
        markDirty()
      }
    },

    setPart(partId) {
      const s = get().setup ?? defaultSetup()
      if (s.partId === partId) return
      const part = femParts().find((p) => p.partId === partId)
      // Boundary conditions belong to the faces of one part: a new part starts without them.
      set({ setup: { ...s, partId, fixtures: [], loads: [], material: matchMaterial(part?.material).material }, picking: null, plans: null })
      markDirty()
    },

    setMaterial(m) {
      edit((s) => ({ ...s, material: m }))
    },

    setMesh(mesh) {
      edit((s) => ({ ...s, mesh }))
    },

    setGravity(gravity) {
      edit((s) => ({ ...s, gravity }))
    },

    addFixture(kind) {
      const id = uid('fx')
      edit((s) => ({ ...s, fixtures: [...s.fixtures, { id, kind, faces: [] }] }))
      set({ picking: { kind: 'fixture', id } })
    },

    addLoad(kind) {
      const id = uid('ld')
      edit((s) => ({ ...s, loads: [...s.loads, { id, kind, value: kind === 'force' ? 100 : 1, direction: 'normal', faces: [] }] }))
      set({ picking: { kind: 'load', id } })
    },

    updateFixture(id, patch) {
      edit((s) => ({ ...s, fixtures: s.fixtures.map((f) => (f.id === id ? { ...f, ...patch } : f)) }))
    },

    updateLoad(id, patch) {
      edit((s) => ({ ...s, loads: s.loads.map((l) => (l.id === id ? { ...l, ...patch } : l)) }))
    },

    remove(target) {
      edit((s) =>
        target.kind === 'fixture' ? { ...s, fixtures: s.fixtures.filter((f) => f.id !== target.id) } : { ...s, loads: s.loads.filter((l) => l.id !== target.id) },
      )
      const p = get().picking
      if (p && p.id === target.id) set({ picking: null })
    },

    setPicking(picking) {
      set({ picking })
    },

    toggleFace(faceId) {
      const target = get().picking
      const part = femPart()
      if (!target || !part) return
      const sig = faceIndex(part.mesh).sigs.get(faceId)
      if (!sig) return
      const toggle = (faces: FaceRef[]): FaceRef[] => {
        const idx = faceIndex(part.mesh)
        const at = faces.findIndex((r) => matchFace(r, idx.sigs, idx.size)?.faceId === faceId)
        // Faces that are no longer found are dropped when the user edits the selection.
        const kept = faces.filter((r) => !!matchFace(r, idx.sigs, idx.size))
        if (at >= 0) return kept.filter((r) => matchFace(r, idx.sigs, idx.size)?.faceId !== faceId)
        return [...kept, sig]
      }
      if (target.kind === 'fixture') edit((s) => ({ ...s, fixtures: s.fixtures.map((f) => (f.id === target.id ? { ...f, faces: toggle(f.faces) } : f)) }))
      else edit((s) => ({ ...s, loads: s.loads.map((l) => (l.id === target.id ? { ...l, faces: toggle(l.faces) } : l)) }))
    },

    async solve() {
      const part = femPart()
      const s = get().setup
      if (!part || !s || get().status === 'running') return
      const fixtures: Array<{ kind: FixtureKind; faces: number[] }> = []
      const loads: Array<{ kind: LoadKind; value: number; direction: FemLoad['direction']; faces: number[] }> = []
      let missing = 0
      for (const f of s.fixtures) {
        const r = resolveFaces(f.faces, part.mesh)
        missing += r.missing
        if (r.ids.length) fixtures.push({ kind: f.kind, faces: r.ids })
      }
      for (const l of s.loads) {
        const r = resolveFaces(l.faces, part.mesh)
        missing += r.missing
        if (r.ids.length) loads.push({ kind: l.kind, value: l.value, direction: l.direction, faces: r.ids })
      }
      if (missing > 0) {
        set({ status: 'error', error: 'Alguna cara de las fijaciones o cargas ya no existe en el modelo: vuelve a elegirla (marcadas en rojo).' })
        return
      }
      if (fixtures.length === 0) {
        set({ status: 'error', error: 'Añade una fijación y elige sus caras en la vista 3D.' })
        return
      }
      const mesh = part.mesh
      const samplePoints = new Float32Array(mesh.vertices.length + mesh.edges.length)
      samplePoints.set(mesh.vertices, 0)
      samplePoints.set(mesh.edges, mesh.vertices.length)
      const modelKey = currentModelKey() ?? ''
      const sKey = setupKey(s, part.partId)
      const material = { ...s.material }
      set({ status: 'running', progress: { phase: 'mesh' }, startedAt: Date.now(), error: null, picking: null })
      try {
        const result = await femClient.solve(
          geometryKey(part),
          {
            mesh: { vertices: mesh.vertices, triangles: mesh.triangles, faceGroups: mesh.faceGroups },
            material,
            fixtures,
            loads,
            gravity: !!s.gravity,
            targetElements: presetElements(s.mesh),
            samplePoints,
          },
          (progress) => set({ progress }),
        )
        set({
          status: 'idle',
          progress: null,
          result: { result, modelKey, setupKey: sKey, partId: part.partId, vertexCount: mesh.vertices.length / 3, material, solvedAt: Date.now() },
        })
      } catch (e) {
        if (e instanceof FemCancelled) set({ status: 'idle', progress: null })
        else set({ status: 'error', progress: null, error: e instanceof FemSetupProblem ? e.message : `Error en el cálculo: ${errorText(e)}` })
      }
    },

    cancel() {
      if (get().status !== 'running') return
      femClient.cancel()
      // The worker was restarted: the mesh plans have to be asked again.
      set({ status: 'idle', progress: null, plans: null })
    },

    clearResult() {
      set({ result: null })
    },

    setField(field) {
      set({ field })
    },

    setDeformed(deformed) {
      set({ deformed })
    },

    setScaleMul(scaleMul) {
      set({ scaleMul })
    },

    requestPlans() {
      const part = femPart()
      if (!part) return
      const key = geometryKey(part)
      if (get().plans?.key === key) return
      const seq = ++planSeq
      set({ plans: { key, plans: null, error: null } })
      femClient
        .plan(key, { vertices: part.mesh.vertices, triangles: part.mesh.triangles, faceGroups: part.mesh.faceGroups })
        .then((plans) => {
          if (seq === planSeq) set({ plans: { key, plans, error: null } })
        })
        .catch((e) => {
          if (seq !== planSeq) return
          if (e instanceof FemCancelled) set({ plans: null })
          else set({ plans: { key, plans: null, error: errorText(e) } })
        })
    },
  }
})

// The FEM stage is "done" while fresh results are on screen.
function syncWorkflow(): void {
  const view = useFem.getState().result
  const key = isFresh(view) ? view!.modelKey : null
  if (useWorkflow.getState().femResultKey !== key) useWorkflow.getState().setFemResultKey(key)
}
useFem.subscribe((s, prev) => {
  if (s.result !== prev.result || s.setup !== prev.setup) syncWorkflow()
})
useModel.subscribe((s, prev) => {
  if (s.model !== prev.model || s.overrides !== prev.overrides || s.build.result !== prev.build.result) syncWorkflow()
})
