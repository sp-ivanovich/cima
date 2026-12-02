/**
 * AI tool "set_drawing": lets the assistant customise the automatic 2D drawing and 3D annotations
 * (format, scale, views, sections, notes, general tolerance, title block). Small, separate schema so the CAD tool
 * schema does not grow (providers limit schema complexity).
 */
import { MAIN_VIEWS, SHEET_FORMATS, parseScale, type DrawingOptions, type TitleBlock } from './types'

export const DRAWING_TOOL_NAME = 'set_drawing'

export const DRAWING_TOOL_DESCRIPTION =
  'Customise the automatic 2D drawing (plano) and 3D annotations of the current model. Views, dimensions, hole ' +
  'callouts and notes are generated automatically: call this tool only for what the user asks to change (sheet ' +
  'format or scale, which side of the part the main view shows, which views, a section view, automatic detail views ' +
  'and sections, general notes, general tolerance, title block fields, projection ' +
  'method, which part of an assembly). Send only the fields to change. Do not use it to change the geometry: use ' +
  'emit_cad_model for that.'

export const DRAWING_TOOL_SCHEMA = {
  type: 'object',
  properties: {
    format: { type: 'string', enum: ['auto', ...SHEET_FORMATS], description: 'Sheet format; auto picks the smallest readable one.' },
    scale: { type: 'string', description: 'Scale such as "1:2", "2:1", "1:1" or "auto".' },
    projection: { type: 'string', enum: ['first', 'third'], description: 'first = ISO first angle (European); third = third angle.' },
    orientation: {
      type: 'string',
      enum: ['auto', ...MAIN_VIEWS],
      description: 'Side shown by the main view: front (-Y), back (+Y), left (-X), right (+X), top (+Z), bottom (-Z); auto = most informative.',
    },
    autoViews: { type: 'boolean', description: 'Automatic detail views and sections when they add information.' },
    views: {
      type: 'object',
      properties: { front: { type: 'boolean' }, top: { type: 'boolean' }, side: { type: 'boolean' }, iso: { type: 'boolean' } },
      description: 'Views to show (front, top, side, isometric).',
    },
    sections: {
      type: 'array',
      description: 'Principal views drawn as full sections ([] removes them).',
      items: {
        type: 'object',
        properties: {
          view: { type: 'string', enum: ['front', 'top', 'side'] },
          at: { type: 'number', description: 'Cutting plane position in model mm: Y for front, Z for top, X for side. Default: middle of the part.' },
          label: { type: 'string', description: 'Section letter, e.g. "A".' },
        },
        required: ['view'],
      },
    },
    addNotes: { type: 'array', items: { type: 'string' }, description: 'General notes to append (in the user language).' },
    notes: { type: 'array', items: { type: 'string' }, description: 'Replaces all custom general notes.' },
    generalTolerance: { type: 'string', description: 'General tolerance note, e.g. "ISO 2768-mK"; empty string removes it.' },
    titleBlock: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        number: { type: 'string' },
        material: { type: 'string' },
        author: { type: 'string' },
        revision: { type: 'string' },
        organization: { type: 'string' },
      },
    },
    dimensions: { type: 'boolean', description: 'Automatic dimensions and callouts on/off.' },
    hiddenLines: { type: 'boolean' },
    target: { type: 'string', description: '"model" or the id of one part of an assembly to draw.' },
  },
} as const

export type DrawingToolPatch = Partial<Omit<DrawingOptions, 'views' | 'titleBlock'>> & {
  views?: Partial<DrawingOptions['views']>
  titleBlock?: Partial<TitleBlock>
}

/** Validates the tool input into a patch for the drawing options (unknown or invalid fields are reported). */
export function parseDrawingCall(input: unknown, current: DrawingOptions): { patch: DrawingToolPatch; warnings: string[] } {
  const warnings: string[] = []
  const patch: DrawingToolPatch = {}
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  if (typeof o.format === 'string') {
    if (o.format === 'auto' || (SHEET_FORMATS as readonly string[]).includes(o.format)) patch.format = o.format as DrawingOptions['format']
    else warnings.push(`format "${o.format}" ignored`)
  }
  if (typeof o.scale === 'string' || typeof o.scale === 'number') {
    if (o.scale === 'auto') patch.scale = 'auto'
    else {
      const s = typeof o.scale === 'number' ? o.scale : parseScale(o.scale)
      if (s && s > 0) patch.scale = s
      else warnings.push(`scale "${String(o.scale)}" ignored`)
    }
  }
  if (o.projection === 'first' || o.projection === 'third') patch.projection = o.projection
  if (typeof o.orientation === 'string') {
    if (o.orientation === 'auto' || (MAIN_VIEWS as readonly string[]).includes(o.orientation)) patch.orientation = o.orientation as DrawingOptions['orientation']
    else warnings.push(`orientation "${o.orientation}" ignored`)
  }
  if (typeof o.autoViews === 'boolean') patch.autoViews = o.autoViews
  if (o.views && typeof o.views === 'object') {
    const v = o.views as Record<string, unknown>
    patch.views = {}
    for (const k of ['front', 'top', 'side', 'iso'] as const) if (typeof v[k] === 'boolean') patch.views[k] = v[k] as boolean
  }
  if (Array.isArray(o.sections)) {
    patch.sections = o.sections
      .filter((s): s is Record<string, unknown> => !!s && typeof s === 'object')
      .filter((s) => s.view === 'front' || s.view === 'top' || s.view === 'side')
      .map((s, i) => ({
        view: s.view as 'front' | 'top' | 'side',
        at: typeof s.at === 'number' && Number.isFinite(s.at) ? s.at : undefined,
        label: typeof s.label === 'string' && s.label.trim() ? s.label.trim().slice(0, 2).toUpperCase() : String.fromCharCode(65 + i),
      }))
  }
  const strings = (x: unknown) => (Array.isArray(x) ? x.filter((n): n is string => typeof n === 'string' && !!n.trim()).map((n) => n.trim()) : null)
  const replace = strings(o.notes)
  const add = strings(o.addNotes)
  if (replace || add) patch.notes = [...(replace ?? current.notes), ...(add ?? [])]
  if (typeof o.generalTolerance === 'string') patch.generalTolerance = o.generalTolerance.trim()
  if (o.titleBlock && typeof o.titleBlock === 'object') {
    const t = o.titleBlock as Record<string, unknown>
    patch.titleBlock = {}
    for (const k of ['title', 'number', 'material', 'author', 'revision', 'organization'] as const) if (typeof t[k] === 'string') patch.titleBlock[k] = t[k] as string
  }
  if (typeof o.dimensions === 'boolean') patch.dimensions = o.dimensions
  if (typeof o.hiddenLines === 'boolean') patch.hiddenLines = o.hiddenLines
  if (typeof o.target === 'string' && o.target.trim()) patch.target = o.target.trim()
  return { patch, warnings }
}

/** Non-default drawing options, as compact JSON for the assistant (null when everything is automatic). */
export function drawingContext(o: DrawingOptions, defaults: DrawingOptions): string | null {
  const diff: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(o)) {
    if (JSON.stringify(v) !== JSON.stringify((defaults as unknown as Record<string, unknown>)[k])) diff[k] = v
  }
  return Object.keys(diff).length ? JSON.stringify(diff) : null
}
