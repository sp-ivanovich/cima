/**
 * FEM solver validation against closed-form results (beam theory, axial bar) and equilibrium checks.
 * Coarse voxel grids keep the tests fast.
 */
import { describe, expect, it } from 'vitest'
import { hexIncompatible, vonMises } from '../src/shared/fem/element'
import { FemSetupError, probe, solveStudy } from '../src/shared/fem/study'
import { CancelledError } from '../src/shared/fem/pcg'
import type { FemMaterial, FemSolveInput } from '../src/shared/fem/types'
import { boxMesh } from './fem-helpers'

const AL: FemMaterial = { name: 'Al', E: 70000, nu: 0.33, yield: 276, density: 2700 }
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b)

describe('hexahedron with incompatible modes', () => {
  const el = hexIncompatible([1, 1.5, 2], 70000, 0.3)
  const K = el.K
  it('is symmetric and has the six rigid-body modes in its null space', () => {
    for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) expect(K[i * 24 + j]).toBeCloseTo(K[j * 24 + i]!, 6)
    const corners = Array.from({ length: 8 }, (_, a) => [(a & 1) * 1, ((a >> 1) & 1) * 1.5, ((a >> 2) & 1) * 2])
    const modes: Array<(p: number[]) => number[]> = [
      () => [1, 0, 0],
      () => [0, 1, 0],
      () => [0, 0, 1],
      (p) => [0, -p[2]!, p[1]!],
      (p) => [p[2]!, 0, -p[0]!],
      (p) => [-p[1]!, p[0]!, 0],
    ]
    const scale = Math.max(...Array.from(K).map(Math.abs))
    for (const mode of modes) {
      const u = corners.flatMap((p) => mode(p))
      for (let i = 0; i < 24; i++) {
        let f = 0
        for (let j = 0; j < 24; j++) f += K[i * 24 + j]! * u[j]!
        expect(Math.abs(f) / scale).toBeLessThan(1e-9)
      }
    }
  })

  it('passes the patch test: a uniform strain gives the same stress at every corner', () => {
    // u = (1e-3·x, −2e-4·y, 5e-4·z + 3e-4·x)
    const u: number[] = []
    for (let a = 0; a < 8; a++) {
      const p = [(a & 1) * 1, ((a >> 1) & 1) * 1.5, ((a >> 2) & 1) * 2]
      u.push(1e-3 * p[0]!, -2e-4 * p[1]!, 5e-4 * p[2]! + 3e-4 * p[0]!)
    }
    const sig = (p: number) => Array.from({ length: 6 }, (_, r) => u.reduce((s, x, q) => s + el.S[p * 144 + r * 24 + q]! * x, 0))
    const ref = sig(8)
    for (let p = 0; p < 8; p++) sig(p).forEach((v, r) => expect(v).toBeCloseTo(ref[r]!, 6))
    expect(vonMises(ref)).toBeGreaterThan(0)
  })
})

describe('cantilever 100 × 10 × 10 mm (aluminium, 100 N at the free end)', () => {
  const L = 100
  const b = 10
  const t = 10
  const F = 100
  const I = (b * t ** 3) / 12
  const input: FemSolveInput = {
    mesh: boxMesh([0, 0, 0], [L, b, t]),
    material: AL,
    fixtures: [{ kind: 'fixed', faces: [0] }],
    loads: [{ kind: 'force', value: F, direction: '-Z', faces: [1] }],
    h: 1,
  }
  const { result, fields } = solveStudy(input)

  it('tip deflection ≈ FL³/3EI', () => {
    const theory = (F * L ** 3) / (3 * AL.E * I) // 0.571 mm
    const tip = probe(fields, [L, b / 2, t / 2]).disp[2]
    expect(result.converged).toBe(true)
    expect(rel(-tip, theory)).toBeLessThan(0.05)
    expect(rel(result.maxDisplacement.value, theory)).toBeLessThan(0.05)
  })

  it('bending stress ≈ Mc/I: 60 MPa at the root, 30 MPa at mid-span', () => {
    const root = (F * L * (t / 2)) / I
    expect(rel(result.maxVonMises.value, root)).toBeLessThan(0.15)
    expect(result.maxVonMises.at[0]).toBeLessThan(0.1 * L)
    const mid = probe(fields, [L / 2, b / 2, t]).vonMises
    expect(rel(mid, root / 2)).toBeLessThan(0.05)
    expect(result.minSafetyFactor).toBeCloseTo(AL.yield / result.maxVonMises.value, 9)
  })

  it('reactions balance the load', () => {
    expect(result.applied[2]).toBeCloseTo(-F, 6)
    expect(result.reaction[2]).toBeCloseTo(F, 1)
    expect(result.equilibriumError).toBeLessThan(1e-3)
  })

  it('samples the fields at surface points', () => {
    const r = solveStudy({ ...input, h: 2, samplePoints: Float32Array.from([L, 0, t, 0, 0, 0, L / 2, b / 2, t]) }).result
    expect(r.samples).not.toBeNull()
    const s = r.samples!
    expect(s.disp[2]).toBeLessThan(-0.5)
    expect(Math.abs(s.disp[5]!)).toBeLessThan(1e-9)
    expect(s.vonMises[2]).toBeGreaterThan(20)
  })
})

