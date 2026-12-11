/**
 * Sheet metal described with a web and flanges (Aerospace Sheet Metal concepts):
 *  - schema and validation (explicit errors for what the description cannot build);
 *  - kernel geometry against hand calculations (volume, bounding box, bend radii, corner relief);
 *  - CATIA: native route through the "web + flange" PowerCopy (InstanceFactory) and Part Design fallback, run under
 *    cscript against the JScript CATIA mock (tests/fixtures/mock-catia.js).
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import opencascade from 'replicad-opencascadejs'
import { setOC, type Face, type Shape3D } from 'replicad'
import { buildModel, modelToStep } from '../src/kernel/builder'
import { generateScript } from '../src/main/catia/generator'
import { parseLine, writeScript } from '../src/main/catia/runner'
import { CadModelSchema, type CadModel } from '../src/shared/model/schema'
import { validateModel } from '../src/shared/model/validate'
import { partContext, resolveModelParameters } from '../src/shared/model/evaluate'
import { flangeSection, powerCopyGeometry, resolveSheetMetal, sheetMetalFeatures, sheetMetalVolume } from '../src/shared/model/sheet-metal'
import { DEFAULT_POWERCOPIES, normalizePowerCopies, sheetMetalRoute } from '../src/shared/catia/sheet-metal'
import { applySettingsPatch, DEFAULT_SETTINGS, migrateSettings } from '../src/shared/settings'
import type { CatiaScriptEvent, CatiaScriptOptions, SheetMetalPowerCopies } from '../src/shared/catia/types'
import { EXAMPLES } from '../src/shared/model/examples'
import { deriveAnnotations } from '../src/shared/drawing/annotate'
import { sheetMetalContext } from '../src/shared/sheet-metal-table'
import { SYSTEM_PROMPT } from '../src/main/ai/prompt'
import { cadToolSchema } from '../src/main/ai/schema'

const isWin = process.platform === 'win32'

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

/** L angle: web 50 x 100 (XY, outer face z = 0), one 90 degree flange of 30 on the edge x = 50; t 2, r 3. */
function angle(extra: Record<string, unknown> = {}, features: unknown[] = []): CadModel {
  return CadModelSchema.parse({
    schemaVersion: 1,
    name: 'Angular_chapa',
    units: 'mm',
    kind: 'part',
    parameters: [],
    parts: [
      {
        id: 'angular',
        name: 'Angular_chapa',
        material: 'Aluminio 2024-T3',
        parameters: [
          { name: 'W', value: 50, unit: 'mm' },
          { name: 'L', value: 100, unit: 'mm' },
          { name: 'H', value: 30, unit: 'mm' },
          { name: 't', value: 2, unit: 'mm' },
          { name: 'r', value: 3, unit: 'mm' },
        ],
        sheetMetal: { thickness: 't', bendRadius: 'r', standard: 'CHAPA-D020' },
        features: [
          { id: 'alma', name: 'Alma', type: 'web', plane: { type: 'origin', base: 'XY' }, contour: [[0, 0], ['W', 0], ['W', 'L'], [0, 'L']] },
          { id: 'ala', name: 'Ala', type: 'flange', web: 'alma', edge: 1, height: 'H', ...extra },
          ...features,
        ],
      },
    ],
  })
}

/** Any web part: contour (numbers), flanges (partial flange features), thickness 2, bend radius 3. */
function sheet(contour: number[][], flanges: Array<Record<string, unknown>>, more: unknown[] = []): CadModel {
  return CadModelSchema.parse({
    schemaVersion: 1,
    name: 'Chapa',
    units: 'mm',
    kind: 'part',
    parameters: [],
    parts: [
      {
        id: 'p',
        name: 'Chapa',
        parameters: [],
        sheetMetal: { thickness: 2, bendRadius: 3 },
        features: [
          { id: 'web', type: 'web', plane: { type: 'origin', base: 'XY' }, contour },
          ...flanges.map((f, i) => ({ id: `f${i}`, type: 'flange', web: 'web', ...f })),
          ...more,
        ],
      },
    ],
  })
}

const RECT = [
  [0, 0],
  [50, 0],
  [50, 100],
  [0, 100],
]
const errorsOf = (m: unknown) =>
  validateModel(m)
    .issues.filter((i) => i.severity === 'error')
    .map((i) => `${i.path}: ${i.message}`)

// ---------------------------------------------------------------------------
// Schema and validation
// ---------------------------------------------------------------------------

