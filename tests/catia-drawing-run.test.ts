/**
 * Runs the generated CATIA drawing (CATDrawing) and 3D annotation (FTA) scripts end to end under cscript against
 * the JScript CATIA mock: VBScript errors, wrong argument counts, views without 3D document, sections without a
 * defined parent, bad table cells...
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import opencascade from 'replicad-opencascadejs'
import { setOC } from 'replicad'
import { buildModel } from '../src/kernel/builder'
import { computeDrawingGeometry } from '../src/kernel/drawing'
import { composeDrawing } from '../src/shared/drawing/compose'
import { normalizeDrawingOptions, type DrawingOptions } from '../src/shared/drawing/types'
import { EXAMPLES } from '../src/shared/model/examples'
import { generateAnnotationScript, generateDrawingScript } from '../src/main/catia/drawing-script'
import { drawingTemplateScript } from '../src/main/catia/aux-scripts'
import { autoFill, parseTemplateEvents, templateWrites, titleDataOf } from '../src/shared/drawing/template'
import { parseLine } from '../src/main/catia/runner'
import type { CatiaScriptEvent } from '../src/shared/catia/types'
import type { CadModel } from '../src/shared/model/schema'

const isWin = process.platform === 'win32'
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cima-drw-'))
const mockJs = fs.readFileSync(path.resolve('tests/fixtures/mock-catia.js'), 'utf8')

interface Report {
  problems: string[]
  views: number
  texts: number
  leaders: number
  lines2d: number
  tables: number
  genDims: number
  annotations: number
  ftaDims: number
  sections: number
  details: number
  ftaTexts: number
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
  return { events, report, out }
}

beforeAll(async () => {
  const wasm = path.resolve('node_modules/replicad-opencascadejs/dist/replicad_single.wasm')
  const OC = await (opencascade as unknown as (o: object) => Promise<unknown>)({ locateFile: () => wasm })
  setOC(OC as Parameters<typeof setOC>[0])
}, 60_000)

const SHEET_METAL = JSON.parse(fs.readFileSync(path.resolve('tests/fixtures/angulo-chapa.json'), 'utf8')) as CadModel

function layoutOf(id: string, patch: Partial<DrawingOptions> = {}) {
  const model = id === 'angulo' ? SHEET_METAL : EXAMPLES.find((e) => e.id === id)!.model
  const opt = normalizeDrawingOptions(patch)
  const geom = computeDrawingGeometry(model, buildModel(model), opt)
  return { geom, layout: composeDrawing(geom, opt, { date: '2026-12-01' }).layout }
}

const featureEvents = (events: CatiaScriptEvent[]) => events.filter((e): e is Extract<CatiaScriptEvent, { t: 'feature' }> => e.t === 'feature')
const logs = (events: CatiaScriptEvent[], level: string) =>
  events.filter((e): e is Extract<CatiaScriptEvent, { t: 'log' }> => e.t === 'log' && e.level === level).map((e) => e.msg)

describe.skipIf(!isWin)('CATIA drawing script against the mock', () => {
  it('part drawing: four views, callouts, frame, title block and notes, generated dimensions', () => {
    const { layout } = layoutOf('flange')
    const vbs = generateDrawingScript({ target: 'v5', layout, generateDimensions: true })
    expect(vbs).toContain('DefineFrontView')
    expect(vbs).toContain('DefineIsometricView')
    const { report, out, events } = runWithMock('drw-flange', vbs)
    expect(report.problems, out).toEqual([])
    expect(report.views).toBe(layout.views.length)
    expect(report.leaders).toBe(layout.callouts.length)
    expect(report.lines2d).toBeGreaterThan(10)
    expect(report.genDims).toBe(1)
    expect(featureEvents(events).filter((e) => e.status === 'ok').length, out).toBeGreaterThanOrEqual(4)
    expect(logs(events, 'error'), out).toEqual([])
    // The log says which 3D document the drawing comes from.
    expect(logs(events, 'info').some((m) => m.startsWith('Documento de origen:') && m.includes('documento activo')), out).toBe(true)
    expect(vbs).toContain('NOTAS')
    expect(events.find((e) => e.t === 'end'), out).toMatchObject({ ok: true })
  }, 60_000)

  it('section view: linked to the 3D document before DefineSectionView, after its parent', () => {
    const sec = layoutOf('flange', { orientation: 'front', sections: [{ view: 'front', label: 'A' }] }).layout
    const r1 = runWithMock('drw-section', generateDrawingScript({ target: 'v5', layout: sec, generateDimensions: false }))
    expect(r1.report.problems, r1.out).toEqual([])
    expect(r1.report.sections).toBe(1)
    expect(r1.report.genDims).toBe(0)
    expect(featureEvents(r1.events).every((e) => e.status === 'ok'), r1.out).toBe(true)
    const asm = layoutOf('assembly').layout
    const r2 = runWithMock('drw-assembly', generateDrawingScript({ target: 'v5', layout: asm, generateDimensions: false }))
    expect(r2.report.problems, r2.out).toEqual([])
    expect(r2.report.tables).toBe(1)
  }, 60_000)

  it('detail view of a thin sheet-metal bend: circular detail at its own scale', () => {
    const { layout } = layoutOf('angulo', { scale: 0.5 })
    const detail = layout.views.find((v) => v.detail)
    expect(detail).toBeTruthy()
    const vbs = generateDrawingScript({ target: 'v5', layout, generateDimensions: false })
    expect(vbs).toContain('"detail"')
    const { report, out, events } = runWithMock('drw-detail', vbs)
    expect(report.problems, out).toEqual([])
    expect(report.details).toBe(1)
    expect(featureEvents(events).find((e) => e.feature === detail!.id), out).toMatchObject({ status: 'ok' })
  }, 60_000)

  it('a drawing active in CATIA: the part its views show is used, and the log says so', () => {
    const { layout } = layoutOf('bracket')
    const vbs = generateDrawingScript({ target: 'v5', layout, generateDimensions: false })
    const { report, out, events } = runWithMock('drw-from-drawing', vbs, 'MockActivateDrawing\r\n')
    expect(report.problems, out).toEqual([])
    expect(logs(events, 'error'), out).toEqual([])
    expect(logs(events, 'info').some((m) => m.includes('es un plano: se usa la pieza que muestran sus vistas')), out).toBe(true)
    expect(events.find((e) => e.t === 'end'), out).toMatchObject({ ok: true })
  }, 60_000)

  it('without an active document: the CIMA part open in the session is found by name', () => {
    const { layout } = layoutOf('bracket')
    const vbs = generateDrawingScript({ target: 'v5', layout, generateDimensions: false, source: { names: ['Otra', 'Escuadra_L'] } })
    const found = runWithMock('drw-by-name', vbs, 'MockNoActiveDocument "Escuadra_L"\r\n')
    expect(found.report.problems, found.out).toEqual([])
    expect(logs(found.events, 'info').some((m) => m.includes('se usa la pieza de CIMA abierta')), found.out).toBe(true)
    // Nothing to draw: a clear error naming the active document.
    const none = runWithMock('drw-none', generateDrawingScript({ target: 'v5', layout, generateDimensions: false, source: { names: ['Otra'] } }), 'MockNoActiveDocument "Escuadra_L"\r\n')
    expect(logs(none.events, 'error').some((m) => m.includes('activa en CATIA la pieza o el producto')), none.out).toBe(true)
  }, 60_000)

  it('3DEXPERIENCE variant runs cleanly and stops with a clear message on a V5 session', () => {
    const { layout, geom } = layoutOf('bracket')
    const d = runWithMock('drw-3dx', generateDrawingScript({ target: '3dx', layout, generateDimensions: false }))
    expect(d.report.problems, d.out).toEqual([])
    expect(d.events.some((e) => e.t === 'log' && e.level === 'error'), d.out).toBe(true)
    expect(d.events.find((e) => e.t === 'end'), d.out).toBeTruthy()
    const f = runWithMock('fta-3dx', generateAnnotationScript({ target: '3dx', annotations: geom.annotations, notes: [] }))
    expect(f.report.problems, f.out).toEqual([])
    expect(f.events.find((e) => e.t === 'end'), f.out).toBeTruthy()
  }, 60_000)

  it('with a drawing start model: no frame, title block or notes drawn by CIMA', () => {
    const { layout } = layoutOf('bracket')
    const vbs = generateDrawingScript({ target: 'v5', layout, template: 'C:\\plantillas\\A3.CATDrawing', generateDimensions: false })
    expect(vbs).toContain('Documents.NewFrom("C:\\plantillas\\A3.CATDrawing")')
    expect(vbs).not.toContain('CimaBgLine f2')
    expect(vbs).not.toContain('"NOTAS"')
    expect(vbs).not.toContain('PaperSize = 13')
  })
})

interface DimReport extends Report {
  dims: number
  dimMoves: number
  dimPrefixes: number
  closed: number
  hlr: string
  dimTypes: string
  tplWrites: string
}

/** Runs an auxiliary script (no CimaRun / MockReport) against the mock and returns its events. */
function runAuxWithMock(name: string, vbs: string) {
  const patched = vbs.replace('Set app = GetObject(, "CATIA.Application")', 'Set app = MockCATIA()')
  const wsf = `<job id="cima"><script language="JScript">\r\n${mockJs}\r\n</script><script language="VBScript">\r\n${patched}\r\n</script></job>`
  const file = path.join(tmp, `${name}.wsf`)
  fs.writeFileSync(file, Buffer.from(wsf.replace(/[^\u0000-ÿ]/g, '?'), 'latin1'))
  const out = execFileSync('cscript.exe', ['//nologo', file], { windowsHide: true, timeout: 60000 }).toString('latin1')
  return { out, events: out.split(/\r?\n/).map(parseLine).filter((e) => !!e) as unknown as Array<Record<string, unknown>> }
}

