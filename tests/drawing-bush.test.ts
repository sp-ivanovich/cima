/**
 * A bush on top of a wall seen side-on (its axis in the view plane): the height goes to the bush axis, never to
 * its top, and its diameter is given where it is seen as a circle; a plate's rounded corners keep the overall.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import opencascade from 'replicad-opencascadejs'
import { setOC } from 'replicad'
import { buildModel } from '../src/kernel/builder'
import { computeDrawingGeometry } from '../src/kernel/drawing'
import { composeDrawing } from '../src/shared/drawing/compose'
import { normalizeDrawingOptions } from '../src/shared/drawing/types'
import type { CadModel } from '../src/shared/model/schema'

beforeAll(async () => {
  const wasm = path.resolve('node_modules/replicad-opencascadejs/dist/replicad_single.wasm')
  const OC = await (opencascade as unknown as (o: object) => Promise<unknown>)({ locateFile: () => wasm })
  setOC(OC as Parameters<typeof setOC>[0])
}, 60_000)

describe('bush on top of a wall', () => {
  it('height to the bush axis, overall length kept, bush diameter in the side view', () => {
    const model = JSON.parse(fs.readFileSync('tests/fixtures/soporte-buje.json', 'utf8')) as CadModel
    const opt = normalizeDrawingOptions({})
    const geom = computeDrawingGeometry(model, buildModel(model), opt)
    const { layout } = composeDrawing(geom, opt, { date: '2026-12-10' })
    const dims = ((layout as unknown as { dimensions?: Array<{ view: string; text?: string }> }).dimensions ?? []).filter((d) => d.view === 'front').map((d) => d.text)
    expect(dims).toContain('90')
    expect(dims).not.toContain('107,5')
    expect(dims).toContain('100')
    expect(dims).toContain('10')
    expect(layout.callouts.some((c) => c.lines.some((l) => l === 'Ø35'))).toBe(true)
  }, 120_000)
})