describe('sheet metal web + flanges: schema and validation', () => {
  it('accepts an L angle (web + flange) and later holes', () => {
    const m = angle({}, [{ id: 'taladros', type: 'hole', plane: { type: 'origin', base: 'XY', offset: 't' }, positions: [[20, 25]], diameter: 5, throughAll: true }])
    expect(errorsOf(m)).toEqual([])
  })

  it('needs the sheetMetal block', () => {
    const m = structuredClone(angle()) as CadModel
    delete m.parts[0]!.sheetMetal
    expect(errorsOf(m).join('\n')).toMatch(/need the part's "sheetMetal" block/)
  })

  it('the web is the first feature, flanges come right after it, no pads or shells', () => {
    const pad = { id: 'pad', type: 'pad', sketch: { plane: { type: 'origin', base: 'XY' }, profiles: [{ type: 'rectangle', center: [0, 0], width: 5, height: 5 }] }, length: 2 }
    const hole = { id: 'h', type: 'hole', plane: { type: 'origin', base: 'XY', offset: 2 }, positions: [[20, 20]], diameter: 4, throughAll: true }
    const m1 = sheet(RECT, [], [pad])
    expect(errorsOf(m1).join('\n')).toMatch(/"pad" is not allowed in a part described with a web/)
    const m2 = CadModelSchema.parse({ ...sheet(RECT, []), parts: [{ ...sheet(RECT, []).parts[0]!, features: [pad, ...sheet(RECT, []).parts[0]!.features] }] })
    expect(errorsOf(m2).join('\n')).toMatch(/the web must be the first active feature/)
    const m3 = sheet(RECT, [{ edge: 1, height: 20 }])
    m3.parts[0]!.features.splice(1, 0, hole as never)
    expect(errorsOf(m3).join('\n')).toMatch(/flanges must come right after their web/)
  })

  it('reports contour, flange and corner problems explicitly', () => {
    expect(errorsOf(sheet([[0, 0], [50, 0], [10, 10], [50, 100]], [])).join('\n')).toMatch(/convex quadrilateral/)
    expect(errorsOf(sheet(RECT, [{ edge: 1, height: 4 }])).join('\n')).toMatch(/height 4 must be larger than the bend setback 5 mm/)
    expect(errorsOf(sheet(RECT, [{ edge: 1, height: 20 }, { edge: 1, height: 20 }])).join('\n')).toMatch(/already has the flange "f0": one flange per edge/)
    expect(errorsOf(sheet(RECT, [{ edge: 1, height: 20, angle: 179 }])).join('\n')).toMatch(/angle must be between 10 and 170 degrees/)
    expect(errorsOf(sheet([[0, 0], [50, 0], [40, 100], [0, 100]], [{ edge: 0, height: 20 }, { edge: 1, height: 20 }])).join('\n')).toMatch(
      /flanges "f0" and "f1" meet at a corner of 84\.289 degrees: two flanges can only share a square/,
    )
    expect(errorsOf(sheet(RECT, [{ edge: 0, height: 20, angle: 60 }, { edge: 1, height: 20, angle: 70 }])).join('\n')).toMatch(/both close over the web/)
    expect(errorsOf(sheet([[0, 0], [8, 0], [8, 100], [0, 100]], [{ edge: 1, height: 20 }, { edge: 3, height: 20 }])).join('\n')).toMatch(/bends do not fit in the web/)
    const bad = sheet(RECT, [{ edge: 1, height: 20 }])
    ;(bad.parts[0]!.features[1] as { web: string }).web = 'otra'
    expect(errorsOf(bad).join('\n')).toMatch(/"otra" must be the id of the part's web/)
  })

  it('warns when the bend radius is not set (r = t)', () => {
    const m = sheet(RECT, [{ edge: 1, height: 20 }])
    delete m.parts[0]!.sheetMetal!.bendRadius
    const v = validateModel(m)
    expect(v.ok).toBe(true)
    expect(v.issues.some((i) => i.severity === 'warning' && /bendRadius is not set/.test(i.message))).toBe(true)
  })

  it('the example L angle and its JSON round trip', () => {
    const ex = EXAMPLES.find((e) => e.id === 'sheet_angle')
    expect(ex).toBeTruthy()
    expect(validateModel(JSON.parse(JSON.stringify(ex!.model))).ok).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Shared geometry (no kernel)
// ---------------------------------------------------------------------------

describe('sheet metal geometry', () => {
  it('cross-section of a 90 degree flange: setback r + t, area of the bend and of the straight part', () => {
    const s = flangeSection(2, 3, 90, 30)
    // Quarter annulus pi/4 (5^2 - 3^2) + straight part 2 x (30 - 5).
    expect(s.area).toBeCloseTo(Math.PI * 4 + 50, 10)
    expect(s.center[0]).toBeCloseTo(-5, 10)
    expect(s.center[1]).toBeCloseTo(5, 10)
    expect(s.aMin).toBeCloseTo(-5, 10)
    expect(s.aMax).toBeCloseTo(0, 10)
    expect(s.bMax).toBeCloseTo(30, 10)
  })

  it('PowerCopy inputs: web plane, extended lines and the flange plane through the flange edge', () => {
    const m = angle()
    const part = m.parts[0]!
    const sm = resolveSheetMetal(part, partContext(m, part.id, resolveModelParameters(m)))
    const g = powerCopyGeometry(sm, sm.flanges[0]!)
    expect(g.webPlane).toEqual({ normal: [0, 0, 1], d: 0 })
    expect(g.flangeEdge).toBe(1)
    expect([g.startEdge, g.endEdge, g.oppositeEdge]).toEqual([0, 2, 3])
    expect(g.extension).toBe(5)
    // Edge 1 from (50, 0) to (50, 100), 5 mm past each corner.
    expect(g.lines[1]!.from).toEqual([50, -5, 0])
    expect(g.lines[1]!.to).toEqual([50, 105, 0])
    // Outer face of the flange: the plane x = 50, normal towards the material (-X).
    expect(g.flangePlane.normal.map((x) => Math.round(x * 1e12) / 1e12 + 0)).toEqual([-1, 0, 0])
    expect(g.flangePlane.d).toBeCloseTo(-50, 10)
  })

  it('drawing annotations: one bend per flange, along the flange edge', () => {
    const ex = EXAMPLES.find((e) => e.id === 'sheet_angle')!.model
    const res = resolveModelParameters(ex)
    const bends = deriveAnnotations(ex, res, 'angular', [[0, 0, 0], [60, 200, 35]]).filter((a) => a.kind === 'bend')
    expect(bends).toHaveLength(1)
    const b = bends[0] as Extract<(typeof bends)[number], { kind: 'bend' }>
    expect(b).toMatchObject({ featureId: 'flange', inner: 2.4, thickness: 1.6, axis: [0, 1, 0] })
    // Bend axis at x = 60 - (2.4 + 1.6), z = 4, in the middle of the flange.
    expect(b.center[0]).toBeCloseTo(56, 9)
    expect(b.center[1]).toBeCloseTo(100, 9)
    expect(b.center[2]).toBeCloseTo(4, 9)
  })

  it('the AI is taught the description; the <chapa> block asks for the standard and for web + flanges', () => {
    expect(SYSTEM_PROMPT).toContain('web {plane, contour}: the flat plate')
    expect(SYSTEM_PROMPT).toContain('flange {web, edge, height')
    expect(SYSTEM_PROMPT).toContain('say in your answer that CATIA will then get a Part Design solid')
    const ctx = sheetMetalContext({ table: 'T', standard: 'CHAPA-D020', thickness: 2, minBendRadius: 2, defaultBendRadius: 3 }, [
      { standard: 'CHAPA-D020', thickness: 2, minBendRadius: 2, defaultBendRadius: 3, valid: true },
    ])
    expect(ctx).toContain('standard "CHAPA-D020"')
    expect(ctx).toContain('Describe the parts with a web and flanges')
    // The tool schema offers both features.
    const schema = JSON.stringify(cadToolSchema('strict'))
    expect(schema).toContain('"const":"web"')
    expect(schema).toContain('"const":"flange"')
  })

  it('a "down" flange uses the outer face at +t (same part as an "up" flange on the flipped plane)', () => {
    const m = sheet(RECT, [{ edge: 1, height: 20, side: 'down' }])
    const part = m.parts[0]!
    const sm = resolveSheetMetal(part, partContext(m, part.id, resolveModelParameters(m)))
    const g = powerCopyGeometry(sm, sm.flanges[0]!)
    expect(g.webPlane.normal).toEqual([-0, -0, -1])
    expect(g.webPlane.d).toBeCloseTo(-2, 10)
    expect(g.corners[1]).toEqual([50, 0, 2])
  })
})

// ---------------------------------------------------------------------------
// Kernel
// ---------------------------------------------------------------------------

describe('sheet metal in the kernel', () => {
  beforeAll(async () => {
    const wasm = path.resolve('node_modules/replicad-opencascadejs/dist/replicad_single.wasm')
    const OC = await (opencascade as unknown as (o: object) => Promise<unknown>)({ locateFile: () => wasm })
    setOC(OC as Parameters<typeof setOC>[0])
  }, 60_000)

  const cylinderRadii = (shape: Shape3D): number[] => {
    const out = new Set<number>()
    for (const f of shape.faces as Face[]) {
      if (f.geomType !== 'CYLINDRE') continue
      // Radius: distance from the axis of two points of the face (sampled through UV).
      const b = f.UVBounds as unknown as { uMin: number; uMax: number; vMin: number; vMax: number }
      const p1 = f.pointOnSurface(b.uMin, b.vMin)
      const p2 = f.pointOnSurface(b.uMax, b.vMin)
      const p3 = f.pointOnSurface((b.uMin + b.uMax) / 2, b.vMin)
      const a = [p1.x, p1.y, p1.z]
      const bb = [p2.x, p2.y, p2.z]
      const c = [p3.x, p3.y, p3.z]
      const d = (u: number[], v: number[]) => Math.hypot(u[0]! - v[0]!, u[1]! - v[1]!, u[2]! - v[2]!)
      const ab = d(a, bb)
      const bc = d(bb, c)
      const ca = d(c, a)
      const s = (ab + bc + ca) / 2
      const area = Math.sqrt(Math.max(0, s * (s - ab) * (s - bc) * (s - ca)))
      out.add(Math.round(((ab * bc * ca) / (4 * area)) * 1000) / 1000)
    }
    return [...out].sort((x, y) => x - y)
  }

  const built = (m: CadModel) => {
    const v = validateModel(m)
    expect(v.issues.filter((i) => i.severity === 'error')).toEqual([])
    const b = buildModel(v.model!)
    const p = b.parts[0]!
    expect(p.features.filter((f) => f.status !== 'ok'), JSON.stringify(p.features)).toEqual([])
    expect(p.solidCount).toBe(1)
    return p
  }

  it('L angle: volume, bounding box and bend radii against the hand calculation', () => {
    const p = built(angle())
    // Flat web 45 x 100 x 2 = 9000; bend: quarter annulus pi/4 (5^2 - 3^2) x 100 = 400 pi; flange 25 x 2 x 100 = 5000.
    expect(p.volume!).toBeCloseTo(9000 + 400 * Math.PI + 5000, 6)
    expect(p.shape!.boundingBox.bounds[0]).toEqual([0, 0, 0].map((x) => expect.closeTo(x, 9)))
    expect(p.shape!.boundingBox.bounds[1]).toEqual([50, 100, 30].map((x) => expect.closeTo(x, 9)))
    // Inner radius r = 3 and outer radius r + t = 5, on the same axis.
    expect(cylinderRadii(p.shape!)).toEqual([3, 5])
    // The pieces are the plain pads the CATIA fallback uses.
    const m = angle()
    const sm = resolveSheetMetal(m.parts[0]!, partContext(m, 'angular', resolveModelParameters(m)))
    expect(sheetMetalVolume(sm)).toBeCloseTo(p.volume!, 6)
    expect([...sheetMetalFeatures(sm).values()].flat().map((f) => f.type)).toEqual(['pad', 'pad'])
    expect(modelToStep(m, buildModel(m)).size).toBeGreaterThan(1000)
  })

  it('U channel, Z section and a tray with a corner relief', () => {
    const qb = Math.PI * 4 // quarter annulus area
    const u = built(sheet(RECT, [{ edge: 1, height: 30 }, { edge: 3, height: 30 }]))
    expect(u.volume!).toBeCloseTo(40 * 100 * 2 + 2 * (qb + 50) * 100, 6)
    const z = built(sheet(RECT, [{ edge: 1, height: 30 }, { edge: 3, height: 25, side: 'down' }]))
    expect(z.volume!).toBeCloseTo(40 * 100 * 2 + (qb + 50) * 100 + (qb + 40) * 100, 6)
    // Down flange: height from the outer face at z = t, so the bottom is at 2 - 25.
    expect(z.shape!.boundingBox.bounds[0][2]).toBeCloseTo(-23, 9)
    // Tray: flanges on edges 0 (y = 0, height 20) and 1 (x = 50, height 30). Each stops at the other's bend line:
    // a 5 x 5 corner relief, so the flanges are 45 (edge 0: x 0..45) and 95 (edge 1: y 5..100) long.
    const tray = built(sheet(RECT, [{ edge: 0, height: 20 }, { edge: 1, height: 30 }]))
    expect(tray.volume!).toBeCloseTo(45 * 95 * 2 + (qb + 30) * 45 + (qb + 50) * 95, 6)
  })

  it('open and closed flanges: setback (r + t) tan(bend / 2) and the free edge at the height from the mould line', () => {
    const open = built(sheet(RECT, [{ edge: 1, height: 30, angle: 120 }]))
    // The outer face leans out: its free edge is at x = 50 + 30 cos 60, z = 30 sin 60 (+ the inner corner).
    expect(open.shape!.boundingBox.bounds[1][0]).toBeCloseTo(65, 9)
    const S = 5 * Math.tan((60 * Math.PI) / 180 / 2)
    const area = (Math.PI / 3 / 2) * (25 - 9) + (30 - S) * 2
    expect(open.volume!).toBeCloseTo((50 - S) * 100 * 2 + area * 100, 6)
    const closed = built(sheet(RECT, [{ edge: 1, height: 30, angle: 70 }]))
    expect(closed.shape!.boundingBox.bounds[1][2]).toBeCloseTo(30 * Math.sin((70 * Math.PI) / 180), 9)
  })

  it('a skewed side: the flange ends flush with the side of the web (trim pocket)', () => {
    // Trapezoid: flange on the slanted edge 1 from (50, 0) to (40, 100); sides y = 0 and y = 100.
    const m = sheet([[0, 0], [50, 0], [40, 100], [0, 100]], [{ edge: 1, height: 30 }])
    const p = built(m)
    expect(p.shape!.boundingBox.bounds[0][1]).toBeCloseTo(0, 6)
    expect(p.shape!.boundingBox.bounds[1][1]).toBeCloseTo(100, 6)
    const sm = resolveSheetMetal(m.parts[0]!, partContext(m, 'p', resolveModelParameters(m)))
    expect(p.volume!).toBeCloseTo(sheetMetalVolume(sm), 5)
    expect([...sheetMetalFeatures(sm).values()].flat().map((f) => f.type)).toEqual(['pad', 'pad', 'pocket', 'pocket'])
  })

  it('holes and pockets after the flanges cut the folded solid', () => {
    const p = built(
      angle({}, [
        { id: 'web_holes', type: 'hole', plane: { type: 'origin', base: 'XY', offset: 't' }, positions: [[20, 25], [20, 75]], diameter: 5, throughAll: true },
        { id: 'flange_hole', type: 'hole', plane: { type: 'origin', base: 'YZ', offset: 'W' }, positions: [[50, 20]], diameter: 6, throughAll: true },
      ]),
    )
    expect(p.volume!).toBeCloseTo(9000 + 400 * Math.PI + 5000 - 2 * Math.PI * 2.5 ** 2 * 2 - Math.PI * 3 ** 2 * 2, 4)
  })
})

// ---------------------------------------------------------------------------
// Settings and route
// ---------------------------------------------------------------------------

const PC: SheetMetalPowerCopies = { path: 'C:\\PowerCopies\\CHAPA_ALMA_ALA.CATPart', webFlange: { ...DEFAULT_POWERCOPIES.webFlange, heightParam: 'Altura' }, web: DEFAULT_POWERCOPIES.web }
const ASD = 'C:\\Modelos\\PROG_ASD_PART.CATPart'
const opts = (o: Partial<CatiaScriptOptions> = {}): CatiaScriptOptions => ({
  target: 'v5',
  flavor: 'vbs',
  createParameters: true,
  createFormulas: true,
  applyColors: true,
  startModel: ASD,
  powerCopies: PC,
  ...o,
})

describe('PowerCopy settings and route', () => {
  it('defaults to the names of the first PowerCopy and migrates old settings', () => {
    expect(DEFAULT_SETTINGS.catia.powerCopies.webFlange).toMatchObject({
      name: 'PowerCopy.1',
      webPlane: 'PLANO_WEB',
      flangeEdge: 'BORDE_FLANGE',
      oppositeEdge: 'BORDE_OPUESTO',
      sideEdge1: 'LATERAL_1',
      sideEdge2: 'LATERAL_2',
      flangePlane: 'PLANO_FLANGE',
      heightParam: 'ALTURA_FLANGE',
      angleParam: '',
    })
    expect(DEFAULT_SETTINGS.catia.powerCopies.web).toMatchObject({ path: '', name: 'PowerCopy.1', webPlane: 'PLANO_WEB', edge1: 'BORDE_1', edge4: 'BORDE_4' })
    // Settings saved with the first input names (Plane.1, Line.2...) take the published names.
    const legacy = migrateSettings({ catia: { powerCopies: { path: 'C:\\pc.CATPart', webFlange: { name: 'PowerCopy.1', webPlane: 'Plane.1', flangeEdge: 'Line.2', oppositeEdge: 'Line.3', sideEdge1: 'Line.1', sideEdge2: 'Line.4', flangePlane: 'Plane.2', heightParam: '' } } } })
    expect(legacy.catia.powerCopies.webFlange).toMatchObject({ webPlane: 'PLANO_WEB', flangeEdge: 'BORDE_FLANGE', heightParam: 'ALTURA_FLANGE' })
    // Settings written before the PowerCopies existed, or with a partial object.
    const old = migrateSettings({ catia: { target: 'v5', saveDirectory: 'C:\\x' } })
    expect(old.catia.saveDirectory).toBe('C:\\x')
    expect(old.catia.powerCopies).toEqual(DEFAULT_POWERCOPIES)
    const partial = migrateSettings({ catia: { powerCopies: { path: 'C:\\pc.CATPart', webFlange: { name: 'PC2', heightParam: ' Altura ' } } } })
    expect(partial.catia.powerCopies.webFlange).toMatchObject({ name: 'PC2', heightParam: 'Altura', webPlane: 'PLANO_WEB' })
    expect(normalizePowerCopies(null)).toEqual(DEFAULT_POWERCOPIES)
    // A patch changes only what it carries.
    const { settings } = applySettingsPatch(partial, { catia: { powerCopies: { webFlange: { angleParam: 'Angulo' } } } })
    expect(settings.catia.powerCopies).toMatchObject({ path: 'C:\\pc.CATPart', webFlange: { name: 'PC2', heightParam: 'Altura', angleParam: 'Angulo' } })
  })

  it('native only for V5 + ASD start model + configured PowerCopy + one flange', () => {
    const part = angle().parts[0]!
    expect(sheetMetalRoute(part, opts())).toMatchObject({ native: true })
    expect(sheetMetalRoute(part, opts({ target: '3dx' }))!.reason).toMatch(/3DEXPERIENCE/)
    expect(sheetMetalRoute(part, opts({ startModel: 'C:\\m\\PART.CATPart' }))!.reason).toMatch(/Sin modelo de inicio ASD/)
    expect(sheetMetalRoute(part, opts({ powerCopies: undefined }))!.reason).toMatch(/sin configurar \(Ajustes › CATIA\)/)
    expect(sheetMetalRoute(part, opts({ powerCopies: { ...PC, webFlange: { ...PC.webFlange, flangePlane: '' } } }))!.reason).toMatch(/falta: Plano del ala/)
    expect(sheetMetalRoute(sheet(RECT, [{ edge: 1, height: 30 }, { edge: 3, height: 30 }]).parts[0]!, opts())!.reason).toMatch(/tiene 2 alas/)
    // A web without flanges: the "web only" PowerCopy, in its own CATPart or in the same one.
    const web = sheet(RECT, []).parts[0]!
    expect(sheetMetalRoute(web, opts())).toMatchObject({ native: true, reason: expect.stringMatching(/Alma con la PowerCopy.*CHAPA_ALMA_ALA/) })
    expect(sheetMetalRoute(web, opts({ powerCopies: { ...PC, web: { ...PC.web, path: 'C:\\pc\\ALMA.CATPart' } } }))!.reason).toMatch(/ALMA\.CATPart/)
    expect(sheetMetalRoute(web, opts({ powerCopies: { ...PC, web: { ...PC.web, edge3: '' } } }))!.reason).toMatch(/«Alma» incompleta.*Borde 3/)
    expect(sheetMetalRoute(web, opts({ powerCopies: { ...PC, path: '' } }))!.reason).toMatch(/sin configurar/)
  })
})

// ---------------------------------------------------------------------------
// CATIA: generated script against the mock
// ---------------------------------------------------------------------------

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cima-sm-'))
const mockJs = fs.readFileSync(path.resolve('tests/fixtures/mock-catia.js'), 'utf8')

interface SmReport {
  calls: string
  puts: string
  values: string
  imported: string
  bodies: string
  instances: number
  conf: number
  thickness: number
  hidden: number
  opened: number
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
  const report = JSON.parse(mockLine.slice(8)) as { problems: string[]; features: number; sm: SmReport }
  report.problems = report.problems.filter(Boolean)
  const logs = (level: string) => events.filter((e): e is Extract<CatiaScriptEvent, { t: 'log' }> => e.t === 'log' && e.level === level).map((e) => e.msg)
  const feature = (id: string) => events.find((e): e is Extract<CatiaScriptEvent, { t: 'feature' }> => e.t === 'feature' && e.feature === id)
  return { events, report, out, logs, feature }
}

/** Thickness table of the mock start model: standard, thickness, minimum and default bend radius. */
const TABLE = 'CHAPA-D010,1,1.5,2;CHAPA-D020,2,3,3;CHAPA-D030,3,4.5,4.5'
const INPUTS = 'PLANO_WEB|BORDE_FLANGE|LATERAL_1|BORDE_OPUESTO|LATERAL_2|PLANO_FLANGE'
const VOLUME = 9000 + 400 * Math.PI + 5000
const asdStart = (headerRow = 0, underSmp = false) => `MockAsdStart "${TABLE}", ${headerRow}, ${underSmp ? 'True' : 'False'}\r\n`
const powerCopy = (params = 'Altura', flags = '', angleDeg = 90, volume = VOLUME) => `MockPowerCopy "PowerCopy.1", "${INPUTS}", "${params}", "${flags}", ${angleDeg}, ${volume}\r\n`

const WITH_HOLES = [{ id: 'taladros', name: 'Taladros', type: 'hole', plane: { type: 'origin', base: 'XY', offset: 't' }, positions: [[20, 25], [20, 75]], diameter: 5, throughAll: true }]

describe.skipIf(!isWin)('CATIA: web + flange through the PowerCopy (mock)', () => {
  it('compiles (external script and macro)', () => {
    const file = path.join(tmp, 'native.vbs')
    writeScript(file, generateScript({ model: angle({}, WITH_HOLES), overrides: {}, options: opts() }))
    execFileSync('cscript.exe', ['//nologo', '//U', file, '--check'], { windowsHide: true, timeout: 20000 })
    const macro = generateScript({ model: angle(), overrides: {}, options: opts({ flavor: 'catscript' }) })
    expect(macro).toContain('Sub CATMain()')
    writeScript(path.join(tmp, 'native.catvbs.vbs'), macro)
    execFileSync('cscript.exe', ['//nologo', '//U', path.join(tmp, 'native.catvbs.vbs')], { windowsHide: true, timeout: 20000 })
  })

  it('selects the standard, creates the inputs and instantiates the PowerCopy; later holes go on the same body', () => {
    const vbs = generateScript({ model: angle({}, WITH_HOLES), overrides: {}, options: opts() })
    expect(vbs).toContain('CimaSmStandard "CHAPA-D020", 2, 3')
    expect(vbs).toContain('Set pw = CimaSmPlane(hb, "CIMA_Alma_Plano", 0, 0, 1, 0)')
    expect(vbs).toContain('Set l1 = CimaSmLine(hb, "CIMA_Alma_Borde_Ala", 50, -5, 0, 50, 105, 0)')
    expect(vbs).toContain('Set pf = CimaSmPlane(hb, "CIMA_Ala_Plano", -1, 0, 0, -50)')
    expect(vbs).toContain(
      'If CimaSmInstantiate("C:\\PowerCopies\\CHAPA_ALMA_ALA.CATPart", "PowerCopy.1", Array("PLANO_WEB", "BORDE_FLANGE", "LATERAL_1", "BORDE_OPUESTO", "LATERAL_2", "PLANO_FLANGE"), Array(pw, l1, l0, l3, l2, pf), Array("Altura"), Array("30mm")) Then',
    )
    const { report, out, logs, feature } = runWithMock('native', vbs, asdStart() + powerCopy())
    expect(report.problems, out).toEqual([])
    expect(logs('error'), out).toEqual([])
    expect(report.sm.calls).toBe('BeginInstanceFactory|BeginInstantiate|Instantiate|EndInstantiate|EndInstanceFactory')
    expect(report.sm.puts).toBe('PLANO_WEB=CIMA_Alma_Plano|BORDE_FLANGE=CIMA_Alma_Borde_Ala|LATERAL_1=CIMA_Alma_Lateral_1|BORDE_OPUESTO=CIMA_Alma_Borde_Opuesto|LATERAL_2=CIMA_Alma_Lateral_2|PLANO_FLANGE=CIMA_Ala_Plano')
    expect(report.sm.values).toBe('Altura=30mm')
    expect(report.sm.instances).toBe(1)
    // Standard CHAPA-D020 is the second row of the table: configuration 2, thickness 2.
    expect(report.sm.conf).toBe(2)
    expect(report.sm.thickness).toBe(2)
    // Inputs in Imported_Elements: 2 planes, 4 lines and their 8 (hidden) end points.
    const imported = report.sm.imported.split('|')
    expect(imported).toEqual(expect.arrayContaining(['CIMA_Alma_Plano', 'CIMA_Ala_Plano', 'CIMA_Alma_Borde_Ala', 'CIMA_Alma_Borde_Opuesto', 'CIMA_Alma_Lateral_1', 'CIMA_Alma_Lateral_2', 'CIMA_Alma_Borde_Ala_Inicio']))
    expect(imported).toHaveLength(14)
    expect(report.sm.hidden).toBe(8)
    expect(feature('alma')).toMatchObject({ status: 'ok', msg: expect.stringContaining('Web.1, Surfacic Flange.1') })
    expect(feature('ala')).toMatchObject({ status: 'ok' })
    expect(feature('taladros.1')).toMatchObject({ status: 'ok' })
    // No Part Design web or flange (only the two hole features).
    expect(report.features).toBe(2)
    expect(logs('info').join('\n')).toMatch(/configuracion 2 \(CHAPA-D020\): espesor 2 mm comprobado/)
    expect(logs('info').join('\n')).toMatch(/volumen en CATIA 15256[.,]6 mm3, en CIMA 15256[.,]6 mm3 \(coinciden\)/)
    expect(logs('info').join('\n')).toMatch(/PutInputData "BORDE_FLANGE" <- CIMA_Alma_Borde_Ala \(objeto\)/)
  })

  it('falls back to a reference when PutInputData refuses the object', () => {
    const { report, out, logs } = runWithMock('native-ref', generateScript({ model: angle(), overrides: {}, options: opts() }), asdStart() + powerCopy('Altura', 'refOnly'))
    expect(report.problems, out).toEqual([])
    expect(logs('error'), out).toEqual([])
    expect(report.sm.puts.split('|').every((p) => p.endsWith('(ref)'))).toBe(true)
    expect(logs('info').join('\n')).toMatch(/\(referencia; con el objeto: A reference is expected/)
  })

  it('missing published parameters are warnings, not errors; without parameters the height stays the PowerCopy\'s', () => {
    const r1 = runWithMock('native-noparam', generateScript({ model: angle(), overrides: {}, options: opts() }), asdStart() + powerCopy(''))
    expect(r1.report.problems, r1.out).toEqual([])
    expect(r1.logs('error'), r1.out).toEqual([])
    expect(r1.logs('warn').join('\n')).toMatch(/no existe el parametro publicado "Altura"/)
    expect(r1.report.sm.instances).toBe(1)
    const none = { ...PC, webFlange: { ...PC.webFlange, heightParam: '' } }
    const vbs = generateScript({ model: angle(), overrides: {}, options: opts({ powerCopies: none }) })
    expect(vbs).toContain('Array(), Array()) Then')
    const r2 = runWithMock('native-none', vbs, asdStart() + powerCopy(''))
    expect(r2.report.problems, r2.out).toEqual([])
    expect(r2.logs('warn').join('\n')).toMatch(/sin parámetros publicados|sin par.metros publicados/)
    expect(r2.report.sm.values).toBe('')
  })

  it('a failing input is reported with CATIA\'s text and the web and flange are built with Part Design', () => {
    const { report, out, logs, feature } = runWithMock(
      'native-badinput',
      generateScript({ model: angle({}, WITH_HOLES), overrides: {}, options: opts() }),
      asdStart() + powerCopy('Altura', 'failInput=BORDE_OPUESTO'),
    )
    expect(report.problems, out).toEqual([])
    const errors = logs('error').join('\n')
    expect(errors).toMatch(/PutInputData "BORDE_OPUESTO" <- CIMA_Alma_Borde_Opuesto: con el objeto Input BORDE_OPUESTO is not an input of the reference/)
    expect(errors).toMatch(/no se ha instanciado; el alma y el ala se construyen como s.lido de Part Design/)
    // The instantiation was closed properly and nothing was instantiated.
    expect(report.sm.calls).toBe('BeginInstanceFactory|BeginInstantiate|EndInstantiate|EndInstanceFactory')
    expect(report.sm.instances).toBe(0)
    // Part Design fallback: web pad, flange pad, then the holes.
    expect(feature('alma')).toMatchObject({ status: 'ok' })
    expect(feature('ala')).toMatchObject({ status: 'ok' })
    expect(feature('taladros.1')).toMatchObject({ status: 'ok' })
    expect(report.features).toBe(4)
  })

  it('opens the CATPart of the PowerCopies when BeginInstanceFactory needs it, and reports a new body', () => {
    const r = runWithMock('native-open', generateScript({ model: angle({}, WITH_HOLES), overrides: {}, options: opts() }), asdStart() + powerCopy('Altura', 'needOpen|newBody'))
    expect(r.report.problems, r.out).toEqual([])
    expect(r.logs('error'), r.out).toEqual([])
    expect(r.report.sm.opened).toBe(1)
    expect(r.report.sm.calls).toBe('BeginInstanceFactory|BeginInstanceFactory|BeginInstantiate|Instantiate|EndInstantiate|EndInstanceFactory|Close')
    expect(r.report.sm.bodies).toBe('CIMA_Chapa')
    expect(r.logs('warn').join('\n')).toMatch(/ha creado el cuerpo «Body\.2»/)
    expect(r.feature('taladros.2')).toMatchObject({ status: 'ok' })
  })

  it('a missing CATPart or a failed Instantiate falls back to Part Design', () => {
    const a = runWithMock('native-nofile', generateScript({ model: angle(), overrides: {}, options: opts() }), asdStart() + powerCopy('Altura', 'noFile'))
    expect(a.report.problems, a.out).toEqual([])
    expect(a.logs('error').join('\n')).toMatch(/no se encuentra el CATPart de las PowerCopies: C:\\PowerCopies\\CHAPA_ALMA_ALA\.CATPart/)
    expect(a.report.sm.calls).toBe('')
    expect(a.feature('ala')).toMatchObject({ status: 'ok' })
    const b = runWithMock('native-noinst', generateScript({ model: angle(), overrides: {}, options: opts() }), asdStart() + powerCopy('Altura', 'failInstantiate'))
    expect(b.report.problems, b.out).toEqual([])
    expect(b.logs('error').join('\n')).toMatch(/InstanceFactory\.Instantiate: The instantiation failed/)
    expect(b.report.sm.calls).toBe('BeginInstanceFactory|BeginInstantiate|Instantiate|EndInstantiate|EndInstanceFactory')
    expect(b.feature('alma')).toMatchObject({ status: 'ok' })
  })

  it('thickness table: column names on row 1, table under the Sheet Metal Parameter, unknown standard, no table', () => {
    const vbs = generateScript({ model: angle(), overrides: {}, options: opts() })
    const h1 = runWithMock('dt-header1', vbs, asdStart(1) + powerCopy())
    expect(h1.report.problems, h1.out).toEqual([])
    expect([h1.report.sm.conf, h1.report.sm.thickness]).toEqual([2, 2])
    const smp = runWithMock('dt-smp', vbs, asdStart(0, true) + powerCopy())
    expect([smp.report.sm.conf, smp.report.sm.thickness]).toEqual([2, 2])
    const other = angle()
    other.parts[0]!.sheetMetal!.standard = 'CHAPA-X99'
    const unknown = runWithMock('dt-unknown', generateScript({ model: other, overrides: {}, options: opts() }), asdStart() + powerCopy())
    expect(unknown.logs('warn').join('\n')).toMatch(/el estandar CHAPA-X99 no esta en la tabla «SheetMetal Thickness Table»; se busca una fila de espesor 2 mm/)
    expect([unknown.report.sm.conf, unknown.report.sm.thickness]).toEqual([2, 2])
    // The standard is found but its thickness is not the model's: the check through the Thickness parameter says so.
    const thick = angle()
    thick.parts[0]!.parameters.find((p) => p.name === 't')!.value = 2.5
    const wrong = runWithMock('dt-wrongthickness', generateScript({ model: thick, overrides: {}, options: opts() }), asdStart() + powerCopy())
    expect(wrong.logs('error').join('\n')).toMatch(/el parametro Thickness vale 2 mm y no 2[.,]5 mm/)
    thick.parts[0]!.sheetMetal!.standard = 'CHAPA-X99'
    const none = runWithMock('dt-nothickness', generateScript({ model: thick, overrides: {}, options: opts() }), asdStart() + powerCopy())
    expect(none.logs('error').join('\n')).toMatch(/no tiene el estandar CHAPA-X99 ni una fila de espesor 2[.,]5 mm/)
    // Without a standard in the model, the first row of the model's thickness.
    const noStd = angle()
    delete noStd.parts[0]!.sheetMetal!.standard
    const byT = runWithMock('dt-bythickness', generateScript({ model: noStd, overrides: {}, options: opts() }), asdStart() + powerCopy())
    expect([byT.report.sm.conf, byT.report.sm.thickness]).toEqual([2, 2])
    const noTable = runWithMock('dt-none', vbs, powerCopy())
    expect(noTable.report.problems, noTable.out).toEqual([])
    expect(noTable.logs('warn').join('\n')).toMatch(/no tiene tabla de espesores/)
    expect(noTable.report.sm.instances).toBe(1)
  })

  it('bend radius of the standard different from the model: warning', () => {
    const m = angle()
    m.parts[0]!.parameters.find((p) => p.name === 'r')!.value = 4
    const r = runWithMock('radius', generateScript({ model: m, overrides: {}, options: opts() }), asdStart() + powerCopy('Altura', '', 90, 0))
    expect(r.logs('warn').join('\n')).toMatch(/radio de plegado de la chapa en CATIA es 3 mm y en CIMA 4 mm/)
  })

  it('open flange and "down" flange: the inputs follow the angle and the side', () => {
    const open = angle({ angle: 120 })
    const r = runWithMock('native-open-angle', generateScript({ model: open, overrides: {}, options: opts() }), asdStart() + powerCopy('Altura', '', 120, 0))
    expect(r.report.problems, r.out).toEqual([])
    expect(r.report.sm.instances).toBe(1)
    const down = angle({ side: 'down' })
    const vbs = generateScript({ model: down, overrides: {}, options: opts() })
    expect(vbs).toContain('Set pw = CimaSmPlane(hb, "CIMA_Alma_Plano", 0, 0, -1, -2)')
    const d = runWithMock('native-down', vbs, asdStart() + powerCopy())
    expect(d.report.problems, d.out).toEqual([])
    expect(d.report.sm.instances).toBe(1)
    // Settings can reverse the normals (settling the material side after the first real test).
    const inv = generateScript({ model: angle(), overrides: {}, options: opts({ powerCopies: { ...PC, webFlange: { ...PC.webFlange, invertWebPlane: true, invertFlangePlane: true } } }) })
    expect(inv).toContain('Set pw = CimaSmPlane(hb, "CIMA_Alma_Plano", 0, 0, -1, 0)')
    expect(inv).toContain('Set pf = CimaSmPlane(hb, "CIMA_Ala_Plano", 1, 0, 0, 50)')
  })

  it('web without flanges through the "web only" PowerCopy, from its own CATPart', () => {
    const pc = { ...PC, web: { ...PC.web, path: 'C:\\PowerCopies\\ALMA.CATPart' } }
    const vbs = generateScript({ model: sheet(RECT, []), overrides: {}, options: opts({ powerCopies: pc }) })
    expect(vbs).toContain('If CimaSmInstantiate("C:\\PowerCopies\\ALMA.CATPart", "PowerCopy.1", Array("PLANO_WEB", "BORDE_1", "BORDE_2", "BORDE_3", "BORDE_4"), Array(pw, l0, l1, l2, l3), Array(), Array()) Then')
    const { report, out, logs, feature } = runWithMock('native-web', vbs, asdStart() + 'MockPowerCopy "PowerCopy.1", "PLANO_WEB|BORDE_1|BORDE_2|BORDE_3|BORDE_4", "", "", 90, 10000\r\n')
    expect(report.problems, out).toEqual([])
    expect(logs('error'), out).toEqual([])
    expect(report.sm.puts).toBe('PLANO_WEB=CIMA_Alma_Plano|BORDE_1=CIMA_Alma_Borde_1|BORDE_2=CIMA_Alma_Borde_2|BORDE_3=CIMA_Alma_Borde_3|BORDE_4=CIMA_Alma_Borde_4')
    expect(report.sm.instances).toBe(1)
    expect(report.features).toBe(0)
    expect(feature('web')).toMatchObject({ status: 'ok', msg: expect.stringContaining('Web.1') })
    expect(logs('info').join('\n')).toMatch(/volumen en CATIA 10000 mm3, en CIMA 10000 mm3 \(coinciden\)/)
  })

  it('Part Design when the route is not native: 3DEXPERIENCE, no PowerCopy, two flanges; trims of a skewed end', () => {
    const noPc = runWithMock('pd-nopc', generateScript({ model: angle(), overrides: {}, options: opts({ powerCopies: undefined }) }), asdStart())
    expect(noPc.report.problems, noPc.out).toEqual([])
    expect(noPc.logs('info').join('\n')).toMatch(/PowerCopies de chapa sin configurar/)
    expect(noPc.report.sm.calls).toBe('')
    expect([noPc.feature('alma')?.status, noPc.feature('ala')?.status]).toEqual(['ok', 'ok'])
    const u = sheet(RECT, [{ edge: 1, height: 30 }, { edge: 3, height: 30 }])
    const two = runWithMock('pd-two', generateScript({ model: u, overrides: {}, options: opts() }), asdStart() + powerCopy())
    expect(two.logs('info').join('\n')).toMatch(/esta pieza tiene 2 alas/)
    expect(two.report.sm.instances).toBe(0)
    expect(two.report.features).toBe(3)
    const t3dx = generateScript({ model: angle(), overrides: {}, options: opts({ target: '3dx' }) })
    expect(t3dx).not.toContain('CimaSmInstantiate("')
    expect(t3dx).toContain('3DEXPERIENCE: las PowerCopies de chapa solo se instancian en CATIA V5')
    const trap = sheet([[0, 0], [50, 0], [40, 100], [0, 100]], [{ edge: 1, height: 30 }])
    const tr = runWithMock('pd-trap', generateScript({ model: trap, overrides: {}, options: opts({ powerCopies: undefined }) }), asdStart())
    expect(tr.report.problems, tr.out).toEqual([])
    expect(tr.events.filter((e) => e.t === 'feature').map((e) => (e as { feature: string; status: string }).feature + ':' + (e as { status: string }).status)).toEqual([
      'web:ok',
      'f0:ok',
      'f0.1:ok',
      'f0.2:ok',
    ])
  })

  it('in-place rebuild removes the CIMA inputs and the CIMA_ bodies of a previous build', () => {
    const vbs = generateScript({ model: angle(), overrides: {}, options: opts({ inPlace: true, startModel: undefined }) })
    expect(vbs).toContain('CimaClearPart doc, ed, prt,')
    expect(vbs).toContain('CimaSmInstantiate(')
    const r = runWithMock('inplace', vbs, powerCopy())
    expect(r.report.problems, r.out).toEqual([])
    expect(r.report.sm.instances).toBe(1)
  })
})
