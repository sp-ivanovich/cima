import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { edgePoints, screenClipPlane } from '../src/renderer/src/viewer/clip'

/** Deterministic pseudo-random numbers in [0, 1). */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function cameras(aspect: number): Array<THREE.PerspectiveCamera | THREE.OrthographicCamera> {
  const persp = new THREE.PerspectiveCamera(32, aspect, 0.5, 5000)
  const ortho = new THREE.OrthographicCamera(-120 * aspect, 120 * aspect, 120, -120, -5000, 5000)
  ortho.zoom = 1.7
  ortho.updateProjectionMatrix()
  return [persp, ortho]
}

/** Z-up camera looking at `target` from `dir` (as the viewer does), at distance 400. */
function place(cam: THREE.Camera, dir: THREE.Vector3, target: THREE.Vector3): void {
  cam.up.set(0, 0, 1)
  cam.position.copy(target).addScaledVector(dir.clone().normalize(), 400)
  cam.lookAt(target)
  cam.updateMatrixWorld()
}

describe('clipping view plane', () => {
  it('splits the scene exactly along the vertical screen line, for any camera pose', () => {
    const rand = rng(7)
    const target = new THREE.Vector3(20, -10, 15)
    const dirs = [new THREE.Vector3(1, -1, 0.82), new THREE.Vector3(0, -1, 0), new THREE.Vector3(-0.3, 0.8, 0.5), new THREE.Vector3(0.001, -0.001, 1)]
    for (const cam of cameras(1.6)) {
      for (const dir of dirs) {
        place(cam, dir, target)
        for (const ndcX of [-0.8, -0.25, 0, 0.4, 0.95]) {
          const plane = screenClipPlane(cam, ndcX)
          let checked = 0
          for (let i = 0; i < 400; i++) {
            const p = new THREE.Vector3((rand() - 0.5) * 300, (rand() - 0.5) * 300, (rand() - 0.5) * 300).add(target)
            const ndc = p.clone().project(cam)
            if (Math.abs(ndc.z) > 1 || Math.abs(ndc.x - ndcX) < 1e-4) continue // outside the view volume / on the line
            expect(Math.sign(plane.distanceToPoint(p))).toBe(Math.sign(ndc.x - ndcX))
            checked++
          }
          expect(checked).toBeGreaterThan(50)
        }
      }
    }
  })

  it('stays vertical on screen: every point of the plane projects onto the line', () => {
    for (const cam of cameras(1.3)) {
      place(cam, new THREE.Vector3(1, -1.4, 0.9), new THREE.Vector3())
      const ndcX = 0.3
      const plane = screenClipPlane(cam, ndcX)
      const onPlane = new THREE.Vector3()
      for (const ndcY of [-0.9, -0.3, 0.5, 0.95]) {
        // Unproject a point of the line at several depths and check it lies on the plane.
        for (const z of [-0.5, 0, 0.6]) {
          onPlane.set(ndcX, ndcY, z).unproject(cam)
          expect(Math.abs(plane.distanceToPoint(onPlane))).toBeLessThan(1e-6 * Math.max(1, onPlane.length()))
        }
      }
    }
  })

  it('the normal points to the right half of the screen (solid side)', () => {
    for (const cam of cameras(1)) {
      place(cam, new THREE.Vector3(0, -1, 0), new THREE.Vector3())
      const plane = screenClipPlane(cam, 0)
      const right = new THREE.Vector3(0.5, 0, 0).unproject(cam)
      const left = new THREE.Vector3(-0.5, 0, 0).unproject(cam)
      expect(plane.distanceToPoint(right)).toBeGreaterThan(0)
      expect(plane.distanceToPoint(left)).toBeLessThan(0)
    }
  })
})

describe('edgePoints', () => {
  it('merges shared polyline vertices and finds the corners', () => {
    // Square 0-10 in XY as 4 segments + a straight polyline split in 2 segments (no corner at its middle).
    const seg = [
      [0, 0, 0, 10, 0, 0],
      [10, 0, 0, 10, 10, 0],
      [10, 10, 0, 0, 10, 0],
      [0, 10, 0, 0, 0, 0],
      [0, 0, 5, 5, 0, 5],
      [5, 0, 5, 10, 0, 5],
    ].flat()
    const r = edgePoints(new Float32Array(seg))
    expect(r.points.length / 3).toBe(7)
    // 4 square corners + both ends of the open polyline; its middle vertex continues straight.
    expect(r.corners.length / 3).toBe(6)
    const corners = [...Array(r.corners.length / 3).keys()].map((i) => [...r.corners.slice(3 * i, 3 * i + 3)].join(','))
    expect(corners).not.toContain('5,0,5')
  })

  it('a smooth closed circle has points but no corners', () => {
    const seg: number[] = []
    const n = 32
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      const b = ((i + 1) / n) * Math.PI * 2
      seg.push(Math.cos(a) * 20, Math.sin(a) * 20, 0, Math.cos(b) * 20, Math.sin(b) * 20, 0)
    }
    const r = edgePoints(new Float32Array(seg))
    expect(r.points.length / 3).toBe(n)
    expect(r.corners.length).toBe(0)
  })

  it('handles empty input and stays fast on big edge sets', () => {
    expect(edgePoints(new Float32Array(0)).points.length).toBe(0)
    const n = 150_000
    const seg = new Float32Array(n * 6)
    for (let i = 0; i < n; i++) {
      const a = i * 0.001
      seg.set([Math.cos(a) * i * 0.01, Math.sin(a) * i * 0.01, i * 0.002, Math.cos(a + 0.001) * (i + 1) * 0.01, Math.sin(a + 0.001) * (i + 1) * 0.01, (i + 1) * 0.002], i * 6)
    }
    const t0 = performance.now()
    const r = edgePoints(seg)
    const ms = performance.now() - t0
    expect(r.points.length / 3).toBeGreaterThan(n * 0.9)
    expect(ms).toBeLessThan(1500)
  })
})
