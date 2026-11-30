/** Reference geometry: an existing part brought from CATIA (STEP) to design new parts against it. */
import { create } from 'zustand'
import type { ReferenceSummary } from '@shared/reference'
import type { PartMesh } from '../kernel/protocol'
import { kernel } from '../kernel/client'
import { cima } from '../lib/bridge'
import { toast } from './ui'

export interface LoadedReference {
  name: string
  source: 'catia' | 'file'
  summary: ReferenceSummary
  mesh: PartMesh
  /** STEP file on disk (%TEMP%\cima\<documento>.stp when it comes from CATIA). */
  path?: string
  /** Changes on every load (lets the chat know whether the AI already received this reference). */
  key: string
}

interface ReferenceState {
  ref: LoadedReference | null
  visible: boolean
  loading: 'catia' | 'file' | null
  load(source: 'catia' | 'file'): Promise<void>
  clear(): Promise<void>
  setVisible(v: boolean): void
}

export const useReference = create<ReferenceState>((set, get) => ({
  ref: null,
  visible: true,
  loading: null,

  async load(source) {
    if (get().loading) return
    set({ loading: source })
    try {
      const file = source === 'catia' ? await cima.catia.exportReference() : await cima.files.openReferenceStep()
      if (!file) return
      if (!file.ok || !file.data) {
        toast('error', `No se pudo traer la geometría: ${file.error ?? 'sin datos'}`)
        return
      }
      const name = file.name || 'Referencia'
      const { summary, mesh } = await kernel.loadReference(name, file.data)
      set({ ref: { name, source, summary, mesh, path: file.path, key: `${name}#${Date.now()}` }, visible: true })
      const holes = summary.holes.length
      toast(
        'success',
        `Referencia «${name}» cargada: ${summary.size.map((x) => Math.round(x)).join(' × ')} mm, ${holes} taladro${holes === 1 ? '' : 's'}.` +
          (source === 'catia' && file.path ? ` STEP guardado en ${file.path}` : ''),
      )
    } catch (e) {
      toast('error', `No se pudo leer el STEP: ${(e as Error).message}`)
    } finally {
      set({ loading: null })
    }
  },

  async clear() {
    set({ ref: null })
    try {
      await kernel.clearReference()
    } catch {
      /* the worker restarts without reference anyway */
    }
  },

  setVisible(v) {
    set({ visible: v })
  },
}))
