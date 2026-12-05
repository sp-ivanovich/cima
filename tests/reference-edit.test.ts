/**
 * Modifying an existing CATIA part: the reference STEP is the starting solid of a part with base "reference",
 * and the model only carries the changes. Also checks the richer reference summary (wall thickness, slots).
 */
import { beforeAll, describe, expect, it } from 'vitest'
import path from 'node:path'
import opencascade from 'replicad-opencascadejs'
import { makeBaseBox, makeCompound, measureVolume, setOC, type Shape3D } from 'replicad'
import { buildModel, modelToStep } from '../src/kernel/builder'
import { analyzeReference, loadReferenceStep, referenceSolids, referenceText } from '../src/kernel/reference'
import { auditModel } from '../src/kernel/audit'
import { semanticIssues } from '../src/shared/model/validate'
import { CadModelSchema, type CadModel } from '../src/shared/model/schema'

beforeAll(async () => {
  const wasm = path.resolve('node_modules/replicad-opencascadejs/dist/replicad_single.wasm')
  const OC = await (opencascade as unknown as (o: object) => Promise<unknown>)({ locateFile: () => wasm })
  setOC(OC as Parameters<typeof setOC>[0])
}, 60_000)

/** A formed 1.6 mm sheet-metal angle like the user's part: a round hole near one end, a slot near the other. */
const NATIVE: CadModel = {
  schemaVersion: 1,
  name: 'Angulo',
  units: 'mm',
  kind: 'part',
  parameters: [],
  parts: [
    {
      id: 'angulo',
      name: 'Angulo',
      parameters: [],
      features: [
        {
          id: 'perfil',
          type: 'pad',
          sketch: {
            plane: { type: 'origin', base: 'YZ', offset: -127.75 },
            profiles: [
              {
                type: 'path',
                start: [20, 0],
                segments: [
                  { type: 'line', to: [3.6, 0] },
                  { type: 'arc', to: [0, -3.6], via: [1.05442, -1.05442] },
                  { type: 'line', to: [0, -29] },
                  { type: 'line', to: [1.6, -29] },
                  { type: 'line', to: [1.6, -3.6] },
                  { type: 'arc', to: [3.6, -1.6], via: [2.18579, -2.18579] },
                  { type: 'line', to: [20, -1.6] },
                  { type: 'line', to: [20, 0] },
                ],
              },
            ],
          },
          length: 253.5,
        },
        {
          id: 'taladro',
          type: 'hole',
          plane: { type: 'origin', base: 'ZX', offset: 0 },
          positions: [[-15.5, 112.75]],
          diameter: 6.5,
          throughAll: true,
          reverse: true,
        },
        {
          id: 'colisa',
          type: 'pocket',
          sketch: { plane: { type: 'origin', base: 'ZX', offset: 0 }, profiles: [{ type: 'slot', start: [-15.5, -121], end: [-15.5, -114.5], width: 6.5 }] },
          throughAll: true,
          direction: 'normal',
        },
      ],
    },
  ],
}

