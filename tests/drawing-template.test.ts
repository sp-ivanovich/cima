/** Title block of a CATIA drawing start model: reading the script's events, matching CIMA's data, what is written. */
import { describe, expect, it } from 'vitest'
import {
  autoFill,
  labelSlot,
  nameSlot,
  parseTemplateEvents,
  templateFieldKey,
  templateWrites,
  type TemplateField,
  type TitleData,
} from '../src/shared/drawing/template'
import { normalizeDrawingOptions } from '../src/shared/drawing/types'

const DATA: TitleData = {
  title: 'Soporte_orejeta',
  number: 'PIEZA_0001',
  material: 'Acero S275JR',
  scale: '1:2',
  date: '2026-12-05',
  author: 'usuario',
  format: 'A3',
  sheet: '1/1',
  projection: 'ISO E',
  tolerance: 'ISO 2768-mK',
  revision: '',
  organization: '',
}

function text(index: number, name: string, t: string, x: number, y: number): TemplateField {
  const f: TemplateField = { key: '', kind: 'text', index, name, text: t, x, y }
  f.key = templateFieldKey(f)
  return f
}
function cell(table: number, row: number, col: number, t: string): TemplateField {
  const f: TemplateField = { key: '', kind: 'cell', table, row, col, text: t }
  f.key = templateFieldKey(f)
  return f
}

describe('labels in Spanish, English and French', () => {
  it('recognises the usual title block labels', () => {
    expect(labelSlot('ESCALA')).toBe('scale')
    expect(labelSlot('Scale:')).toBe('scale')
    expect(labelSlot('ÉCHELLE')).toBe('scale')
    expect(labelSlot('Nº DE PLANO')).toBe('number')
    expect(labelSlot('N° de plan')).toBe('number')
    expect(labelSlot('DRAWING No.')).toBe('number')
    expect(labelSlot('Dwg No')).toBe('number')
    expect(labelSlot('TÍTULO')).toBe('title')
    expect(labelSlot('Titre')).toBe('title')
    expect(labelSlot('DESIGNATION')).toBe('title')
    expect(labelSlot('MATERIAL')).toBe('material')
    expect(labelSlot('Matière')).toBe('material')
    expect(labelSlot('FECHA')).toBe('date')
    expect(labelSlot('DIBUJADO')).toBe('author')
    expect(labelSlot('Drawn by')).toBe('author')
    expect(labelSlot('Dessiné par')).toBe('author')
    expect(labelSlot('FORMATO')).toBe('format')
    expect(labelSlot('Sheet size')).toBe('format')
    expect(labelSlot('HOJA')).toBe('sheet')
    expect(labelSlot('Feuille')).toBe('sheet')
    expect(labelSlot('PROYECCIÓN')).toBe('projection')
    expect(labelSlot('Tolerancias generales')).toBe('tolerance')
    expect(labelSlot('REV.')).toBe('revision')
    expect(labelSlot('Soporte de la bomba de agua')).toBeNull()
    expect(labelSlot('1:1')).toBeNull()
  })

  it('reads the slot of a value from the name of its text', () => {
    expect(nameSlot('TITLE')).toBe('title')
    expect(nameSlot('TB_SCALE')).toBe('scale')
    expect(nameSlot('DrawingNumber')).toBe('number')
    expect(nameSlot('Escala_valor')).toBe('scale')
    expect(nameSlot('Text.12')).toBeNull()
    expect(nameSlot('SCALE_LABEL')).toBeNull()
    expect(nameSlot(undefined)).toBeNull()
  })
})

