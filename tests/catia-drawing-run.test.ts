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
import { parseLine } from '../src/main/catia/runner'
import type { CatiaScriptEvent } from '../src/shared/catia/types'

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

function layoutOf(id: string, patch: Partial<DrawingOptions> = {}) {
  const model = EXAMPLES.find((e) => e.id === id)!.model
  const opt = normalizeDrawingOptions(patch)
  const geom = computeDrawingGeometry(model, buildModel(model), opt)
  return { geom, layout: composeDrawing(geom, opt, { date: '2026-12-01' }).layout }
}

describe.skipIf(!isWin)('CATIA drawing script against the mock', () => {
  it('part drawing: four views, callouts, frame and title block, generated dimensions', () => {
    const { layout } = layoutOf('flange')
    const vbs = generateDrawingScript({ target: 'v5', layout, generateDimensions: true })
    expect(vbs).toContain('DefineFrontView')
    expect(vbs).toContain('DefineIsometricView')
    const { report, out, events } = runWithMock('drw-flange', vbs)
    expect(report.problems, out).toEqual([])
    expect(report.views).toBe(4)
    expect(report.leaders).toBe(layout.callouts.length)
    expect(report.lines2d).toBeGreaterThan(10)
    expect(report.genDims).toBe(1)
    const views = events.filter((e) => e.t === 'feature' && e.status === 'ok')
    expect(views.length, out).toBeGreaterThanOrEqual(4)
    expect(events.filter((e) => e.t === 'log' && e.level === 'error'), out).toEqual([])
    expect(events.find((e) => e.t === 'end'), out).toMatchObject({ ok: true })
  }, 60_000)

  it('section view after its parent and a parts list for assemblies', () => {
    const sec = layoutOf('flange', { sections: [{ view: 'front', label: 'A' }] }).layout
    const r1 = runWithMock('drw-section', generateDrawingScript({ target: 'v5', layout: sec, generateDimensions: false }))
    expect(r1.report.problems, r1.out).toEqual([])
    expect(r1.report.genDims).toBe(0)
    const asm = layoutOf('assembly').layout
    const r2 = runWithMock('drw-assembly', generateDrawingScript({ target: 'v5', layout: asm, generateDimensions: false }))
    expect(r2.report.problems, r2.out).toEqual([])
    expect(r2.report.tables).toBe(1)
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

  it('with a drawing template: no frame or title block drawn by CIMA', () => {
    const { layout } = layoutOf('bracket')
    const vbs = generateDrawingScript({ target: 'v5', layout, template: 'C:\\plantillas\\A3.CATDrawing', generateDimensions: false })
    expect(vbs).toContain('Documents.NewFrom("C:\\plantillas\\A3.CATDrawing")')
    expect(vbs).not.toContain('CimaBgLine f2')
  })
})

describe.skipIf(!isWin)('CATIA 3D annotation (FTA) script against the mock', () => {
  it('creates the annotation set, hole diameters and callouts on a part', () => {
    const { geom } = layoutOf('flange')
    const vbs = generateAnnotationScript({ target: 'v5', annotations: geom.annotations, notes: ['Cotas en mm.'] })
    expect(vbs).toContain('CimaFtaDiameter')
    const hole = geom.annotations.find((a) => a.kind === 'hole')!
    const radius = hole.kind === 'hole' ? hole.diameter / 2 : 0
    // The mock's topology search returns cylinders of the hole radius: the diameter path runs for real.
    const { report, out, events } = runWithMock('fta-flange', vbs, `MockSetFaceRadius ${radius}\r\n`)
    expect(report.problems, out).toEqual([])
    expect(report.ftaDims, out).toBeGreaterThan(0)
    expect(events.filter((e) => e.t === 'log' && e.level === 'error'), out).toEqual([])
    const dia = events.find((e) => e.t === 'feature' && e.feature === `${hole.id}_dia`)
    expect(dia, out).toMatchObject({ status: 'ok' })
  }, 60_000)

  it('without matching faces every annotation is reported as skipped, not as an error', () => {
    const { geom } = layoutOf('bracket')
    const { report, out, events } = runWithMock('fta-bracket', generateAnnotationScript({ target: 'v5', annotations: geom.annotations, notes: [] }))
    expect(report.problems, out).toEqual([])
    const feats = events.filter((e) => e.t === 'feature')
    expect(feats.length, out).toBeGreaterThan(0)
    expect(feats.every((e) => e.t === 'feature' && e.status === 'skipped'), out).toBe(true)
  }, 60_000)
})
