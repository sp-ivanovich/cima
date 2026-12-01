import { beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import opencascade from 'replicad-opencascadejs'
import { setOC } from 'replicad'
import { buildModel } from '../src/kernel/builder'
import { computeDrawingGeometry } from '../src/kernel/drawing'
import { composeDrawing } from '../src/shared/drawing/compose'
import { DEFAULT_DRAWING_OPTIONS, normalizeDrawingOptions, parseScale, scaleText, type DrawingOptions } from '../src/shared/drawing/types'
import { EXAMPLES } from '../src/shared/model/examples'

beforeAll(async () => {
  const wasm = path.resolve('node_modules/replicad-opencascadejs/dist/replicad_single.wasm')
  const OC = await (opencascade as unknown as (o: object) => Promise<unknown>)({ locateFile: () => wasm })
  setOC(OC as Parameters<typeof setOC>[0])
}, 60_000)

/** Set CIMA_DRAWINGS_OUT to a folder to keep the SVGs for visual inspection. */
const OUT = process.env.CIMA_DRAWINGS_OUT

function draw(id: string, patch: Partial<DrawingOptions> = {}) {
  const model = EXAMPLES.find((e) => e.id === id)!.model
  const opt = normalizeDrawingOptions({ ...DEFAULT_DRAWING_OPTIONS, ...patch })
  const geom = computeDrawingGeometry(model, buildModel(model), opt)
  const res = composeDrawing(geom, opt, { date: '2026-12-01' })
  if (OUT) {
    fs.mkdirSync(OUT, { recursive: true })
    const tag = Object.keys(patch).length ? `-${Object.keys(patch).join('-')}` : ''
    fs.writeFileSync(path.join(OUT, `${id}${tag}.svg`), res.svg)
  }
  return { model, geom, ...res }
}

describe('2D drawings from the model', () => {
  for (const ex of EXAMPLES) {
    it(`${ex.id}: four views, title block and a sensible format`, () => {
      const { geom, svg, layout } = draw(ex.id)
      expect(geom.warnings).toEqual([])
      expect(geom.views.map((v) => v.id)).toEqual(['front', 'top', 'side', 'iso'])
      for (const v of geom.views) expect(v.visible.length, v.id).toBeGreaterThan(0)
      expect(svg.startsWith('<svg')).toBe(true)
      expect(svg).toContain('Nº de plano')
      expect(svg).toContain(scaleText(layout.scale))
      expect(layout.views).toHaveLength(4)
      // Every view lies inside the frame.
      for (const lv of layout.views) {
        const g = geom.views.find((v) => v.id === lv.id)!
        const x0 = lv.ox + layout.scale * g.min[0]
        const x1 = lv.ox + layout.scale * g.max[0]
        const y0 = lv.oy + layout.scale * g.min[1]
        const y1 = lv.oy + layout.scale * g.max[1]
        expect(x0, lv.id).toBeGreaterThan(layout.frame[0])
        expect(x1, lv.id).toBeLessThan(layout.frame[2])
        expect(y0, lv.id).toBeGreaterThan(layout.titleRect[1])
        expect(y1, lv.id).toBeLessThan(layout.frame[3])
      }
      expect(layout.warnings).toEqual([])
    }, 60_000)
  }

  it('flange: bolt circle callout, pitch diameter and outer diameter instead of overall X/Y', () => {
    const { svg, geom, layout } = draw('flange')
    const hole = geom.annotations.find((a) => a.kind === 'hole')!
    expect(hole.kind === 'hole' && hole.pattern).toBeTruthy()
    expect(svg).toContain(`${hole.kind === 'hole' ? hole.count : 0}× Ø`)
    expect(layout.callouts.length).toBeGreaterThanOrEqual(2)
    expect(layout.notes[0]).toBe('Cotas en mm.')
  }, 60_000)

  it('bracket: hole positions and countersink callout', () => {
    const { svg } = draw('bracket')
    expect(svg).toContain('⌵ Ø')
  }, 60_000)

  it('shaft: diameters of every step and an axial chain', () => {
    const { geom, svg } = draw('shaft')
    const rev = geom.annotations.find((a) => a.kind === 'revolved')
    expect(rev).toBeTruthy()
    if (rev?.kind === 'revolved') for (const s of rev.steps) expect(svg).toContain(`Ø${String(Math.round(s.diameter * 100) / 100).replace('.', ',')}`)
  }, 60_000)

  it('assembly: parts list and no part dimensions', () => {
    const { svg, geom, layout } = draw('assembly')
    expect(geom.isAssembly).toBe(true)
    expect(geom.bom.length).toBeGreaterThan(0)
    expect(svg).toContain('Denominación')
    expect(layout.bom).toEqual(geom.bom)
  }, 60_000)

  it('section A-A: hatched cut faces and the CATIA profile in the parent view', () => {
    const { geom, svg, layout } = draw('flange', { sections: [{ view: 'front', label: 'A' }] })
    const front = geom.views.find((v) => v.id === 'front')!
    expect(front.section?.label).toBe('A')
    expect(front.hatch.length).toBeGreaterThan(0)
    expect(svg).toContain('A-A')
    const lv = layout.views.find((v) => v.id === 'front')!
    expect(lv.section?.parent).toBe('top')
    expect([0, 1]).toContain(lv.section?.side)
  }, 60_000)

  it('explicit format and scale are honoured, with a warning when they do not fit', () => {
    const { layout } = draw('assembly', { format: 'A4', scale: 5 })
    expect(layout.format).toBe('A4')
    expect(layout.scale).toBe(5)
    expect(layout.warnings.some((w) => w.includes('no caben'))).toBe(true)
  }, 60_000)

  it('third angle places the top view above the front view', () => {
    const first = draw('bracket').layout
    const third = draw('bracket', { projection: 'third' }).layout
    const y = (l: typeof first, id: string) => l.views.find((v) => v.id === id)!.oy
    expect(y(first, 'top')).toBeLessThan(y(first, 'front'))
    expect(y(third, 'top')).toBeGreaterThan(y(third, 'front'))
  }, 60_000)

  it('scale helpers', () => {
    expect(scaleText(0.5)).toBe('1:2')
    expect(scaleText(2)).toBe('2:1')
    expect(parseScale('1:5')).toBe(0.2)
    expect(parseScale('2:1')).toBe(2)
    expect(parseScale('x')).toBeNull()
  })
})
