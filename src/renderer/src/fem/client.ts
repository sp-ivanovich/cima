/**
 * Promise-based client of the FEM worker. A solve is cancelled by terminating the worker (the conjugate
 * gradient is a tight loop that does not read messages); the next request starts a fresh one.
 */
import type { FemProgress, FemResult, FemSolveInput, MeshPreset, SurfaceMesh } from '@shared/fem/types'
import type { FemRequest, FemResponse, PlanSummary } from './protocol'

/** Final responses (progress messages are not). */
type FinalResponse = Exclude<FemResponse, { type: 'progress' }>

type Pending = {
  resolve: (r: FinalResponse) => void
  reject: (e: Error) => void
  onProgress?: (p: FemProgress) => void
}

/** Request body without the id (distributive over the request variants). */
type RequestBody = FemRequest extends infer R ? (R extends FemRequest ? Omit<R, 'id'> : never) : never

export class FemCancelled extends Error {
  constructor() {
    super('Cálculo cancelado')
  }
}

/** A problem of the study set-up (no fixtures, mechanism...): the message is meant for the user. */
export class FemSetupProblem extends Error {}

class FemClient {
  private worker: Worker | null = null
  private seq = 0
  private pending = new Map<number, Pending>()

  private ensure(): Worker {
    if (!this.worker) {
      const w = new Worker(new URL('./fem.worker.ts', import.meta.url), { type: 'module' })
      w.onmessage = (ev: MessageEvent<FemResponse>) => {
        const msg = ev.data
        const p = this.pending.get(msg.id)
        if (!p) return
        if ('type' in msg && msg.type === 'progress') {
          p.onProgress?.(msg.progress)
          return
        }
        this.pending.delete(msg.id)
        p.resolve(msg as FinalResponse)
      }
      w.onerror = (ev) => {
        const err = new Error(`Error del módulo de cálculo: ${ev.message || 'desconocido'}`)
        this.fail(err)
      }
      this.worker = w
    }
    return this.worker
  }

  private fail(err: Error): void {
    for (const p of this.pending.values()) p.reject(err)
    this.pending.clear()
    this.worker?.terminate()
    this.worker = null
  }

  private send(req: RequestBody, onProgress?: (p: FemProgress) => void, transfer: Transferable[] = []): Promise<FinalResponse> {
    const id = ++this.seq
    const w = this.ensure()
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress })
      w.postMessage({ ...req, id } as FemRequest, transfer)
    })
  }

  /** Element size and count of every mesh preset (`key` identifies the geometry). */
  async plan(key: string, mesh: SurfaceMesh): Promise<Record<MeshPreset, PlanSummary>> {
    const r = await this.send({ type: 'plan', key, mesh })
    if (!r.ok) throw r.setup ? new FemSetupProblem(r.error) : new Error(r.error)
    if (r.type !== 'plan') throw new Error('unexpected FEM response')
    return r.plans
  }

  async solve(key: string, input: FemSolveInput, onProgress?: (p: FemProgress) => void): Promise<FemResult> {
    const r = await this.send({ type: 'solve', key, input }, onProgress)
    if (!r.ok) throw r.setup ? new FemSetupProblem(r.error) : new Error(r.error)
    if (r.type !== 'solve') throw new Error('unexpected FEM response')
    return r.result
  }

  /** Stops whatever the worker is doing (pending requests reject with FemCancelled). */
  cancel(): void {
    this.fail(new FemCancelled())
  }
}

export const femClient = new FemClient()