describe.skipIf(!isWin)('CATIA drawing: CIMA dimensions, hidden lines and the title block of the start model', () => {
  it('every CIMA dimension becomes a CATIA dimension at its place; hidden lines on in the orthographic views only', () => {
    const { layout } = layoutOf('bracket')
    expect(layout.dimensions.length).toBeGreaterThan(5)
    const vbs = generateDrawingScript({ target: 'v5', layout, generateDimensions: false })
    expect(vbs).toContain('CimaDrwDim "front"')
    const r = runWithMock('drw-dims', vbs)
    const rep = r.report as DimReport
    expect(rep.problems, r.out).toEqual([])
    expect(rep.dims, r.out).toBe(layout.dimensions.length)
    expect(rep.dimMoves, r.out).toBe(layout.dimensions.length)
    expect(rep.genDims).toBe(0)
    // Horizontal and vertical distances between two points (catDimDistance with catDimHoriz / catDimVert).
    expect(rep.dimTypes.split(' ').every((t) => t === '0/1' || t === '0/2'), rep.dimTypes).toBe(true)
    // front (and top / side, defined as front views): hidden lines on; isometric and section: off; fillets as boundaries.
    const modes = rep.hlr.split(' ')
    expect(modes.filter((m) => m.startsWith('front:')).every((m) => m === 'front:1/1'), rep.hlr).toBe(true)
    expect(modes.filter((m) => m.startsWith('iso:') || m.startsWith('section:')).every((m) => m.endsWith(':0/1')), rep.hlr).toBe(true)
    expect(modes.some((m) => m.startsWith('section:')), rep.hlr).toBe(true)
    const feats = featureEvents(r.events).filter((e) => e.feature.startsWith('Cota '))
    expect(feats.length).toBe(layout.dimensions.length)
    expect(feats.every((e) => e.status === 'ok'), r.out).toBe(true)
    expect(logs(r.events, 'info').some((m) => m.startsWith(`Cotas de CIMA: ${layout.dimensions.length} de ${layout.dimensions.length}`)), r.out).toBe(true)
    expect(logs(r.events, 'info').some((m) => m.startsWith('Lineas ocultas activadas')), r.out).toBe(true)
    expect(r.events.find((e) => e.t === 'end'), r.out).toMatchObject({ ok: true })
    // Without hidden lines: every view off.
    const off = runWithMock('drw-dims-nohlr', generateDrawingScript({ target: 'v5', layout: layoutOf('bracket', { hiddenLines: false }).layout, generateDimensions: false }))
    expect((off.report as DimReport).hlr.split(' ').every((m) => m.includes(':0/')), (off.report as DimReport).hlr).toBe(true)
  }, 60_000)

  it('diameters keep their Ø symbol and a detail radius is a radius dimension on a construction circle', () => {
    const shaft = layoutOf('shaft').layout
    const r1 = runWithMock('drw-dims-shaft', generateDrawingScript({ target: 'v5', layout: shaft, generateDimensions: false }))
    expect(r1.report.problems, r1.out).toEqual([])
    expect((r1.report as DimReport).dimPrefixes).toBe(shaft.dimensions.filter((d) => d.prefix === 'Ø').length)
    const bend = layoutOf('angulo', { scale: 0.5 }).layout
    expect(bend.dimensions.some((d) => d.orient === 'r')).toBe(true)
    const r2 = runWithMock('drw-dims-bend', generateDrawingScript({ target: 'v5', layout: bend, generateDimensions: false }))
    expect(r2.report.problems, r2.out).toEqual([])
    expect((r2.report as DimReport).dimTypes.split(' ')).toContain('5/3')
    expect((r2.report as DimReport).dims).toBe(bend.dimensions.length)
  }, 60_000)

  it('title block: read from the start model, filled with CIMA data and the user values, each write in the log', () => {
    const tpl = 'C:\\plantillas\\A3_empresa.CATDrawing'
    const read = runAuxWithMock('tpl-read', drawingTemplateScript(tpl))
    const info = parseTemplateEvents(tpl, read.events)
    expect(info.ok, read.out).toBe(true)
    expect(read.out).toContain('"t":"done"')
    // The template is closed without saving.
    expect(info.tables).toEqual([{ index: 1, rows: 3, cols: 4 }])
    expect(info.fields.filter((f) => f.kind === 'text').map((f) => f.name)).toEqual(['Text.1', 'TITLE', 'Text.3', 'Text.4', 'Text.5'])
    expect(info.fields.filter((f) => f.kind === 'cell')).toHaveLength(12)
    expect(info.fields.find((f) => f.kind === 'ditto')).toMatchObject({ name: 'ORGANIZATION', componentName: 'Cajetin.1', modifiable: true, x: 225, y: 15 })

    const { layout } = layoutOf('bracket')
    const auto = autoFill(info.fields, titleDataOf(layout, 'ISO 2768-mK'))
    const writes = templateWrites(info.fields, auto, { 'd:Cajetin.1:ORGANIZATION': 'TALLER', 'c:1:3:4': 'B' })
    const vbs = generateDrawingScript({ target: 'v5', layout, template: tpl, templateFields: writes, generateDimensions: false })
    const r = runWithMock('drw-tpl', vbs)
    const rep = r.report as DimReport
    expect(rep.problems, r.out).toEqual([])
    const w = rep.tplWrites.split('|')
    expect(w).toContain(`t:TITLE=${layout.title.title}`)
    expect(w).toContain(`t:Text.4=${layout.title.scaleText}`)
    expect(w).toContain(`t:Text.5=Fecha: ${layout.title.date}`)
    expect(w).toContain(`c:1:1:4=${layout.title.material}`)
    expect(w).toContain(`c:1:2:2=${layout.title.number}`)
    expect(w).toContain('c:1:2:4=A3')
    expect(w).toContain('c:1:3:4=B')
    // The ditto's modifiable text is written in the instance, not in its reference.
    expect(w).toContain('m:ORGANIZATION=TALLER')
    expect(w.some((x) => x.startsWith('r:'))).toBe(false)
    const tb = featureEvents(r.events).filter((e) => e.feature.startsWith('Cajetin: '))
    expect(tb.length).toBe(writes.length)
    expect(tb.every((e) => e.status === 'ok'), r.out).toBe(true)
    // A field the template does not have is reported, not an error.
    const missing = generateDrawingScript({
      target: 'v5',
      layout,
      template: tpl,
      templateFields: [{ field: { key: 'c:5:1:1', kind: 'cell', table: 5, row: 1, col: 1 }, label: 'Tabla 5 (1, 1)', value: 'x' }],
      generateDimensions: false,
    })
    const r2 = runWithMock('drw-tpl-missing', missing)
    expect(featureEvents(r2.events).find((e) => e.feature.startsWith('Cajetin: ')), r2.out).toMatchObject({ status: 'skipped' })
    expect(r2.events.find((e) => e.t === 'end'), r2.out).toMatchObject({ ok: true })
  }, 60_000)
})

