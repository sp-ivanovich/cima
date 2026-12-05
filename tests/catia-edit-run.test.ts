/**
 * Changes to an existing CATIA part (model with base "reference"), run end to end under cscript against the
 * JScript CATIA mock: they go into the named open part (no new document, no CIMA parameters), the record of
 * the session is stored in the part, and applying the same session again replaces its previous changes.
 */
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { generateScript } from '../src/main/catia/generator'
import { parseLine } from '../src/main/catia/runner'
import { CadModelSchema } from '../src/shared/model/schema'
import type { CatiaScriptEvent, CatiaScriptOptions } from '../src/shared/catia/types'

const isWin = process.platform === 'win32'
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cima-edit-'))
const mockJs = fs.readFileSync(path.resolve('tests/fixtures/mock-catia.js'), 'utf8')

interface Report {
  problems: string[]
  features: number
  params: number
  formulas: number
  saved: number
  deleted: number
  docsAdded: number
  setsAdded: number
  planesIn: Record<string, number>
}

function runWithMock(name: string, vbs: string, before = '') {
  const patched = vbs
    .replace('Set G_APP = GetObject(, "CATIA.Application")', 'Set G_APP = MockCATIA()')
    .replace(/CimaRun\r\nIf CIMA_ERRORS > 0 Then WScript\.Quit 1/, `${before}CimaRun\r\nMockReport\r\nWScript.Quit 0`)
  const wsf = `<job id="cima"><script language="JScript">\r\n${mockJs}\r\n</script><script language="VBScript">\r\n${patched}\r\n</script></job>`
  const file = path.join(tmp, `${name}.wsf`)
  fs.writeFileSync(file, Buffer.from(wsf.replace(/[^\u0000-ÿ]/g, '?'), 'latin1'))
  let out: string
  try {
    out = execFileSync('cscript.exe', ['//nologo', file], { windowsHide: true, timeout: 60000 }).toString('latin1')
  } catch (e) {
    const err = e as { stdout?: Buffer; stderr?: Buffer }
    throw new Error(`cscript failed:\n${err.stdout?.toString('latin1')}\n${err.stderr?.toString('latin1')}`)
  }
  const lines = out.split(/\r?\n/)
  const events = lines.map(parseLine).filter((e): e is CatiaScriptEvent => !!e)
  const mockLine = lines.find((l) => l.startsWith('@@MOCK@@'))
  if (!mockLine) throw new Error(`no mock report:\n${out}`)
  const report = JSON.parse(mockLine.slice(8)) as Report
  report.problems = report.problems.filter(Boolean)
  const strLine = lines.find((l) => l.startsWith('@@MOCKSTRINGS@@'))
  const strings = JSON.parse(strLine ? strLine.slice('@@MOCKSTRINGS@@'.length) : '{}') as Record<string, string>
  return { events, report, out, strings }
}

const EDIT = CadModelSchema.parse({
  schemaVersion: 1,
  name: 'PIEZA_0001',
  units: 'mm',
  kind: 'part',
  parameters: [],
  parts: [
    {
      id: 'pieza1',
      name: 'PIEZA_0001',
      base: 'reference',
      color: '#b7bfc6',
      parameters: [{ name: 'hole_d', value: 6.5, unit: 'mm', min: 3, max: 12, step: 0.1 }],
      features: [
        {
          id: 'taladro_centro',
          name: 'Taladro centro',
          type: 'hole',
          plane: { type: 'origin', base: 'ZX', offset: 0 },
          positions: [[-15.5, -1]],
          diameter: 'hole_d',
          throughAll: true,
          reverse: true,
        },
      ],
    },
  ],
})

const DOC = 'PIEZA_0001.CATPart'
const opts = (session: string, documentName = DOC): CatiaScriptOptions => ({
  target: 'v5',
  flavor: 'vbs',
  createParameters: true,
  createFormulas: true,
  applyColors: true,
  saveDirectory: 'C:\\out',
  exportStep: true,
  edit: { documentName, session },
})

describe('changes to an existing CATIA part', () => {
  it('needs a target part, and is only generated for models based on the reference', () => {
    expect(() => generateScript({ model: EDIT, overrides: {}, options: { ...opts('s'), edit: undefined } })).toThrow(/documento/)
    const vbs = generateScript({ model: EDIT, overrides: {}, options: opts('s') })
    expect(vbs).toContain(`CimaFindDocument("${DOC}")`)
    expect(vbs).toContain('CimaEditBegin "s"')
    expect(vbs).toContain('CimaEditEnd "s"')
    expect(vbs).not.toContain('CimaStoreModel G_PART')
    expect(vbs).not.toContain('Documents.Add("Part")')
    expect(vbs).not.toContain('.SaveAs')
  })
})

