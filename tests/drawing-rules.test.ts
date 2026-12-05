/**
 * Dimensioning rules of the automatic drawing (UNE 1-039 / ISO 129) checked on every built-in example and on the
 * fixtures: dimensions outside the part, rounded ends dimensioned to their centre, step chains, hidden lines dashed,
 * 3D viewer dimensions outside the part.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import opencascade from 'replicad-opencascadejs'
import { setOC } from 'replicad'
import { buildModel } from '../src/kernel/builder'
import { computeDrawingGeometry } from '../src/kernel/drawing'
import { composeDrawing } from '../src/shared/drawing/compose'
import { deriveAnnotations } from '../src/shared/drawing/annotate'
import { viewerAnnotations } from '../src/shared/drawing/viewer-annotations'
import { DEFAULT_DRAWING_OPTIONS, normalizeDrawingOptions, type DrawingOptions } from '../src/shared/drawing/types'
import { resolveModelParameters } from '../src/shared/model/evaluate'
import { EXAMPLES } from '../src/shared/model/examples'
import type { CadModel } from '../src/shared/model/schema'

beforeAll(async () => {
  const wasm = path.resolve('node_modules/replicad-opencascadejs/dist/replicad_single.wasm')
  const OC = await (opencascade as unknown as (o: object) => Promise<unknown>)({ locateFile: () => wasm })
  setOC(OC as Parameters<typeof setOC>[0])
}, 60_000)

const fixture = (name: string) => JSON.parse(fs.readFileSync(path.resolve('tests/fixtures', name), 'utf8')) as CadModel
/** Formed sheet-metal angle (fixture of the first round of tests on CATIA). */
const SHEET_METAL = fixture('angulo-chapa.json')
/** Base plate with a lug: rounded end R20 with a Ø16 hole at its centre (Z = 60), base 10 thick. */
const LUG = fixture('orejeta.json')
/** Plate 80 x 50 x 20 with two blind Ø8 holes from the top: only hidden lines show them in the front view. */
const BLIND: CadModel = {
  schemaVersion: 1,
  name: 'Placa_ciegos',
  units: 'mm',
  kind: 'part',
  parameters: [],
  parts: [
    {
      id: 'placa',
      name: 'Placa_ciegos',
      parameters: [],
      features: [
        { id: 'base', type: 'pad', sketch: { plane: { type: 'origin', base: 'XY' }, profiles: [{ type: 'rectangle', center: [40, 25], width: 80, height: 50 }] }, length: 20 },
        { id: 'ciegos', type: 'hole', plane: { type: 'origin', base: 'XY', offset: 20 }, positions: [[20, 25], [60, 25]], diameter: 8, depth: 10 },
      ],
    },
  ],
} as unknown as CadModel

const MODELS: Array<[string, CadModel]> = [...EXAMPLES.map((e) => [e.id, e.model] as [string, CadModel]), ['angulo', SHEET_METAL], ['orejeta', LUG], ['ciegos', BLIND]]

function draw(model: CadModel, patch: Partial<DrawingOptions> = {}) {
  const opt = normalizeDrawingOptions({ ...DEFAULT_DRAWING_OPTIONS, ...patch })
  const geom = computeDrawingGeometry(model, buildModel(model), opt)
  return { geom, ...composeDrawing(geom, opt, { date: '2026-12-05' }) }
}

describe('dimensions outside the part (UNE 1-039)', () => {
  for (const [id, model] of MODELS) {
    it(`${id}: no dimension line, value or leader text over the outline of any view`, () => {
      const { geom, layout } = draw(model)
      const principal = new Set(['front', 'top', 'side'])
      for (const d of layout.dimensions) {
        if (!principal.has(d.view)) continue
        const v = geom.views.find((x) => x.id === d.view)!
        const lv = layout.views.find((x) => x.id === d.view)!
        // Only horizontal and vertical dimensions in the principal views (no dimension across the part).
        expect(['h', 'v'], `${id} ${d.view} ${d.text}`).toContain(d.orient)
        // The dimension line runs outside the view's outline box, at least 5 mm away on paper (the first
        // dimension line is 10 mm away and the value sits 1 mm above it, 3,5 mm high).
        const i = d.orient === 'h' ? 1 : 0
        const gap = Math.max(v.min[i] - d.at[i], d.at[i] - v.max[i]) * lv.scale
        expect(gap, `${id} ${d.view} ${d.text}`).toBeGreaterThanOrEqual(5 - 1e-6)
      }
      // Leader texts (hole callouts, R and Ø) sit outside the view they belong to.
      for (const c of layout.callouts) {
        if (!principal.has(c.view)) continue
        const v = geom.views.find((x) => x.id === c.view)!
        const outside = c.at[0] < v.min[0] - 1e-6 || c.at[0] > v.max[0] + 1e-6 || c.at[1] < v.min[1] - 1e-6 || c.at[1] > v.max[1] + 1e-6
        expect(outside, `${id} ${c.view} ${c.lines.join(' ')}`).toBe(true)
      }
    }, 60_000)
  }

  it('every dimension of the sheet is in the layout for CATIA, with its value as written', () => {
    for (const [id, model] of MODELS) {
      const { svg, layout } = draw(model)
      for (const d of layout.dimensions) expect(svg, `${id} ${d.text}`).toContain(`>${d.text}<`)
      if (id !== 'assembly' && id !== 'flange') expect(layout.dimensions.length, id).toBeGreaterThan(0)
    }
  }, 120_000)

  it('turned part: the diameters are dimensioned beside the view, from the side no larger step blocks', () => {
    const { layout, geom } = draw(EXAMPLES.find((e) => e.id === 'shaft')!.model)
    const dias = layout.dimensions.filter((d) => d.prefix === 'Ø')
    const rev = geom.annotations.find((a) => a.kind === 'revolved')!
    expect(rev.kind === 'revolved' && dias.length).toBe(rev.kind === 'revolved' ? rev.steps.length : -1)
    for (const d of dias) expect(d.orient).toBe('v')
  }, 60_000)
})

