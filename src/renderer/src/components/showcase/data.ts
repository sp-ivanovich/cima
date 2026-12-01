/**
 * Data of the showcase, loaded lazily the first time the help opens and cached for the session:
 * meshes of the example models (kernel.preview, which does not touch the build cache of the user's model) and
 * the real 2D drawing of the bracket (kernel.drawing + composeDrawing).
 */
import { composeDrawing } from '@shared/drawing/compose'
import { normalizeDrawingOptions, type DrawingLayout } from '@shared/drawing/types'
import { kernel } from '../../kernel/client'
import type { BuildResponse } from '../../kernel/protocol'
import { exampleModel, type ExampleId } from './cards'

const previews = new Map<ExampleId, Promise<BuildResponse>>()

/** Meshes of an example model, built once per session. A failed load is retried the next time. */
export function loadPreview(id: ExampleId): Promise<BuildResponse> {
  let p = previews.get(id)
  if (!p) {
    p = kernel.preview(exampleModel(id))
    previews.set(id, p)
    p.catch(() => previews.delete(id))
  }
  return p
}

export interface SheetData {
  svg: string
  layout: DrawingLayout
}

let sheet: Promise<SheetData> | null = null

/** The real drawing sheet of the bracket example (computed once; it reuses the worker's build cache). */
export function loadSheet(): Promise<SheetData> {
  if (!sheet) {
    const p = (async () => {
      const opt = normalizeDrawingOptions({})
      const geom = await kernel.drawing(exampleModel('bracket'), {}, opt)
      const { svg, layout } = composeDrawing(geom, opt, { date: new Date().toISOString().slice(0, 10) })
      return { svg, layout }
    })()
    sheet = p
    p.catch(() => {
      if (sheet === p) sheet = null
    })
  }
  return sheet
}