describe.skipIf(!isWin)('CATIA 3D annotation (FTA) script against the mock', () => {
  it('creates the annotation set, hole diameters and callouts (on the hole cylinder) on a part', () => {
    const { geom } = layoutOf('flange')
    const vbs = generateAnnotationScript({ target: 'v5', annotations: geom.annotations, notes: ['Cotas en mm.'], bbox: geom.bbox })
    expect(vbs).toContain('CimaFtaDiameter')
    expect(vbs).toContain('CimaFtaHoleText')
    // Overall X and Y of a disc are given by its diameter: not repeated as distances (as in the viewer).
    expect(vbs).not.toContain('Cota X')
    expect(vbs).not.toContain('Cota Y')
    const hole = geom.annotations.find((a) => a.kind === 'hole')!
    const radius = hole.kind === 'hole' ? hole.diameter / 2 : 0
    // The mock's topology search returns cylinders of the hole radius: the diameter path runs for real.
    const { report, out, events } = runWithMock('fta-flange', vbs, `MockSetFaceRadius ${radius}\r\n`)
    expect(report.problems, out).toEqual([])
    expect(report.ftaDims, out).toBeGreaterThan(0)
    expect(report.ftaTexts, out).toBeGreaterThan(0)
    expect(logs(events, 'error'), out).toEqual([])
    const dia = featureEvents(events).find((e) => e.feature.endsWith('(taladro)'))
    expect(dia, out).toMatchObject({ status: 'ok' })
    expect(featureEvents(events).find((e) => e.feature.startsWith('Llamada')), out).toMatchObject({ status: 'ok' })
  }, 60_000)

  it('without matching faces every annotation is skipped with the reason, not an error', () => {
    const { geom } = layoutOf('bracket')
    const { report, out, events } = runWithMock('fta-bracket', generateAnnotationScript({ target: 'v5', annotations: geom.annotations, notes: [], bbox: geom.bbox }))
    expect(report.problems, out).toEqual([])
    const feats = featureEvents(events)
    expect(feats.length, out).toBeGreaterThan(0)
    expect(feats.every((e) => e.status === 'skipped'), out).toBe(true)
    expect(feats.every((e) => (e.msg ?? '').startsWith('Sin apoyo:')), out).toBe(true)
    expect(feats.some((e) => (e.msg ?? '').includes('no hay cara plana en')), out).toBe(true)
  }, 60_000)

  it('annotation views follow the drawing orientation and an active drawing leads to its part', () => {
    const { geom, layout } = layoutOf('flange')
    const normals = layout.views
      .filter((v) => v.id !== 'iso' && !v.detail)
      .map((v): [number, number, number] => [v.H[1] * v.V[2] - v.H[2] * v.V[1], v.H[2] * v.V[0] - v.H[0] * v.V[2], v.H[0] * v.V[1] - v.H[1] * v.V[0]])
    const vbs = generateAnnotationScript({ target: 'v5', annotations: geom.annotations, notes: [], bbox: geom.bbox, viewNormals: normals })
    // The flange is drawn seen from above: the first annotation view is the XY plane.
    expect(geom.orientation.main).toBe('top')
    expect(vbs.indexOf('Set G_FTA_VIEWS(0) = CimaFtaView(0)')).toBeLessThan(vbs.indexOf('Set G_FTA_VIEWS(2) = CimaFtaView(2)'))
    const { report, out, events } = runWithMock('fta-from-drawing', vbs, 'MockActivateDrawing\r\n')
    expect(report.problems, out).toEqual([])
    expect(logs(events, 'info').some((m) => m.includes('es un plano')), out).toBe(true)
  }, 60_000)
})
