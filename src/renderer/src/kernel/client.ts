/** Promise-based client of the geometry kernel worker (single shared instance). */
import type { CadModel } from '@shared/model/schema'
import type { ParamOverrides } from '@shared/model/evaluate'
import type { AuditFinding, BuildResponse, KernelRequest, KernelResponse, PartMesh } from './protocol'
import type { ReferenceSummary } from '@shared/reference'
import type { DrawingGeometry, DrawingOptions } from '@shared/drawing/types'

type Pending = { resolve: (v: KernelResponse) => void; reject: (e: Error) => void }
/** Distributive Omit so each request variant keeps its own fields. */
type RequestBody = KernelRequest extends infer R ? (R extends KernelRequest ? Omit<R, 'id'> : never) : never

class KernelClient {
  private worker: Worker | null = null
  private seq = 0
  private pending = new Map<number, Pending>()

  private ensure(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./kernel.worker.ts', import.meta.url), { type: 'module' })
      this.worker.onmessage = (ev: MessageEvent<KernelResponse>) => {
        const p = this.pending.get(ev.data.id)
        if (!p) return
        this.pending.delete(ev.data.id)
        p.resolve(ev.data)
      }
      this.worker.onerror = (ev) => {
        const err = new Error(`Error del motor geométrico: ${ev.message || 'desconocido'}`)
        for (const p of this.pending.values()) p.reject(err)
        this.pending.clear()
        this.worker?.terminate()
        this.worker = null
      }
    }
    return this.worker
  }

  private send(req: RequestBody): Promise<KernelResponse> {
    const id = ++this.seq
    const w = this.ensure()
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      w.postMessage({ ...req, id } as KernelRequest)
    })
  }

  async init(): Promise<void> {
    const r = await this.send({ type: 'init' })
    if (!r.ok) throw new Error(r.error)
  }

  async build(model: CadModel, overrides: ParamOverrides): Promise<BuildResponse> {
    const r = await this.send({ type: 'build', model, overrides })
    if (!r.ok) throw new Error(r.error)
    if (r.type !== 'build') throw new Error('unexpected kernel response')
    return r.result
  }

  /** Audits a model against the user's request (dimensions, holes, geometry sanity). */
  async audit(model: CadModel, overrides: ParamOverrides, request?: string): Promise<AuditFinding[]> {
    const r = await this.send({ type: 'audit', model, overrides, request })
    if (!r.ok) throw new Error(r.error)
    if (r.type !== 'audit') throw new Error('unexpected kernel response')
    return r.findings
  }

  /** Loads a STEP file as reference geometry; the worker keeps it for the audit. */
  async loadReference(name: string, data: Uint8Array): Promise<{ summary: ReferenceSummary; mesh: PartMesh }> {
    const buf = data.slice().buffer as ArrayBuffer
    const r = await this.send({ type: 'loadReference', name, data: buf })
    if (!r.ok) throw new Error(r.error)
    if (r.type !== 'loadReference') throw new Error('unexpected kernel response')
    return { summary: r.summary, mesh: r.mesh }
  }

  /** Views (hidden-line projections), annotations and parts list of the current model for the 2D drawing. */
  async drawing(model: CadModel, overrides: ParamOverrides, options: DrawingOptions): Promise<DrawingGeometry> {
    const r = await this.send({ type: 'drawing', model, overrides, options })
    if (!r.ok) throw new Error(r.error)
    if (r.type !== 'drawing') throw new Error('unexpected kernel response')
    return r.geometry
  }

  /** Builds and meshes any model (e.g. an example for an animation) without affecting the current model's cache. */
  async preview(model: CadModel): Promise<BuildResponse> {
    const r = await this.send({ type: 'preview', model })
    if (!r.ok) throw new Error(r.error)
    if (r.type !== 'preview') throw new Error('unexpected kernel response')
    return r.result
  }

  async clearReference(): Promise<void> {
    const r = await this.send({ type: 'clearReference' })
    if (!r.ok) throw new Error(r.error)
  }

  async export(format: 'step' | 'stl', model: CadModel, overrides: ParamOverrides): Promise<Uint8Array> {
    const r = await this.send({ type: 'export', format, model, overrides })
    if (!r.ok) throw new Error(r.error)
    if (r.type !== 'export') throw new Error('unexpected kernel response')
    return new Uint8Array(r.data)
  }
}

export const kernel = new KernelClient()
