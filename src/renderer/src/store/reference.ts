/**
 * Reference geometry: an existing part brought from CATIA (STEP). It is the context for designing new parts
 * that fit it, and the starting solid of a model with base "reference" (changes to that part).
 */
import { create } from 'zustand'
import type { ReferenceSummary } from '@shared/reference'
import type { PartMesh } from '../kernel/protocol'
import { kernel } from '../kernel/client'
import { cima } from '../lib/bridge'
import { toast } from './ui'
import { scheduleRebuild, useModel } from './model'
import { useChat } from './chat'

export interface LoadedReference {
  name: string
  source: 'catia' | 'file'
  summary: ReferenceSummary
  mesh: PartMesh
  /** STEP file on disk (%TEMP%\cima\<documento>.stp when it comes from CATIA). */
  path?: string
  /** CATIA document it was exported from (e.g. "PIEZA_0001.CATPart"): changes are applied to it. */
  documentName?: string
  /**
   * Editing session: changes applied to the CATIA part with the same session are replaced when they are
   * applied again. Kept from the part when it already had changes from CIMA.
   */
  session: string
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

/** True when the current model modifies the reference geometry (its part has base "reference"). */
export function modelUsesReference(): boolean {
  return !!useModel.getState().model?.parts.some((p) => p.base === 'reference')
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
      const now = Date.now()
      set({
        ref: {
          name,
          source,
          summary,
          mesh,
          path: file.path,
          documentName: file.documentName,
          session: file.session || `${name}#${now}`,
          key: `${name}#${now}`,
        },
        visible: true,
      })
      const holes = summary.holes.length
      const size = summary.size.map((x) => Math.round(x)).join(' × ')
      if (file.editModel) {
        // The part already had changes applied from CIMA: they come back as the current model.
        useModel.getState().addVersion(file.editModel, 'import', {
          prompt: `Cambios de CIMA en ${name}`,
          note: `CATIA: ${file.documentName ?? name} (cambios de CIMA)`,
        })
        useChat.getState().addNotice({
          kind: 'info',
          text: `«${name}» ya tenía cambios aplicados desde CIMA: se muestran sobre la pieza original. Pide más cambios en el chat y pulsa «Aplicar cambios» en la pestaña CATIA (se sustituyen los anteriores).`,
        })
        toast('success', `Pieza «${name}» y sus cambios de CIMA cargados.`)
      } else {
        // A model that modifies the reference is rebuilt on the new geometry.
        if (modelUsesReference()) scheduleRebuild(0)
        toast(
          'success',
          `Pieza «${name}» cargada: ${size} mm, ${holes} taladro${holes === 1 ? '' : 's'}.` +
            (source === 'catia' && file.path ? ` STEP guardado en ${file.path}` : ''),
        )
      }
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
    // A model based on the reference cannot be built without it (the build reports why).
    if (modelUsesReference()) scheduleRebuild(0)
  },

  setVisible(v) {
    set({ visible: v })
  },
}))
