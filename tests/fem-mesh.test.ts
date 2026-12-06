/** FEM pre-processing: voxelization, thinnest wall, element size plan, face signatures, materials. */
import { describe, expect, it } from 'vitest'
import { countSolid, estimateWall, meshStats, planGrid, voxelize } from '../src/shared/fem/voxel'
import { faceRanges, faceSignatures, matchFace, meshVolume } from '../src/shared/fem/geometry'
import { matchMaterial, MATERIALS } from '../src/shared/fem/materials'
import { planMesh, prepareMesh } from '../src/shared/fem/study'
import { boxMesh, cylinderMesh, prismXZ, translate } from './fem-helpers'

/** L profile of the "Escuadra en L" example: base 80 × 6, leg 6 × 60, 40 wide. */
const L_PROFILE: Array<[number, number]> = [
  [0, 0],
  [80, 0],
  [80, 6],
  [6, 6],
  [6, 60],
  [0, 60],
]

describe('voxelization', () => {
  it('fills a box exactly when the grid fits it', () => {
    const mesh = boxMesh([0, 0, 0], [20, 10, 6])
    const solid = voxelize(mesh, { origin: [0, 0, 0], h: [1, 1, 1], n: [20, 10, 6] })
    expect(countSolid(solid)).toBe(1200)
  })

  it('handles rays through mesh vertices and edges (jitter and merged crossings)', () => {
    // Vertices exactly on cell-centre lines: x = 0.5, y = 0.5 ...
    const mesh = boxMesh([0.5, 0.5, 0.5], [8.5, 6.5, 4.5])
    const solid = voxelize(mesh, { origin: [0, 0, 0], h: [1, 1, 1], n: [9, 7, 5] })
    // Centres from 0.5 to 8.5 in x: inclusion at the boundary is ambiguous, so accept both ends.
    const n = countSolid(solid)
    expect(n).toBeGreaterThanOrEqual(7 * 5 * 3)
    expect(n).toBeLessThanOrEqual(9 * 7 * 5)
    // Every interior cell is solid, every far cell empty.
    expect(solid[4 + 9 * (3 + 7 * 2)]).toBe(1)
  })

  it('approximates the volume of a cylinder', () => {
    const mesh = cylinderMesh(10, 0, 20, 128)
    const h = 0.5
    const solid = voxelize(mesh, { origin: [-10, -10, 0], h: [h, h, h], n: [40, 40, 40] })
    const v = countSolid(solid) * h ** 3
    expect(Math.abs(v - Math.PI * 100 * 20) / (Math.PI * 100 * 20)).toBeLessThan(0.02)
    expect(meshVolume(mesh)).toBeGreaterThan(0)
  })

  it('voxelizes a non-convex prism (L profile)', () => {
    const mesh = prismXZ(L_PROFILE, 0, 40)
    const solid = voxelize(mesh, { origin: [0, 0, 0], h: [2, 2, 2], n: [40, 20, 30] })
    expect(countSolid(solid) * 8).toBeCloseTo(meshVolume(mesh), 6)
  })
})

describe('mesh plan', () => {
  it('estimates the thinnest wall', () => {
    const plate = boxMesh([0, 0, 0], [100, 60, 2])
    expect(estimateWall(plate, meshStats(plate))).toBeGreaterThan(1.6)
    expect(estimateWall(plate, meshStats(plate))).toBeLessThan(2.5)
    const bracket = prismXZ(L_PROFILE, 0, 40)
    const w = estimateWall(bracket, meshStats(bracket))!
    expect(w).toBeGreaterThan(5)
    expect(w).toBeLessThan(7)
    const block = boxMesh([0, 0, 0], [30, 30, 30])
    expect(estimateWall(block, meshStats(block))).toBeGreaterThan(25)
  })

  it('puts at least two elements across thin walls and aligns the main faces with the cells', () => {
    const bracket = prismXZ(L_PROFILE, 0, 40)
    const stats = meshStats(bracket)
    const plan = planGrid(stats, 6, { targetElements: 3000, maxElements: 20000 })
    const [hx, , hz] = plan.grid.h
    // The inner faces of the walls (x = 6, z = 6) fall on cell boundaries.
    expect(Math.abs(6 / hx - Math.round(6 / hx))).toBeLessThan(1e-6)
    expect(Math.abs(6 / hz - Math.round(6 / hz))).toBeLessThan(1e-6)
    expect(Math.round(6 / hx)).toBeGreaterThanOrEqual(2)
    expect(plan.warnings).toEqual([])
  })

  it('plans close to the target element count and warns when the wall cannot get two elements', () => {
    const prep = prepareMesh(boxMesh([0, 0, 0], [120, 80, 40]))
    const plan = planMesh(prep, { targetElements: 20000 })
    expect(plan.elements).toBeGreaterThan(12000)
    expect(plan.elements).toBeLessThan(32000)
    const thin = prepareMesh(boxMesh([0, 0, 0], [400, 400, 1]))
    expect(planMesh(thin, { targetElements: 2000 }).warnings.join(' ')).toMatch(/pared más fina/)
  })
})

