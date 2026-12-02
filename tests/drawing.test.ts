import { beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import opencascade from 'replicad-opencascadejs'
import { setOC } from 'replicad'
import { buildModel } from '../src/kernel/builder'
import { chooseOrientation, computeDrawingGeometry } from '../src/kernel/drawing'
import { composeDrawing } from '../src/shared/drawing/compose'
import {
  DEFAULT_DRAWING_OPTIONS,
  MAIN_VIEWS,
  normalizeDrawingOptions,
  parseScale,
  scaleText,
  type DrawingOptions,
} from '../src/shared/drawing/types'
import { mainBasis, viewBasis } from '../src/shared/drawing/views'
import { EXAMPLES } from '../src/shared/model/examples'
import type { CadModel } from '../src/shared/model/schema'

beforeAll(async () => {
  const wasm = path.resolve('node_modules/replicad-opencascadejs/dist/replicad_single.wasm')
  const OC = await (opencascade as unknown as (o: object) => Promise<unknown>)({ locateFile: () => wasm })
  setOC(OC as Parameters<typeof setOC>[0])
}, 60_000)

/** Set CIMA_DRAWINGS_OUT to a folder to keep the SVGs for visual inspection. */
const OUT = process.env.CIMA_DRAWINGS_OUT

/** Formed 1,6 mm sheet-metal angle, 253,5 mm long, two Ø6,5 holes in the vertical leg (one near an end). */
const SHEET_METAL = JSON.parse(fs.readFileSync(path.resolve('tests/fixtures/angulo-chapa.json'), 'utf8')) as CadModel

function draw(id: string, patch: Partial<DrawingOptions> = {}) {
  const model = id === 'angulo' ? SHEET_METAL : EXAMPLES.find((e) => e.id === id)!.model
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

const cross = (a: number[], b: number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!]
const close = (a: number[], b: number[]) => a.every((x, i) => Math.abs(x - b[i]!) < 1e-9)

describe('2D drawings from the model', () => {
  for (const id of [...EXAMPLES.map((e) => e.id), 'angulo']) {
    it(`${id}: four views, title block and a sensible format, every view inside the frame`, () => {
      const { geom, svg, layout } = draw(id)
      expect(geom.warnings).toEqual([])
      expect(geom.views.map((v) => v.id)).toEqual(['front', 'top', 'side', 'iso'])
      for (const v of geom.views) expect(v.visible.length, v.id).toBeGreaterThan(0)
      expect(svg.startsWith('<svg')).toBe(true)
      expect(svg).toContain('Nº de plano')
      expect(svg).toContain(scaleText(layout.scale))
      expect(layout.views.filter((v) => !v.detail)).toHaveLength(4)
      for (const lv of layout.views) {
        if (lv.detail) continue
        const g = geom.views.find((v) => v.id === lv.id)!
        const x0 = lv.ox + lv.scale * g.min[0]
        const x1 = lv.ox + lv.scale * g.max[0]
        const y0 = lv.oy + lv.scale * g.min[1]
        const y1 = lv.oy + lv.scale * g.max[1]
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
    expect(layout.callouts.length).toBeGreaterThanOrEqual(3)
    expect(layout.notes[0]).toBe('Cotas en mm.')
  }, 60_000)

  it('bracket: hole positions, countersink callout and an automatic section through the countersunk holes', () => {
    const { svg, geom, layout } = draw('bracket')
    expect(svg).toContain('⌵ Ø')
    const front = geom.views.find((v) => v.id === 'front')!
    expect(front.section).toMatchObject({ label: 'A', auto: true, axis: 1 })
    // Through the axis of a countersunk hole (Y = 10 or 30), not through the middle of the part (Y = 20).
    expect([10, 30]).toContain(Math.round(front.section!.at))
    expect(front.hatch.length).toBeGreaterThan(0)
    expect(layout.views.find((v) => v.id === 'front')!.section?.parent).toBe('top')
    // Without automatic views: no section.
    expect(draw('bracket', { autoViews: false }).geom.views.every((v) => !v.section)).toBe(true)
  }, 60_000)

  it('shaft: drawn with its axis horizontal, diameters of every step, an open axial chain and a groove detail', () => {
    const { geom, svg, layout } = draw('shaft')
    const front = geom.views.find((v) => v.id === 'front')!
    expect(Math.abs(front.H[2])).toBeCloseTo(1)
    const rev = geom.annotations.find((a) => a.kind === 'revolved')
    expect(rev).toBeTruthy()
    if (rev?.kind === 'revolved') for (const s of rev.steps) expect(svg).toContain(`Ø${String(Math.round(s.diameter * 100) / 100).replace('.', ',')}`)
    // 40 + 60 = 100: the chain is not closed (the 60 is left out because the overall length is given).
    expect(svg).toContain('>40<')
    expect(svg).toContain('>100<')
    expect(svg).not.toContain('>60<')
    const detail = layout.views.find((v) => v.detail)
    expect(detail?.name).toMatch(/^Detalle B \(\d+:1\)$/)
    expect(svg).toContain('DETALLE B')
  }, 60_000)

  it('assembly: parts list and no part dimensions', () => {
    const { svg, geom, layout } = draw('assembly')
    expect(geom.isAssembly).toBe(true)
    expect(geom.orientation.main).toBe('front')
    expect(geom.bom.length).toBeGreaterThan(0)
    expect(svg).toContain('Denominación')
    expect(layout.bom).toEqual(geom.bom)
  }, 60_000)

  it('section A-A: hatched cut faces through the holes and the CATIA profile in the parent view', () => {
    const { geom, svg, layout } = draw('flange', { orientation: 'front', sections: [{ view: 'front', label: 'A' }] })
    const front = geom.views.find((v) => v.id === 'front')!
    expect(front.section?.label).toBe('A')
    // Through the bore and two bolt holes.
    expect(front.section?.at).toBeCloseTo(0)
    expect(front.hatch.length).toBeGreaterThan(0)
    expect(svg).toContain('A-A')
    const lv = layout.views.find((v) => v.id === 'front')!
    expect(lv.section?.parent).toBe('top')
    expect(lv.name).toBe('Sección A-A')
    expect([0, 1]).toContain(lv.section?.side)
  }, 60_000)

  it('sheet metal: sections cut through the material and thin cut faces are blackened', () => {
    // Side section: through a hole axis (X of a hole), showing the L profile with the hole.
    const side = draw('angulo', { sections: [{ view: 'side', label: 'A' }] })
    const sv = side.geom.views.find((v) => v.id === 'side')!
    const holeXs = side.geom.annotations.flatMap((a) => (a.kind === 'hole' ? a.centers.map((c) => c[0]) : []))
    expect(holeXs.some((x) => Math.abs(x - sv.section!.at) < 1e-6)).toBe(true)
    expect(sv.hatch.length).toBeGreaterThan(0)
    // Front section: no hole axis in a plane parallel to it; the cut goes through the vertical leg (with its two
    // holes) instead of the middle of the part, where only the thin horizontal leg is.
    const front = draw('angulo', { sections: [{ view: 'front', label: 'A' }] })
    const fv = front.geom.views.find((v) => v.id === 'front')!
    expect(fv.section!.at).toBeLessThan(1.6)
    expect(fv.hatch.reduce((s, h) => s + (h.holes ?? 0), 0)).toBe(2)
    // At 1:2 the 1,6 mm wall is 0,8 mm on paper: blackened, and a detail of the bend shows thickness and radius.
    const half = draw('angulo', { scale: 0.5, sections: [{ view: 'side', label: 'A' }] })
    expect(half.svg).toContain('class="solid-section"')
    expect(half.svg).toMatch(/DETALLE B \(5:1\)/)
    expect(half.svg).toContain('>R2<')
    expect(half.svg).toContain('>1,6<')
  }, 60_000)

  it('sheet metal: equal holes in one callout, hole positions once, front view chosen automatically', () => {
    const { svg, geom } = draw('angulo')
    expect(geom.orientation).toMatchObject({ main: 'front', auto: true })
    expect(svg).toContain('2× Ø6,5 pasante')
    expect(svg.match(/>13,5</g)?.length).toBe(1)
  }, 60_000)

  it('orientation: automatic choice and user override, followed by every view', () => {
    expect(draw('flange').geom.orientation.main).toBe('top')
    expect(draw('bracket').geom.orientation.main).toBe('front')
    expect(draw('box').geom.orientation.main).toBe('front')
    const back = draw('bracket', { orientation: 'back' })
    expect(back.geom.orientation).toMatchObject({ main: 'back', auto: false })
    const f = back.geom.views.find((v) => v.id === 'front')!
    expect(f.N).toEqual([0, 1, 0])
    expect(back.layout.views.find((v) => v.id === 'front')!.H).toEqual([-1, 0, 0])
    expect(back.layout.orientation.main).toBe('back')
  }, 60_000)

  it('orientation heuristic prefers the view with holes as circles and the side they are drilled from', () => {
    const bbox: [[number, number, number], [number, number, number]] = [
      [0, 0, 0],
      [100, 100, 10],
    ]
    const hole = { kind: 'hole' as const, id: 'h', featureId: 'h', lines: ['Ø5'], count: 4, diameter: 5, through: false, depth: 5, axis: [0, 0, 1] as [number, number, number], centers: [] }
    expect(chooseOrientation([hole], bbox, 2, false).main).toBe('bottom')
    expect(chooseOrientation([{ ...hole, axis: [0, 0, -1] }], bbox, 2, false).main).toBe('top')
    expect(chooseOrientation([], bbox, null, true).main).toBe('front')
  })

  it('view bases: every main view is orthonormal and right-handed, and the other views derive from it', () => {
    for (const m of MAIN_VIEWS) {
      const b = mainBasis(m)
      expect(close(cross(b.H, b.V), b.N), m).toBe(true)
      for (const id of ['top', 'side', 'iso'] as const) {
        const v = viewBasis(id, 'first', b)
        expect(close(cross(v.H, v.V), v.N), `${m}/${id}`).toBe(true)
      }
    }
    // The default orientation is the one of earlier versions (front from -Y, top from +Z, side from -X).
    expect(viewBasis('top', 'first')).toEqual({ H: [1, 0, 0], V: [0, 1, 0], N: [0, 0, 1] })
    expect(viewBasis('side', 'first').N).toEqual([-1, 0, 0])
    expect(viewBasis('side', 'third').N).toEqual([1, 0, 0])
  })

  it('UNE 1-039 conventions: 15° arrowheads 3 mm long, 3,5 mm values, thin dimension lines', () => {
    const { svg } = draw('bracket')
    const arrow = /<path class="arrow" d="M([\d.-]+) ([\d.-]+)L([\d.-]+) ([\d.-]+)L([\d.-]+) ([\d.-]+)Z"\/>/.exec(svg)!
    const [tx, ty, ax, ay, bx, by] = arrow.slice(1).map(Number) as [number, number, number, number, number, number]
    const len = Math.hypot((ax + bx) / 2 - tx, (ay + by) / 2 - ty)
    const half = Math.hypot(ax - bx, ay - by) / 2
    expect(len).toBeCloseTo(3, 1)
    expect((2 * Math.atan(half / len) * 180) / Math.PI).toBeCloseTo(15, 0)
    expect(svg).toContain('font-size="3.5"')
    expect(svg).toContain('.thin{fill:none;stroke:#000;stroke-width:.25}')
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

  it('scale helpers and options', () => {
    expect(scaleText(0.5)).toBe('1:2')
    expect(scaleText(2)).toBe('2:1')
    expect(parseScale('1:5')).toBe(0.2)
    expect(parseScale('2:1')).toBe(2)
    expect(parseScale('x')).toBeNull()
    expect(normalizeDrawingOptions({})).toMatchObject({ orientation: 'auto', autoViews: true })
    expect(normalizeDrawingOptions({ orientation: 'sideways' as never }).orientation).toBe('auto')
    expect(normalizeDrawingOptions({ orientation: 'left' }).orientation).toBe('left')
  })
})
