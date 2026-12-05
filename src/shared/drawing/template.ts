/**
 * Title block of a CATIA drawing start model (template): the texts of the background view of its first sheet, as
 * read by the template-reading script (free texts, table cells and the texts of 2D components / dittos), and how
 * CIMA fills them.
 *
 * CIMA's own data (title, drawing number, material, scale, date, author, format, sheet, projection, general
 * tolerance, revision, organization) is matched to the fields of the template:
 *  - by the name of a text ("TITLE", "TB_SCALE", "Escala_valor"...);
 *  - by label proximity: a text that reads like a label ("ESCALA", "SCALE", "ÉCHELLE", "Nº de plano"...) gives its
 *    value to the nearest text to its right or below it, a table cell to the cell on its right or below it, and a
 *    "LABEL:" text with nothing after the colon is completed in place.
 * Labels are recognised in Spanish, English and French. The user can change any field; the fields whose final
 * value equals the template's own text are not written.
 */
import type { DrawingLayout } from './types'

export type TemplateFieldKind = 'text' | 'cell' | 'ditto'

/** A text of the title block of a drawing start model (background view of its active sheet). */
export interface TemplateField {
  /** Stable key (see templateFieldKey). */
  key: string
  kind: TemplateFieldKind
  /** Free text, or text of a ditto's reference: 1-based index and name. */
  index?: number
  name?: string
  /** Table cell: 1-based table index, row and column. */
  table?: number
  row?: number
  col?: number
  /** Ditto (2D component): 1-based index and name of the component. */
  component?: number
  componentName?: string
  /** True when the ditto text is modifiable in the instance (written there instead of in the reference). */
  modifiable?: boolean
  /** Another text has the same name: this one is found by its index. */
  byIndex?: boolean
  /** Text as found in the template. */
  text: string
  /** Position on the sheet (mm) of free texts and ditto texts, when CATIA reports it. */
  x?: number
  y?: number
}

export interface TemplateTable {
  index: number
  rows: number
  cols: number
}

/** What the template-reading script found. */
export interface TemplateReadResult {
  ok: boolean
  /** Path of the start model that was read. */
  template: string
  fields: TemplateField[]
  tables: TemplateTable[]
  /** Number of 2D components (dittos) of the background view. */
  components?: number
  error?: string
  warnings?: string[]
}

/** A value to write into a field of the new drawing. */
export interface TemplateWrite {
  field: Omit<TemplateField, 'text' | 'x' | 'y'>
  /** Short description for the log ("ESCALA", "Tabla 1 (2, 3)"). */
  label: string
  value: string
}

/** CIMA's data for a title block. */
export type TitleSlot =
  | 'title'
  | 'number'
  | 'material'
  | 'scale'
  | 'date'
  | 'author'
  | 'format'
  | 'sheet'
  | 'projection'
  | 'tolerance'
  | 'revision'
  | 'organization'

export type TitleData = Partial<Record<TitleSlot, string>>

export const TITLE_SLOT_LABEL: Record<TitleSlot, string> = {
  title: 'Título',
  number: 'Nº de plano',
  material: 'Material',
  scale: 'Escala',
  date: 'Fecha',
  author: 'Autor',
  format: 'Formato',
  sheet: 'Hoja',
  projection: 'Proyección',
  tolerance: 'Tolerancia general',
  revision: 'Revisión',
  organization: 'Organización',
}

export function templateFieldKey(f: Pick<TemplateField, 'kind' | 'index' | 'name' | 'table' | 'row' | 'col' | 'component' | 'componentName'>): string {
  if (f.kind === 'cell') return `c:${f.table}:${f.row}:${f.col}`
  const id = f.name ? f.name : `#${f.index ?? 0}`
  if (f.kind === 'ditto') return `d:${f.componentName || `#${f.component ?? 0}`}:${id}`
  return `t:${id}`
}