describe('rounded ends and step chains', () => {
  it('lug: the height goes to the centre of the rounded end, with its radius, the hole diameter and the base step', () => {
    const { geom, layout, svg } = draw(LUG)
    const arc = geom.annotations.find((a) => a.kind === 'arc')
    expect(arc).toMatchObject({ kind: 'arc', radius: 20 })
    const main = layout.views.find((v) => v.id === 'front')!
    // Vertical dimensions of the main view: base thickness 10 (chain) and 60 to the centre of the arc; never 80.
    const vert = layout.dimensions.filter((d) => d.view === 'front' && d.orient === 'v').map((d) => d.value)
    expect(vert.map((x) => Math.round(x * 100) / 100).sort((a, b) => a - b)).toEqual([10, 60])
    expect(layout.dimensions.some((d) => Math.abs(d.value - 80) < 1e-6)).toBe(false)
    // The 60 ends on the arc's centre line.
    const h60 = layout.dimensions.find((d) => d.orient === 'v' && Math.abs(d.value - 60) < 1e-6)!
    const top = Math.max(h60.a[1], h60.b[1])
    expect(top).toBeCloseTo(main.V[2]! * 60, 6)
    expect(svg).toContain('>R20<')
    expect(layout.callouts.some((c) => c.lines[0] === 'R20')).toBe(true)
    expect(layout.callouts.some((c) => c.lines[0]?.startsWith('Ø16'))).toBe(true)
    // Horizontal: lug width 40 and its position 30 (open chain), overall 100.
    const horiz = layout.dimensions.filter((d) => d.view === 'front' && d.orient === 'h').map((d) => Math.round(d.value * 100) / 100)
    expect(horiz).toEqual(expect.arrayContaining([30, 40, 100]))
    expect(horiz).not.toContain(70)
  }, 60_000)

  it('rounded corners keep the overall dimension to the flat side (no false rounded end)', () => {
    const { layout } = draw(EXAMPLES.find((e) => e.id === 'box')!.model)
    const values = layout.dimensions.map((d) => Math.round(d.value * 100) / 100)
    expect(values).toEqual(expect.arrayContaining([120, 80, 40]))
  }, 60_000)

  it('bracket: wall and base thicknesses as steps of the outline, not the walls of the holes', () => {
    const { layout } = draw(EXAMPLES.find((e) => e.id === 'bracket')!.model)
    const front = layout.dimensions.filter((d) => d.view === 'front').map((d) => Math.round(d.value * 100) / 100)
    expect(front.sort((a, b) => a - b)).toEqual([6, 6, 60, 80])
  }, 60_000)

  it('assemblies have no step chains', () => {
    const { layout } = draw(EXAMPLES.find((e) => e.id === 'assembly')!.model)
    const front = layout.dimensions.filter((d) => d.view === 'front')
    expect(front.length).toBeLessThanOrEqual(2)
    // The overall size is measured exactly at the extremes (not at a nearby point of a curve approximation).
    for (const d of front) expect(Math.round(d.value * 100) / 100).toBe(Math.round(d.value))
  }, 60_000)
})

describe('hidden lines', () => {
  it('blind holes and the bracket: hidden edges drawn dashed (ISO 128) in the orthographic views, also after the automatic main view', () => {
    for (const model of [BLIND, EXAMPLES.find((e) => e.id === 'bracket')!.model]) {
      const { geom, svg, layout } = draw(model)
      expect(layout.hiddenLines).toBe(true)
      const withHidden = geom.views.filter((v) => v.id !== 'iso' && !v.section && v.hidden.length > 0)
      expect(withHidden.length, model.name).toBeGreaterThan(0)
      expect(geom.views.find((v) => v.id === 'iso')!.hidden).toEqual([])
      expect(svg).toMatch(/<g stroke-width="[\d.]+" stroke-dasharray="[\d.]+ [\d.]+"><path d=/)
    }
    // The blind holes are only seen as hidden lines in the main (front) view.
    const blind = draw(BLIND)
    expect(blind.geom.orientation.main).toBe('front')
    const front = blind.geom.views.find((v) => v.id === 'front')!
    expect(front.section ? true : front.hidden.length > 0).toBe(true)
    // Option off: none.
    const off = draw(BLIND, { hiddenLines: false })
    expect(off.geom.views.every((v) => v.hidden.length === 0)).toBe(true)
    expect(off.layout.hiddenLines).toBe(false)
    expect(off.svg).not.toContain('stroke-dasharray="')
  }, 120_000)
})

describe('3D viewer annotations', () => {
  it('overall dimension lines lie outside the bounding box of the part', () => {
    for (const [id, model] of MODELS) {
      if (model.kind !== 'part') continue
      const built = buildModel(model)
      const bb = built.parts[0]!.shape!.boundingBox.bounds as [[number, number, number], [number, number, number]]
      const anns = deriveAnnotations(model, resolveModelParameters(model, {}), model.parts[0]!.id, bb)
      for (const a of viewerAnnotations(anns, bb)) {
        if (a.kind !== 'dim') continue
        for (const p of [a.a, a.b]) {
          // Outside the box along at least two axes (offset in both directions perpendicular to the line).
          const out = [0, 1, 2].filter((i) => p[i]! < bb[0][i]! - 1e-6 || p[i]! > bb[1][i]! + 1e-6).length
          expect(out, `${id} ${a.text}`).toBe(2)
        }
      }
    }
  }, 120_000)
})