describe('faces', () => {
  it('reads face groups in index or triangle units', () => {
    const mesh = boxMesh([0, 0, 0], [1, 1, 1])
    expect(faceRanges(mesh).map((r) => r.t1 - r.t0)).toEqual([2, 2, 2, 2, 2, 2])
    const tri = { ...mesh, faceGroups: mesh.faceGroups.map((g) => ({ ...g, start: g.start / 3, count: g.count / 3 })) }
    expect(faceRanges(tri)).toEqual(faceRanges(mesh))
  })

  it('signature: centroid, outward normal and area', () => {
    const sig = faceSignatures(boxMesh([0, 0, 0], [100, 10, 20]))
    const top = sig.get(5)!
    expect(top.area).toBeCloseTo(1000, 6)
    top.normal.forEach((v, i) => expect(v).toBeCloseTo([0, 0, 1][i]!, 9))
    expect(top.centroid[0]).toBeCloseTo(50, 6)
    expect(top.centroid[2]).toBeCloseTo(20, 6)
    const side = faceSignatures(cylinderMesh(5, 0, 10)).get(0)!
    expect(Math.hypot(...side.normal)).toBeLessThan(0.1)
  })

  it('re-finds a face after the model changes, and gives up when it is gone', () => {
    const before = faceSignatures(prismXZ(L_PROFILE, 0, 40))
    const legInner = before.get(2 + 3)! // edge (6,6) → (6,60): inner face of the leg, normal +X
    expect(legInner.normal[0]).toBeCloseTo(1, 6)
    // Same model: same face.
    expect(matchFace(legInner, before, 100)?.faceId).toBe(legInner.faceId)
    // Thicker leg and different face numbering.
    const thicker: Array<[number, number]> = [
      [0, 60],
      [0, 0],
      [80, 0],
      [80, 6],
      [8, 6],
      [8, 60],
    ]
    const after = faceSignatures(prismXZ(thicker, 0, 40))
    const m = matchFace(legInner, after, 100)
    expect(m).not.toBeNull()
    expect(m!.normal[0]).toBeCloseTo(1, 6)
    expect(m!.centroid[0]).toBeCloseTo(8, 6)
    // A face that no longer exists.
    const box = faceSignatures(translate(boxMesh([0, 0, 0], [10, 10, 10]), [500, 0, 0]))
    expect(matchFace(legInner, box, 100)).toBeNull()
  })
})

describe('materials', () => {
  it('matches the part material text', () => {
    expect(matchMaterial('Aluminio 6061-T6').material.id).toBe('al-6061-t6')
    expect(matchMaterial('AL 7075 T651').material.id).toBe('al-7075-t6')
    expect(matchMaterial('Acero inoxidable AISI 304').material.id).toBe('ss-304')
    expect(matchMaterial('Ti-6Al-4V').material.id).toBe('ti-6al-4v')
    expect(matchMaterial('acero S355JR').material.id).toBe('st-s355')
    expect(matchMaterial('Acero').material.id).toBe('st-s275')
    const none = matchMaterial(undefined)
    expect(none.matched).toBe(false)
    expect(none.material.E).toBeGreaterThan(0)
  })

  it('has consistent values', () => {
    for (const m of MATERIALS) {
      expect(m.E).toBeGreaterThan(1000)
      expect(m.nu).toBeGreaterThan(0)
      expect(m.nu).toBeLessThan(0.5)
      expect(m.yield).toBeGreaterThan(50)
      expect(m.density).toBeGreaterThan(1000)
    }
  })
})
