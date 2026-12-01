/**
 * 2D drawing (plano): the options chosen by the user or the assistant (saved with the project) and the last
 * composed sheet. Everything else is automatic: the sheet is recomputed from the current model and options.
 */
import { create } from 'zustand'
import { composeDrawing, type ComposedDrawing } from '@shared/drawing/compose'
import {
  DEFAULT_DRAWING_OPTIONS,
  normalizeDrawingOptions,
  type DrawingGeometry,
  type DrawingOptions,
  type TitleBlock,
} from '@shared/drawing/types'
import { kernel } from '../kernel/client'
import { cima } from '../lib/bridge'
import { toast } from './ui'
import { useModel } from './model'
import { useCatia } from './catia'

export type DrawingPatch = Partial<Omit<DrawingOptions, 'views' | 'titleBlock'>> & {
  views?: Partial<DrawingOptions['views']>
  titleBlock?: Partial<TitleBlock>
}

interface DrawingState {
  options: DrawingOptions
  geometry: DrawingGeometry | null
  sheet: ComposedDrawing | null
  status: 'idle' | 'working' | 'error'
  error: string | null
  /** Model + options the current sheet belongs to. */
  key: string | null
  setOptions(patch: DrawingPatch): void
  /** Replaces the options (project load); null = defaults. */
  loadOptions(o: Partial<DrawingOptions> | null | undefined): void
  resetOptions(): void
  /** Recomputes the sheet if the model or the options changed. */
  refresh(): Promise<void>
  /** .CATDrawing template for CATIA (V5); empty = CIMA frame and title block. */
  template: string
  /** Run CATIA "Generate dimensions" when creating the drawing. */
  catiaDimensions: boolean
  setTemplate(path: string): void
  setCatiaDimensions(on: boolean): void
  /** Creates the native drawing of the active CATIA document. */
  createInCatia(): Promise<void>
  /** Creates the 3D annotations (FTA) on the active CATIA part. */
  annotateInCatia(): Promise<void>
}

let seq = 0

/** Merges a partial change into the options (views and title block are merged field by field). */
export function mergeDrawingOptions(o: DrawingOptions, patch: DrawingPatch): DrawingOptions {
  return normalizeDrawingOptions({
    ...o,
    ...patch,
    views: { ...o.views, ...(patch.views ?? {}) },
    titleBlock: { ...o.titleBlock, ...(patch.titleBlock ?? {}) },
  })
}

export const useDrawing = create<DrawingState>((set, get) => ({
  options: DEFAULT_DRAWING_OPTIONS,
  geometry: null,
  sheet: null,
  status: 'idle',
  error: null,
  key: null,

  setOptions(patch) {
    set({ options: mergeDrawingOptions(get().options, patch) })
    useModel.setState({ dirty: true })
  },

  loadOptions(o) {
    set({ options: normalizeDrawingOptions(o ?? {}), key: null, sheet: null, geometry: null })
  },

  resetOptions() {
    set({ options: DEFAULT_DRAWING_OPTIONS })
    useModel.setState({ dirty: true })
  },

  template: '',
  catiaDimensions: true,
  setTemplate(path) {
    set({ template: path })
  },
  setCatiaDimensions(on) {
    set({ catiaDimensions: on })
  },

  async createInCatia() {
    await get().refresh()
    const sheet = get().sheet
    if (!sheet) {
      toast('warning', 'No hay plano que crear: carga o genera un modelo primero.')
      return
    }
    const catia = useCatia.getState()
    const target = catia.status?.target ?? 'v5'
    const template = target === 'v5' ? get().template : ''
    await catia.runJob(
      `Creando el plano en CATIA (${sheet.layout.format}, ${sheet.layout.title.scaleText})…`,
      'Plano creado en CATIA.',
      (jobId) =>
        cima.catia.createDrawing({ jobId, target, layout: sheet.layout, template: template || undefined, generateDimensions: get().catiaDimensions }),
    )
  },

  async annotateInCatia() {
    await get().refresh()
    const { geometry, sheet } = get()
    if (!geometry || !sheet) {
      toast('warning', 'No hay modelo que anotar.')
      return
    }
    if (geometry.isAssembly) {
      toast('warning', 'Las anotaciones 3D se crean pieza a pieza: elige una pieza en «Dibujar» y abre esa pieza en CATIA.')
      return
    }
    const catia = useCatia.getState()
    const target = catia.status?.target ?? 'v5'
    await catia.runJob('Creando anotaciones 3D (FTA) en la pieza activa de CATIA…', 'Anotaciones 3D creadas en CATIA.', (jobId) =>
      cima.catia.createAnnotations({ jobId, target, annotations: geometry.annotations, notes: sheet.layout.notes }),
    )
  },

  async refresh() {
    const { model, overrides } = useModel.getState()
    if (!model) {
      set({ sheet: null, geometry: null, key: null, status: 'idle', error: null })
      return
    }
    const options = get().options
    const key = JSON.stringify([model, overrides, options])
    if (key === get().key && get().sheet) return
    const my = ++seq
    set({ status: 'working', error: null })
    try {
      const geometry = await kernel.drawing(model, overrides, options)
      if (my !== seq) return
      // The CATIA user (from the session caption) is the default author of the title block.
      const user = useCatia.getState().status?.user
      const eff = user && !options.titleBlock.author ? mergeDrawingOptions(options, { titleBlock: { author: user } }) : options
      const sheet = composeDrawing(geometry, eff, { date: new Date().toISOString().slice(0, 10) })
      set({ geometry, sheet, key, status: 'idle' })
    } catch (e) {
      if (my !== seq) return
      set({ status: 'error', error: (e as Error).message })
    }
  },
}))