describe.skipIf(!isWin)('changes to an existing CATIA part against the mock', () => {
  it('appends the changes to the open part with fixed values and records the session', () => {
    const vbs = generateScript({ model: EDIT, overrides: {}, options: opts('S1') })
    const { events, report, out, strings } = runWithMock('edit-first', vbs, `MockOpenPart "${DOC}", "", ""\r\n`)
    expect(report.problems, out).toEqual([])
    expect(events.find((e) => e.t === 'part' && e.status !== 'start'), out).toMatchObject({ status: 'ok' })
    expect(events.find((e) => e.t === 'feature' && e.feature === 'taladro_centro'), out).toMatchObject({ status: 'ok' })
    // Nothing of the user's part is touched: no CIMA parameters, formulas, colours, documents or saves.
    expect(report.params, out).toBe(0)
    expect(report.formulas, out).toBe(0)
    expect(report.docsAdded, out).toBe(0)
    expect(report.saved, out).toBe(0)
    expect(report.deleted, out).toBe(0)
    expect(strings.CIMA_FORMAT).toBe('cima-edit-v1')
    expect(strings.CIMA_SESSION).toBe('S1')
    expect(strings.CIMA_FEATURES).toBe('Taladro centro|')
    expect(strings.CIMA_SKETCHES).toMatch(/\|$/)
    expect(strings.CIMA_CONSTR).toMatch(/^CIMA_Cambios_\d+$/)
    expect(events.find((e) => e.t === 'end'), out).toMatchObject({ ok: true })
  }, 60_000)

  it('applying the same session again replaces its previous changes', () => {
    const vbs = generateScript({ model: EDIT, overrides: {}, options: opts('S1') })
    const { events, report, out, strings } = runWithMock('edit-again', vbs, `MockOpenPart "${DOC}", "S1", "Taladro centro|"\r\n`)
    expect(report.problems, out).toEqual([])
    // Previous feature + sketch + construction set + the old record.
    expect(report.deleted, out).toBe(4)
    expect(events.some((e) => e.t === 'log' && /Sustituidos 1 cambios/.test(e.msg)), out).toBe(true)
    expect(strings.CIMA_SESSION).toBe('S1')
    expect(events.find((e) => e.t === 'end'), out).toMatchObject({ ok: true })
  }, 60_000)

  it('keeps the changes of another session and adds the new ones', () => {
    const vbs = generateScript({ model: EDIT, overrides: {}, options: opts('S2') })
    const { events, report, out, strings } = runWithMock('edit-other', vbs, `MockOpenPart "${DOC}", "S0", "Taladro viejo|"\r\n`)
    expect(report.problems, out).toEqual([])
    // Only the old record is replaced.
    expect(report.deleted, out).toBe(1)
    expect(events.some((e) => e.t === 'log' && /otra sesion/.test(e.msg)), out).toBe(true)
    expect(strings.CIMA_SESSION).toBe('S2')
  }, 60_000)

  it('puts its construction planes in the Working_Elements set of the part instead of a new set', () => {
    const model = structuredClone(EDIT)
    const hole = model.parts[0]!.features[0]!
    if (hole.type === 'hole') hole.plane = { type: 'origin', base: 'XY', offset: 5 }
    const vbs = generateScript({ model, overrides: {}, options: opts('S1') })
    const { events, report, out, strings } = runWithMock('edit-working', vbs, `MockOpenPart "${DOC}", "", "", "Working_Elements"
`)
    expect(report.problems, out).toEqual([])
    expect(report.setsAdded, out).toBe(0)
    expect(report.planesIn.Working_Elements, out).toBe(1)
    expect(events.some((e) => e.t === 'log' && /Working_Elements/.test(e.msg)), out).toBe(true)
    expect(strings.CIMA_CONSTR).toBe('')
    expect(strings.CIMA_PLANES).toBe('CIMA_Plano_1|')
  }, 60_000)

  it('without such a set it creates its own construction set', () => {
    const model = structuredClone(EDIT)
    const hole = model.parts[0]!.features[0]!
    if (hole.type === 'hole') hole.plane = { type: 'origin', base: 'XY', offset: 5 }
    const vbs = generateScript({ model, overrides: {}, options: opts('S1') })
    const { report, out, strings } = runWithMock('edit-ownset', vbs, `MockOpenPart "${DOC}", "", ""
`)
    expect(report.problems, out).toEqual([])
    expect(report.setsAdded, out).toBe(1)
    expect(strings.CIMA_CONSTR).toMatch(/^CIMA_Cambios_\d+$/)
  }, 60_000)

  it('reports a clear error when the part is not open', () => {
    const vbs = generateScript({ model: EDIT, overrides: {}, options: opts('S1') })
    const { events, report, out } = runWithMock('edit-missing', vbs)
    expect(report.problems, out).toEqual([])
    const part = events.find((e) => e.t === 'part' && e.status === 'error')
    expect(part && part.t === 'part' ? part.msg : '', out).toMatch(/No se encuentra la pieza/)
  }, 60_000)

  it('a reference from a STEP file applies the changes to the active part', () => {
    const vbs = generateScript({ model: EDIT, overrides: {}, options: opts('S1', '') })
    expect(vbs).toContain('Set doc = G_APP.ActiveDocument')
    const { events, report, out } = runWithMock('edit-active', vbs)
    expect(report.problems, out).toEqual([])
    expect(events.find((e) => e.t === 'part' && e.status !== 'start'), out).toMatchObject({ status: 'ok' })
  }, 60_000)
})