/** Lower case, no accents, separators as spaces. */
export function normalizeLabel(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[º°ª]/g, ' no ')
    .replace(/[_.\-/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Label texts of every slot (normalized, whole label), Spanish / English / French. Order matters. */
const LABELS: Array<[TitleSlot, RegExp]> = [
  ['format', /^(formato|format|size|sheet size|tamano|taille|format de feuille)$/],
  ['number', /^((n|no|num|numero|number|nr|ref|referencia|reference)( no)? ?(de |du |of )?(plano|dibujo|drawing|dwg|plan|dessin|pieza|part|documento|document)|(drawing|dwg|part|document|doc) ?(no|nr|n|number|num|numero)|plano|referencia|reference|n de plan|numero de plan|part number|n plano)$/],
  ['title', /^(titulo|title|titre|denominacion|designation|description|descripcion|nombre|nombre de (la )?pieza|part name|nom|libelle|intitule)$/],
  ['material', /^(material|materials|materiales|matiere|materiau|mat|material de la pieza)$/],
  ['scale', /^(escala|scale|echelle|esc)$/],
  ['date', /^(fecha|date|data|fecha de creacion|date de creation|creation date)$/],
  ['author', /^(autor|author|auteur|dibujado|dibujado por|drawn|drawn by|dessine|dessine par|dessinateur|delineante|disenado|disenado por|designed|designed by|creado por|created by|dib|dibujante|draftsman|redacteur)$/],
  ['sheet', /^(hoja|sheet|feuille|folio|planche|hoja no|sheet no|n de hoja|page)$/],
  ['projection', /^(proyeccion|projection|metodo de proyeccion|projection method|methode de projection|sistema de representacion)$/],
  ['tolerance', /^(tolerancia|tolerancias|tolerance|tolerances|tolerancia general|tolerancias generales|general tolerance|general tolerances|tolerances generales)$/],
  ['revision', /^(rev|revision|revisiones|indice|ind|issue|edicion|edition|version)$/],
  ['organization', /^(organizacion|empresa|company|societe|organisation|organization|compania|entreprise)$/],
]

/** Keywords of the text names that hold a slot's value (tokens of the normalized name). */
const NAME_WORDS: Array<[TitleSlot, string[]]> = [
  ['format', ['format', 'formato', 'size', 'papersize']],
  ['number', ['number', 'numero', 'partnumber', 'drawingnumber', 'dwgno', 'dwg', 'nplano', 'numplano', 'reference', 'referencia', 'ref']],
  ['title', ['title', 'titulo', 'titre', 'designation', 'denominacion', 'description', 'descripcion']],
  ['material', ['material', 'materiau', 'matiere']],
  ['scale', ['scale', 'escala', 'echelle']],
  ['date', ['date', 'fecha']],
  ['author', ['author', 'autor', 'auteur', 'drawn', 'drawnby', 'dibujado', 'designer', 'dessinateur', 'delineante']],
  ['sheet', ['sheet', 'hoja', 'feuille', 'folio']],
  ['projection', ['projection', 'proyeccion']],
  ['tolerance', ['tolerance', 'tolerancia', 'tol']],
  ['revision', ['revision', 'rev', 'indice', 'issue']],
  ['organization', ['company', 'empresa', 'organization', 'organizacion', 'societe', 'organisation']],
]

/** Slot of a label text ("ESCALA", "Scale:", "Nº DE PLANO"), or null. */
export function labelSlot(text: string): TitleSlot | null {
  const t = normalizeLabel(text).replace(/:$/, '').trim()
  if (!t || t.length > 40) return null
  for (const [slot, re] of LABELS) if (re.test(t)) return slot
  return null
}

/** Slot whose value a text holds by its name ("TITLE", "TB_SCALE"), or null. */
export function nameSlot(name: string | undefined): TitleSlot | null {
  if (!name) return null
  // Names that say they are labels are not values.
  const n = normalizeLabel(name.replace(/([a-z])([A-Z])/g, '$1 $2'))
  const tokens = n.split(' ').filter(Boolean)
  if (tokens.some((t) => ['label', 'lbl', 'etiqueta', 'caption', 'legend'].includes(t)) && !tokens.includes('value')) return null
  const joined = tokens.join('')
  for (const [slot, words] of NAME_WORDS) {
    if (tokens.some((t) => words.includes(t)) || words.some((w) => w.length >= 6 && joined.includes(w))) return slot
  }
  return null
}

/** "LABEL:" with nothing (or a placeholder) after the colon: the slot, to be completed in place. */
function inlineLabel(text: string): { slot: TitleSlot; label: string } | null {
  const m = /^(.{1,40}?):\s*([-_.·*x]*)\s*$/i.exec(text.trim())
  if (!m) return null
  const slot = labelSlot(m[1]!)
  return slot ? { slot, label: m[1]!.trim() } : null
}

export interface AutoValue {
  slot: TitleSlot
  value: string
  /** How the field was matched: by its name, next to a label, or a "LABEL:" completed in place. */
  via: 'name' | 'label' | 'inline'
}

/**
 * CIMA values for the fields of a template, by field key. Fields that are labels are never overwritten; each slot
 * fills at most one field per kind of match (the name match first).
 */
export function autoFill(fields: TemplateField[], data: TitleData): Record<string, AutoValue> {
  const out: Record<string, AutoValue> = {}
  const has = (slot: TitleSlot) => typeof data[slot] === 'string' && data[slot]!.trim() !== ''
  const isLabel = (f: TemplateField) => labelSlot(f.text) !== null || inlineLabel(f.text) !== null
  const used = new Set<TitleSlot>()
  // 1. By name.
  for (const f of fields) {
    if (f.kind === 'cell' || isLabel(f)) continue
    const slot = nameSlot(f.name)
    if (!slot || !has(slot) || used.has(slot)) continue
    out[f.key] = { slot, value: data[slot]!, via: 'name' }
    used.add(slot)
  }
  // 2. "LABEL:" completed in place.
  for (const f of fields) {
    if (out[f.key]) continue
    const il = inlineLabel(f.text)
    if (!il || !has(il.slot) || used.has(il.slot)) continue
    out[f.key] = { slot: il.slot, value: `${il.label}: ${data[il.slot]}`, via: 'inline' }
    used.add(il.slot)
  }
  // 3. Table cells: right of the label, else below it.
  const cell = (t: number, r: number, c: number) => fields.find((f) => f.kind === 'cell' && f.table === t && f.row === r && f.col === c)
  for (const f of fields) {
    if (f.kind !== 'cell') continue
    const slot = labelSlot(f.text)
    if (!slot || !has(slot) || used.has(slot)) continue
    const target = [cell(f.table!, f.row!, f.col! + 1), cell(f.table!, f.row! + 1, f.col!)].find((x) => x && !isLabel(x) && !out[x.key])
    if (!target) continue
    out[target.key] = { slot, value: data[slot]!, via: 'label' }
    used.add(slot)
  }
  // 4. Free and ditto texts: the nearest non-label text right of the label (same line) or below it (same column).
  const placed = fields.filter((f) => f.kind !== 'cell' && typeof f.x === 'number' && typeof f.y === 'number')
  for (const f of placed) {
    const slot = labelSlot(f.text)
    if (!slot || !has(slot) || used.has(slot)) continue
    let best: { f: TemplateField; d: number } | null = null
    for (const g of placed) {
      if (g === f || isLabel(g) || out[g.key]) continue
      const dx = g.x! - f.x!
      const dy = f.y! - g.y!
      let d: number | null = null
      if (Math.abs(dy) <= 3 && dx > 0 && dx <= 80) d = dx
      else if (dy > 0 && dy <= 14 && Math.abs(dx) <= 20) d = dy * 1.5 + Math.abs(dx)
      if (d !== null && (!best || d < best.d)) best = { f: g, d }
    }
    if (!best) continue
    out[best.f.key] = { slot, value: data[slot]!, via: 'label' }
    used.add(slot)
  }
  return out
}

/** Builds the result from the events of the template-reading script (see drawingTemplateScript). */
export function parseTemplateEvents(template: string, events: Array<Record<string, unknown>>): TemplateReadResult {
  const head = events.find((e) => e.t === 'template')
  if (!head) return { ok: false, template, fields: [], tables: [], error: 'CATIA no respondió al leer la plantilla.' }
  if (head.ok !== true) return { ok: false, template, fields: [], tables: [], error: String(head.error ?? 'No se pudo leer la plantilla.') }
  const num = (v: unknown): number | undefined => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
    if (typeof v !== 'string' || !v.trim()) return undefined
    const n = Number(v.replace(',', '.'))
    return Number.isFinite(n) ? n : undefined
  }
  const int = (v: unknown) => {
    const n = num(v)
    return n === undefined ? undefined : Math.round(n)
  }
  const str = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v))
  const fields: TemplateField[] = []
  const tables: TemplateTable[] = []
  let components: number | undefined
  for (const e of events) {
    if (e.t === 'table') tables.push({ index: int(e.index) ?? 0, rows: int(e.rows) ?? 0, cols: int(e.cols) ?? 0 })
    else if (e.t === 'components') components = int(e.count)
    else if (e.t === 'field') {
      const kind = e.kind === 'cell' ? 'cell' : e.kind === 'ditto' ? 'ditto' : 'text'
      const f: TemplateField = { key: '', kind, text: str(e.text).replace(/\r\n?/g, '\n') }
      if (kind === 'cell') {
        f.table = int(e.table)
        f.row = int(e.row)
        f.col = int(e.col)
      } else {
        f.index = int(e.index)
        f.name = str(e.name) || undefined
        f.x = num(e.x)
        f.y = num(e.y)
        if (kind === 'ditto') {
          f.component = int(e.component)
          f.componentName = str(e.componentName) || undefined
          f.modifiable = e.modifiable === true
        }
      }
      f.key = templateFieldKey(f)
      // Two texts with the same name: the later one is found by its index (key and write).
      if (fields.some((g) => g.key === f.key)) {
        f.key = `${f.key}@${f.index ?? ''}`
        f.byIndex = true
      }
      fields.push(f)
    }
  }
  const warnings: string[] = []
  if (!fields.length) warnings.push('La vista de fondo de la plantilla no tiene textos, tablas ni componentes con texto.')
  return { ok: true, template, fields, tables, components, warnings }
}