describe('thin plate in bending (2 mm, two elements across)', () => {
  it('tip deflection ≈ FL³/3EI', () => {
    const L = 100
    const b = 10
    const t = 2
    const F = 1
    const { result, fields } = solveStudy({
      mesh: boxMesh([0, 0, 0], [L, b, t]),
      material: AL,
      fixtures: [{ kind: 'fixed', faces: [0] }],
      loads: [{ kind: 'force', value: F, direction: '-Z', faces: [1] }],
      h: 1,
    })
    const theory = (F * L ** 3) / (3 * AL.E * ((b * t ** 3) / 12)) // 0.714 mm
    expect(result.converged).toBe(true)
    expect(rel(-probe(fields, [L, b / 2, t / 2]).disp[2], theory)).toBeLessThan(0.06)
  })
})

describe('axial bar on three sliding symmetry planes', () => {
  const L = 100
  const A = 100
  const F = 1000
  const base: FemSolveInput = {
    mesh: boxMesh([0, 0, 0], [L, 10, 10]),
    material: AL,
    fixtures: [
      { kind: 'sliding', faces: [0] },
      { kind: 'sliding', faces: [2] },
      { kind: 'sliding', faces: [4] },
    ],
    loads: [{ kind: 'force', value: F, direction: '+X', faces: [1] }],
    h: 2,
  }

  it('σ = F/A and δ = FL/EA', () => {
    const { result, fields } = solveStudy(base)
    expect(result.converged).toBe(true)
    const mid = probe(fields, [L / 2, 5, 5])
    expect(rel(mid.vonMises, F / A)).toBeLessThan(0.01)
    expect(rel(probe(fields, [L, 5, 5]).disp[0], (F * L) / (AL.E * A))).toBeLessThan(0.01)
    // Free lateral contraction (Poisson) at the far corner.
    expect(rel(probe(fields, [L / 2, 10, 10]).disp[1], ((-AL.nu * F) / (AL.E * A)) * 10)).toBeLessThan(0.01)
    expect(result.equilibriumError).toBeLessThan(1e-3)
  })

  it('a pressure acts normal to the face: total force = p·A', () => {
    const { result } = solveStudy({ ...base, loads: [{ kind: 'pressure', value: 10, direction: 'normal', faces: [1] }] })
    expect(result.applied[0]).toBeCloseTo(-10 * A, 6)
    expect(Math.abs(result.applied[1]) + Math.abs(result.applied[2])).toBeLessThan(1e-9)
    expect(rel(result.maxVonMises.value, 10)).toBeLessThan(0.01)
  })

  it('"normal" forces point into the part', () => {
    const { result } = solveStudy({ ...base, loads: [{ kind: 'force', value: 500, direction: 'normal', faces: [1] }] })
    expect(result.applied[0]).toBeCloseTo(-500, 6)
  })
})

describe('own weight and set-up checks', () => {
  it('reactions carry the weight ρ·V·g', () => {
    const { result } = solveStudy({
      mesh: boxMesh([0, 0, 0], [100, 20, 10]),
      material: { ...AL, density: 2700 },
      fixtures: [{ kind: 'fixed', faces: [4] }],
      loads: [],
      gravity: true,
      h: 2.5,
    })
    const W = 2700 * 100 * 20 * 10 * 1e-9 * 9.80665
    expect(result.applied[2]).toBeCloseTo(-W, 6)
    expect(result.reaction[2]).toBeCloseTo(W, 3)
  })

  it('flags an unconstrained part (mechanism)', () => {
    const run = () =>
      solveStudy({
        mesh: boxMesh([0, 0, 0], [50, 10, 10]),
        material: AL,
        fixtures: [{ kind: 'sliding', faces: [4] }],
        loads: [{ kind: 'force', value: 10, direction: '-Z', faces: [5] }],
        h: 2.5,
      })
    expect(run).toThrow(FemSetupError)
    expect(run).toThrow(/no está bien sujeta/)
  })

  it('needs a fixture', () => {
    expect(() => solveStudy({ mesh: boxMesh([0, 0, 0], [10, 10, 10]), material: AL, fixtures: [], loads: [], h: 2 })).toThrow(/fijación/)
  })

  it('can be cancelled', () => {
    expect(() =>
      solveStudy(
        {
          mesh: boxMesh([0, 0, 0], [100, 10, 10]),
          material: AL,
          fixtures: [{ kind: 'fixed', faces: [0] }],
          loads: [{ kind: 'force', value: 1, direction: '-Z', faces: [1] }],
          h: 1,
        },
        { shouldCancel: () => true },
      ),
    ).toThrow(CancelledError)
  })

  it('reports progress', () => {
    const phases = new Set<string>()
    solveStudy(
      {
        mesh: boxMesh([0, 0, 0], [40, 10, 10]),
        material: AL,
        fixtures: [{ kind: 'fixed', faces: [0] }],
        loads: [{ kind: 'force', value: 1, direction: '-Z', faces: [1] }],
        h: 2,
      },
      { onProgress: (p) => phases.add(p.phase) },
    )
    expect([...phases]).toEqual(['mesh', 'setup', 'solve', 'post'])
  })
})
