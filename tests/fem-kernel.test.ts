/**
 * FEM on a real part: the "Escuadra en L" example built and meshed by OpenCascade (as the geometry worker
 * does), base face fixed and a load on the inner face of the vertical leg.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import path from 'node:path'
import opencascade from 'replicad-opencascadejs'
import { setOC, type Shape3D } from 'replicad'
import { buildModel } from '../src/kernel/builder'
import { EXAMPLE_BRACKET } from '../src/shared/model/examples'
import { faceSignatures, meshVolume } from '../src/shared/fem/geometry'
import { materialById } from '../src/shared/fem/materials'
import { solveStudy } from '../src/shared/fem/study'
import type { SurfaceMesh } from '../src/shared/fem/types'

let mesh: SurfaceMesh

beforeAll(async () => {
  const wasm = path.resolve('node_modules/replicad-opencascadejs/dist/replicad_single.wasm')
  const OC = await (opencascade as unknown as (o: object) => Promise<unknown>)({ locateFile: () => wasm })
  setOC(OC as Parameters<typeof setOC>[0])
  const shape = buildModel(EXAMPLE_BRACKET).parts[0]!.shape as Shape3D
  const m = shape.mesh({ tolerance: 0.05, angularTolerance: 0.2 })
  mesh = {
    vertices: Float32Array.from(m.vertices),
    triangles: Uint32Array.from(m.triangles),
    faceGroups: m.faceGroups.map((g) => ({ start: g.start, count: g.count, faceId: g.faceId })),
  }
}, 60_000)

describe('FEM of the L bracket example', () => {
  it('kernel meshes are closed and oriented outwards', () => {
    const v = meshVolume(mesh)
    // 80×6×40 base + 6×54×40 leg + inner fillet − holes ≈ 32 000 mm³.
    expect(v).toBeGreaterThan(29000)
    expect(v).toBeLessThan(33500)
  })

  it('solves the base fixed and a load on the leg', () => {
    const faces = [...faceSignatures(mesh).values()]
    const base = faces.filter((f) => f.normal[2] < -0.99).sort((a, b) => b.area - a.area)[0]!
    const leg = faces.filter((f) => f.normal[0] > 0.99 && f.centroid[0] < 10).sort((a, b) => b.area - a.area)[0]!
    expect(base.centroid[2]).toBeCloseTo(0, 3)
    expect(leg.centroid[0]).toBeCloseTo(6, 3)
    const { result } = solveStudy({
      mesh,
      material: materialById('al-6061-t6')!,
      fixtures: [{ kind: 'fixed', faces: [base.faceId] }],
      loads: [{ kind: 'force', value: 500, direction: 'normal', faces: [leg.faceId] }],
      targetElements: 8000,
    })
    expect(result.converged).toBe(true)
    expect(result.applied[0]).toBeCloseTo(-500, 6)
    expect(result.equilibriumError).toBeLessThan(2e-3)
    // Leg as a cantilever: σ ≈ M/W ≈ 60–75 MPa at its root; tip deflection a few tenths of a millimetre.
    expect(result.maxVonMises.value).toBeGreaterThan(45)
    expect(result.maxVonMises.value).toBeLessThan(160)
    expect(result.maxVonMises.at[2]).toBeLessThan(15)
    expect(result.maxDisplacement.value).toBeGreaterThan(0.12)
    expect(result.maxDisplacement.value).toBeLessThan(0.6)
    expect(result.maxDisplacement.at[2]).toBeGreaterThan(50)
    expect(result.wallElements).toBeGreaterThanOrEqual(2)
  }, 60_000)
})