/** The change the user asked for: a hole of the same size in the centre of the part (nothing else). */
const EDIT: CadModel = CadModelSchema.parse({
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
      parameters: [{ name: 'hole_d', value: 6.5, unit: 'mm', min: 3, max: 12, step: 0.1, description: 'Diámetro del taladro nuevo' }],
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

let reference: Shape3D

beforeAll(async () => {
  const built = buildModel(NATIVE)
  expect(built.parts[0]!.features.every((f) => f.status === 'ok')).toBe(true)
  reference = await loadReferenceStep(new Uint8Array(await modelToStep(NATIVE, built).arrayBuffer()))
}, 60_000)

describe('reference summary of a sheet-metal part', () => {
  it('finds the wall thickness, the round hole and the slot through the wall', () => {
    const s = analyzeReference(reference, 'PIEZA_0001')
    expect(s.wallThickness).toBeCloseTo(1.6, 2)
    expect(s.holes.filter((h) => Math.abs(h.diameter - 6.5) < 0.01)).toHaveLength(1)
    const slot = s.openings?.find((o) => o.kind === 'slot')
    expect(slot).toBeDefined()
    expect(slot!.length).toBeCloseTo(13, 2)
    expect(slot!.width).toBeCloseTo(6.5, 2)
    expect(slot!.direction).toEqual([1, 0, 0])
    expect(Math.abs(slot!.normal[1])).toBeCloseTo(1, 6)
    expect(slot!.through).toBeCloseTo(1.6, 2)
    expect(slot!.center[0]).toBeCloseTo(-117.75, 2)
    expect(slot!.center[2]).toBeCloseTo(-15.5, 2)
    // Its half-round ends are not reported as holes.
    expect(s.holes).toHaveLength(1)
    const text = referenceText(s)
    expect(text).toContain('Dominant wall thickness: 1.6 mm')
    expect(text).toMatch(/slot 13 x 6\.5, long side along X, centre \[-117\.75, 0\.8, -15\.5\], through the 1\.6 mm wall with normal Y/)
    expect(text).toContain('"base": "reference"')
  })
})

describe('modifying the existing part (base "reference")', () => {
  it('is valid with a hole as first feature, and only with kind "part"', () => {
    expect(semanticIssues(EDIT).filter((i) => i.severity === 'error')).toEqual([])
    const asm = { ...EDIT, kind: 'assembly' as const, instances: [{ id: 'i1', part: 'pieza1', position: [0, 0, 0] }] }
    expect(semanticIssues(asm).some((i) => i.severity === 'error' && i.path === 'parts[0].base')).toBe(true)
  })

  it('applies only the new hole to the exact reference solid', () => {
    const built = buildModel(EDIT, {}, { reference })
    const part = built.parts[0]!
    expect(part.error).toBeUndefined()
    expect(part.features.map((f) => f.status)).toEqual(['ok'])
    const hole = Math.PI * 3.25 ** 2 * 1.6
    expect(measureVolume(reference) - part.volume!).toBeCloseTo(hole, 1)
    const [a, b] = [part.shape!.boundingBox.bounds, reference.boundingBox.bounds]
    for (let i = 0; i < 2; i++) for (let k = 0; k < 3; k++) expect(a[i]![k]).toBeCloseTo(b[i]![k]!, 4)
    // The result has both round holes and still the slot.
    const s = analyzeReference(part.shape!, 'resultado')
    expect(s.holes.filter((h) => Math.abs(h.diameter - 6.5) < 0.01).map((h) => Math.round(h.center[0]))).toEqual(expect.arrayContaining([113, -1]))
    expect(s.openings?.some((o) => o.kind === 'slot')).toBe(true)
  })

  it('does not touch the reference itself and reports a clear error without it', () => {
    const before = measureVolume(reference)
    buildModel(EDIT, {}, { reference })
    expect(measureVolume(reference)).toBeCloseTo(before, 6)
    const none = buildModel(EDIT)
    expect(none.parts[0]!.shape).toBeNull()
    expect(none.parts[0]!.error).toMatch(/geometría de referencia/)
  })

  it('audit: no interference or overall-size complaints for the modified part itself', () => {
    const built = buildModel(EDIT, {}, { reference })
    const findings = auditModel(EDIT, built, 'Añade en la pieza un taladro de Ø6,5 en el centro, pieza de 253,5 x 20 x 29', reference)
    expect(findings.filter((f) => f.code === 'reference' || f.code === 'dims' || f.code === 'disconnected')).toEqual([])
    expect(findings.filter((f) => f.code === 'diameter')).toEqual([])
  })

  it('a STEP with surfaces besides the solid (sheet-metal exports): the change goes to the solid', () => {
    const face = (makeBaseBox(10, 10, 10).translate(0, 60, 0) as unknown as { faces: Shape3D[] }).faces[0]!
    const mixed = makeCompound([reference.clone() as Shape3D, face]) as unknown as Shape3D
    const fill: CadModel = structuredClone(EDIT)
    fill.parts[0]!.features = [
      {
        id: 'relleno',
        type: 'pad',
        sketch: { plane: { type: 'origin', base: 'ZX', offset: 0 }, profiles: [{ type: 'circle', center: [-15.5, 112.75], diameter: 6.5 }] },
        length: 1.6,
      },
    ]
    // The raw compound breaks the boolean...
    expect(buildModel(fill, {}, { reference: mixed }).parts[0]!.features[0]!.status).toBe('error')
    // ...its solids do not: the hole is filled.
    const solid = referenceSolids(mixed)!
    const built = buildModel(fill, {}, { reference: solid })
    expect(built.parts[0]!.features[0]!.status).toBe('ok')
    expect(built.parts[0]!.volume! - measureVolume(reference)).toBeCloseTo(Math.PI * 3.25 ** 2 * 1.6, 1)
    // Only surfaces: a clear error.
    const face2 = (makeBaseBox(5, 5, 5).translate(0, 80, 0) as unknown as { faces: Shape3D[] }).faces[0]!
    const none = buildModel(fill, {}, { reference: makeCompound([face2]) as unknown as Shape3D })
    expect(none.parts[0]!.error).toMatch(/ningún sólido/)
  })
})
