import { beforeAll, describe, expect, it } from 'vitest'
import path from 'node:path'
import opencascade from 'replicad-opencascadejs'
import { setOC } from 'replicad'
import { buildModel, modelToStep } from '../src/kernel/builder'
import { analyzeReference, loadReferenceStep, referenceText } from '../src/kernel/reference'
import { auditModel } from '../src/kernel/audit'
import { EXAMPLES } from '../src/shared/model/examples'
import type { CadModel } from '../src/shared/model/schema'

beforeAll(async () => {
  const wasm = path.resolve('node_modules/replicad-opencascadejs/dist/replicad_single.wasm')
  const OC = await (opencascade as unknown as (o: object) => Promise<unknown>)({ locateFile: () => wasm })
  setOC(OC as Parameters<typeof setOC>[0])
}, 60_000)

const example = (id: string) => EXAMPLES.find((e) => e.id === id)!.model
const pv = (m: CadModel, name: string) => [...m.parameters, ...m.parts.flatMap((p) => p.parameters)].find((p) => p.name === name)!.value

async function asReference(model: CadModel, name = model.name) {
  const built = buildModel(model)
  const step = new Uint8Array(await modelToStep(model, built).arrayBuffer())
  const shape = await loadReferenceStep(step)
  return { shape, summary: analyzeReference(shape, name) }
}

describe('reference geometry (STEP from CATIA)', () => {
  it('reads a flange back from STEP and finds its bolt holes and bore', async () => {
    const m = example('flange')
    const { summary } = await asReference(m)
    const boltD = pv(m, 'bolt_d')
    const bolts = summary.holes.filter((h) => Math.abs(h.diameter - boltD) < 0.01)
    expect(bolts).toHaveLength(pv(m, 'bolt_count'))
    // All bolt holes lie on the same pitch circle (the pitch diameter is a derived parameter).
    const r0 = Math.hypot(bolts[0]!.center[0], bolts[0]!.center[1])
    expect(r0).toBeGreaterThan(boltD)
    for (const h of bolts) {
      expect(Math.abs(Math.abs(h.axis[2]) - 1)).toBeLessThan(1e-6)
      expect(Math.hypot(h.center[0], h.center[1])).toBeCloseTo(r0, 3)
      expect(h.depth).toBeCloseTo(pv(m, 'thickness'), 2)
    }
    expect(summary.size[0]).toBeCloseTo(pv(m, 'outer_d'), 1)
    expect(summary.planes[0]!.area).toBeGreaterThan(0)
    expect(summary.volume).toBeGreaterThan(0)
  }, 60_000)

  it('ignores fillets (partial cylinders) and keeps the L bracket holes', async () => {
    const m = example('bracket')
    const { summary } = await asReference(m)
    const d = pv(m, 'hole_d')
    expect(summary.holes.filter((h) => Math.abs(h.diameter - d) < 0.01)).toHaveLength(3)
    // The inner fillet is a quarter cylinder: never reported as a hole or boss.
    expect(summary.bosses).toHaveLength(0)
  }, 60_000)

  it('describes the reference for the LLM', async () => {
    const { summary } = await asReference(example('flange'), 'Brida "A"')
    const text = referenceText(summary)
    expect(text).toContain(`<geometria_referencia nombre="Brida 'A'">`)
    expect(text).toMatch(/Round holes \(\d+\)/)
    expect(text).toContain('axis Z')
    expect(text).toContain('normal +Z')
    expect(text.endsWith('</geometria_referencia>')).toBe(true)
  }, 60_000)

  it('audit flags new parts that interfere with the reference', async () => {
    const m = example('flange')
    const { shape } = await asReference(m)
    // The same flange overlaps the reference completely.
    const findings = auditModel(m, buildModel(m), undefined, shape)
    expect(findings.some((f) => f.code === 'reference' && f.fix)).toBe(true)
    // Moved far away it does not interfere (only an informative note that it does not touch it).
    const far: CadModel = {
      schemaVersion: 1,
      name: 'lejos',
      units: 'mm',
      kind: 'part',
      parameters: [],
      parts: [
        {
          id: 'block',
          name: 'Bloque',
          parameters: [],
          features: [
            {
              id: 'b',
              type: 'pad',
              sketch: { plane: { type: 'origin', base: 'XY', offset: 500 }, profiles: [{ type: 'rectangle', center: [0, 0], width: 20, height: 20 }] },
              length: 10,
            },
          ],
        },
      ],
    } as CadModel
    const f2 = auditModel(far, buildModel(far), undefined, shape).filter((f) => f.code === 'reference')
    expect(f2.length).toBe(1)
    expect(f2.every((f) => !f.fix)).toBe(true)
  }, 60_000)
})

describe('reference geometry reaches the AI and CATIA export script', () => {
  it('reference parts are sent to the model as text', async () => {
    const { toOpenAIMessages } = await import('../src/main/ai/openai')
    const out = toOpenAIMessages(
      [{ role: 'user', content: [{ type: 'reference', name: 'Soporte', text: '<geometria_referencia nombre="Soporte">x</geometria_referencia>' }, { type: 'text', text: 'Hazme una tapa' }] }],
      { kind: 'gemini', model: 'gemini-flash-latest', tools: true },
    )
    expect((out[1] as { content: string }).content).toBe('<geometria_referencia nombre="Soporte">x</geometria_referencia>\n\nHazme una tapa')
  })

  it.skipIf(process.platform !== 'win32')('the STEP export script compiles and reports when CATIA is missing', async () => {
    const { exportStepScript } = await import('../src/main/catia/aux-scripts')
    const { execFileSync } = await import('node:child_process')
    const fs = await import('node:fs')
    const os = await import('node:os')
    // Never attach to a real CATIA from the tests: simulate "not running".
    const text = exportStepScript('C:/temp').replace('Set app = GetObject(, "CATIA.Application")', 'Err.Raise 429')
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cima-ref-')), 'export.vbs')
    fs.writeFileSync(file, text, 'latin1')
    const out = execFileSync('cscript.exe', ['//nologo', file], { windowsHide: true }).toString('latin1')
    expect(out).toContain('@@CIMA@@{"t":"status","running":false')
    expect(exportStepScript('C:\\temp')).toContain('sp = "C:\\temp" & "\\" & base & ".stp"')
  })
})