/** CIMA's title block data of a composed sheet. */
export function titleDataOf(layout: DrawingLayout, generalTolerance: string): TitleData {
  const t = layout.title
  return {
    title: t.title,
    number: t.number,
    material: t.material ?? '',
    scale: t.scaleText,
    date: t.date,
    author: t.author ?? '',
    format: layout.format,
    sheet: '1/1',
    projection: layout.projection === 'first' ? 'ISO E' : 'ISO A',
    tolerance: generalTolerance.trim(),
    revision: t.revision ?? '',
    organization: t.organization ?? '',
  }
}

/** Short description of a field for the form and the log. */
export function fieldLabel(f: TemplateField): string {
  if (f.kind === 'cell') return `Tabla ${f.table} (${f.row}, ${f.col})`
  const n = f.name || `Texto ${f.index ?? ''}`.trim()
  return f.kind === 'ditto' ? `${f.componentName || `Componente ${f.component}`} / ${n}` : n
}

/**
 * Values to write into the new drawing: the user's value, else CIMA's automatic one; nothing for the fields whose
 * final value is the template's own text.
 */
export function templateWrites(fields: TemplateField[], auto: Record<string, AutoValue>, user: Record<string, string>): TemplateWrite[] {
  const out: TemplateWrite[] = []
  for (const f of fields) {
    const v = user[f.key] ?? auto[f.key]?.value
    if (v === undefined || v === f.text) continue
    const { text: _t, x: _x, y: _y, ...field } = f
    out.push({ field, label: fieldLabel(f), value: v })
  }
  return out
}
