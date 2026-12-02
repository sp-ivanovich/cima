/**
 * 2D drawing (plano): the options chosen by the user or the assistant (saved with the project) and the last
 * composed sheet. Everything else is automatic: the sheet is recomputed from the current model and options.
 */
import { create } from 'zustand'
import type { CatiaSourceHint, CatiaStartModel } from '@shared/catia/types'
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

/** What a CATIA document is, from the type name reported by the status script (or its file extension). */
export type CatiaDocKind = 'part' | 'product' | 'drawing' | 'other'
export function catiaDocKind(doc: { name: string; type: string } | undefined | null): CatiaDocKind | null {
  if (!doc) return null
  const t = doc.type.toLowerCase()
  const n = doc.name.toLowerCase()
  if (t.includes('drawing') || n.endsWith('.catdrawing')) return 'drawing'
  if (t.includes('part') || n.endsWith('.catpart')) return 'part'
  if (t.includes('product') || n.endsWith('.catproduct')) return 'product'
  return 'other'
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
  /** Drawing start models (.CATDrawing) of the program, from the start-model catalogue (V5). */
  templates: CatiaStartModel[]
  setTemplates(list: CatiaStartModel[]): void
  /** Use a drawing start model in CATIA: it brings frame, title block and notes (CIMA draws none of them). */
  useTemplate: boolean
  setUseTemplate(on: boolean): void
  /** Chosen start model (path); empty = the first one listed. */
  template: string
  setTemplate(path: string): void
  /** Path of the start model that the next CATIA drawing will use ('' = none: CIMA frame, title block, notes). */
  effectiveTemplate(): string
  /** Run CATIA "Generate dimensions" when creating the drawing. */
  catiaDimensions: boolean
  setCatiaDimensions(on: boolean): void
  /** Creates the native drawing in CATIA (from the active part or product, see CatiaSourceHint). */
  createInCatia(): Promise<void>
  /** Creates the 3D annotations (FTA) on the CATIA part. */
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

/** Local preferences of the CATIA drawing (per machine, not per project). */
const PREF_KEY = 'cima.drawing.catia'
function loadPrefs(): { useTemplate: boolean; template: string } {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}') as { useTemplate?: unknown; template?: unknown }
    return { useTemplate: p.useTemplate !== false, template: typeof p.template === 'string' ? p.template : '' }
  } catch {
    return { useTemplate: true, template: '' }
  }
}
function savePrefs(p: { useTemplate: boolean; template: string }): void {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(p))
  } catch {
    /* storage not available: keep it for this session only */
  }
}

/** Names the 3D document can have in CATIA: the part CIMA sent (start model name, part names), the model name. */
export function sourceNames(geometry: DrawingGeometry | null): CatiaSourceHint {
  const { model } = useModel.getState()
  const catia = useCatia.getState()
  const clean = (s: string) => s.normalize('NFC').replace(/[\\/:*?"<>|.!]/g, '_').trim()
  const raw = [
    catia.origin?.documentName ?? '',
    catia.startModelName,
    geometry?.name ?? '',
    ...(model?.parts.map((p) => p.name) ?? []),
    model?.name ?? '',
  ]
  const names: string[] = []
  for (const n of raw) {
    if (!n?.trim()) continue
    for (const v of [n.trim(), clean(n)]) if (!names.includes(v)) names.push(v)
  }
  return { names }
}

const prefs = loadPrefs()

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

  templates: [],
  setTemplates(list) {
    set({ templates: list })
  },
  useTemplate: prefs.useTemplate,
  setUseTemplate(on) {
    set({ useTemplate: on })
    savePrefs({ useTemplate: on, template: get().template })
  },
  template: prefs.template,
  setTemplate(path) {
    set({ template: path })
    savePrefs({ useTemplate: get().useTemplate, template: path })
  },
  effectiveTemplate() {
    const { useTemplate, templates, template } = get()
    if (!useTemplate || !templates.length) return ''
    return templates.find((t) => t.path === template)?.path ?? templates[0]!.path
  },
  catiaDimensions: true,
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
    // The 3D document comes from the CATIA session: read it again so the log and the tab show the current one.
    await useCatia.getState().refresh()
    const catia = useCatia.getState()
    const target = catia.status?.target ?? 'v5'
    const template = target === 'v5' ? get().effectiveTemplate() : ''
    await catia.runJob(
      `Creando el plano en CATIA (${sheet.layout.format}, ${sheet.layout.title.scaleText}${template ? ', con modelo de inicio' : ''})…`,
      'Plano creado en CATIA.',
      (jobId) =>
        cima.catia.createDrawing({
          jobId,
          target,
          layout: sheet.layout,
          template: template || undefined,
          generateDimensions: get().catiaDimensions,
          source: sourceNames(get().geometry),
        }),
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
    await useCatia.getState().refresh()
    const catia = useCatia.getState()
    const target = catia.status?.target ?? 'v5'
    // Annotation views follow the drawing: main view first, then the other principal views.
    const viewNormals = sheet.layout.views
      .filter((v) => v.id === 'front' || v.id === 'top' || v.id === 'side')
      .map((v): [number, number, number] => [
        v.H[1] * v.V[2] - v.H[2] * v.V[1],
        v.H[2] * v.V[0] - v.H[0] * v.V[2],
        v.H[0] * v.V[1] - v.H[1] * v.V[0],
      ])
    await catia.runJob('Creando anotaciones 3D (FTA) en la pieza de CATIA…', 'Anotaciones 3D creadas en CATIA.', (jobId) =>
      cima.catia.createAnnotations({
        jobId,
        target,
        annotations: geometry.annotations,
        notes: sheet.layout.notes,
        bbox: geometry.bbox,
        viewNormals,
        source: sourceNames(geometry),
      }),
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