describe('automatic values', () => {
  const fields: TemplateField[] = [
    text(1, 'Text.1', 'TITULO', 225, 46),
    text(2, 'TITLE', 'XXX', 225, 38),
    text(3, 'Text.3', 'ESCALA', 300, 20),
    text(4, 'Text.4', '-', 300, 14),
    text(5, 'Text.5', 'Fecha:', 330, 20),
    text(6, 'Text.6', 'Scale', 10, 200),
    cell(1, 1, 1, 'DIBUJADO'),
    cell(1, 1, 2, ''),
    cell(1, 1, 3, 'MATERIAL'),
    cell(1, 1, 4, ''),
    cell(1, 2, 1, 'Nº DE PLANO'),
    cell(1, 2, 2, ''),
    cell(1, 2, 3, 'REV.'),
    cell(1, 2, 4, 'A'),
    cell(2, 1, 1, 'FORMAT'),
    cell(2, 2, 1, ''),
  ]
  const auto = autoFill(fields, DATA)

  it('fills by name, by label proximity (right or below), table cells and "LABEL:" in place', () => {
    expect(auto['t:TITLE']).toMatchObject({ slot: 'title', value: 'Soporte_orejeta', via: 'name' })
    // The text below the ESCALA label.
    expect(auto['t:Text.4']).toMatchObject({ slot: 'scale', value: '1:2', via: 'label' })
    expect(auto['t:Text.5']).toMatchObject({ slot: 'date', value: 'Fecha: 2026-12-05', via: 'inline' })
    // Cells right of their label, and below it when the right one is a label.
    expect(auto['c:1:1:2']?.value).toBe('usuario')
    expect(auto['c:1:1:4']?.value).toBe('Acero S275JR')
    expect(auto['c:1:2:2']?.value).toBe('PIEZA_0001')
    expect(auto['c:2:2:1']?.value).toBe('A3')
    // Labels are never overwritten; an empty CIMA value (revision) fills nothing; a lone label far from any value
    // fills nothing either.
    for (const k of ['t:Text.1', 't:Text.3', 'c:1:1:1', 'c:1:2:3', 'c:1:2:4', 't:Text.6']) expect(auto[k], k).toBeUndefined()
  })

  it('writes the user value, else the automatic one, and nothing that equals the template text', () => {
    const user = { 'c:1:2:4': 'B', 't:Text.4': '-' }
    const w = templateWrites(fields, auto, user)
    const byKey = Object.fromEntries(w.map((x) => [x.field.kind === 'cell' ? `c:${x.field.table}:${x.field.row}:${x.field.col}` : `t:${x.field.name}`, x.value]))
    expect(byKey['c:1:2:4']).toBe('B')
    // Back to the template's own text: not written.
    expect(byKey['t:Text.4']).toBeUndefined()
    expect(byKey['t:TITLE']).toBe('Soporte_orejeta')
    expect(byKey['t:Text.1']).toBeUndefined()
    expect(w.every((x) => !('text' in x.field))).toBe(true)
  })

  it('templates without tables, components or names still work', () => {
    const only = [text(1, '', 'Échelle', 100, 30), text(2, '', '', 100, 24)]
    const a = autoFill(only, DATA)
    expect(a[only[1]!.key]?.value).toBe('1:2')
    expect(autoFill([], DATA)).toEqual({})
  })
})

describe('reading the template (script events)', () => {
  it('builds the fields, tables and components, with keys for every kind', () => {
    const r = parseTemplateEvents('C:\\plantillas\\A3.CATDrawing', [
      { t: 'template', ok: true, sheet: 'Hoja.1' },
      { t: 'field', kind: 'text', index: 1, name: 'TITLE', text: 'XXX', x: '225.5', y: '38' },
      { t: 'field', kind: 'text', index: 2, name: 'TITLE', text: 'YYY', x: '', y: '' },
      { t: 'table', index: 1, rows: 1, cols: 2 },
      { t: 'field', kind: 'cell', table: 1, row: 1, col: 1, text: 'ESCALA' },
      { t: 'field', kind: 'cell', table: 1, row: 1, col: 2, text: '' },
      { t: 'components', count: 1 },
      { t: 'field', kind: 'ditto', component: 1, componentName: 'Cajetin.1', index: 1, name: 'ORGANIZATION', text: 'EMPRESA', x: '225', y: '15', modifiable: true },
      { t: 'done' },
    ])
    expect(r.ok).toBe(true)
    expect(r.fields.map((f) => f.key)).toEqual(['t:TITLE', 't:TITLE@2', 'c:1:1:1', 'c:1:1:2', 'd:Cajetin.1:ORGANIZATION'])
    expect(r.fields[0]).toMatchObject({ x: 225.5, y: 38 })
    expect(r.fields[1]).toMatchObject({ byIndex: true, x: undefined })
    expect(r.fields[4]).toMatchObject({ kind: 'ditto', modifiable: true, component: 1 })
    expect(r.tables).toEqual([{ index: 1, rows: 1, cols: 2 }])
    expect(r.components).toBe(1)
    expect(parseTemplateEvents('x', [{ t: 'template', ok: false, error: 'no' }])).toMatchObject({ ok: false, error: 'no' })
    expect(parseTemplateEvents('x', [])).toMatchObject({ ok: false })
  })

  it('the user values are kept with the drawing options of the project', () => {
    expect(normalizeDrawingOptions({ templateFields: { 't:TITLE': 'A', bad: 3 as unknown as string } }).templateFields).toEqual({ 't:TITLE': 'A' })
    expect(normalizeDrawingOptions({}).templateFields).toEqual({})
  })
})
