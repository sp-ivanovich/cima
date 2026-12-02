/** View orientations of the drawing (main view chosen by the orientation, ISO first / third angle) and 2D helpers. */
import type { V3 } from '../model/geometry'
import type { MainView, ProjectionMethod, ViewId } from './types'

export interface ViewBasis {
  /** Screen right. */
  H: V3
  /** Screen up. */
  V: V3
  /** Toward the viewer (H x V). */
  N: V3
}

const SQ2 = Math.SQRT2
const SQ3 = Math.sqrt(3)
const SQ6 = Math.sqrt(6)

export const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const add3 = (...vs: V3[]): V3 => vs.reduce((s, v) => [s[0] + v[0], s[1] + v[1], s[2] + v[2]], [0, 0, 0] as V3)
const scale3 = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
/** Removes -0 so that the vectors print cleanly in scripts and tests. */
const clean = (a: V3): V3 => a.map((x) => (Math.abs(x) < 1e-12 ? 0 : x)) as V3

/** Direction toward the viewer of each main view side. */
export const MAIN_VIEW_DIR: Record<MainView, V3> = {
  front: [0, -1, 0],
  back: [0, 1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  top: [0, 0, 1],
  bottom: [0, 0, -1],
}

/** Global axis index (0 X, 1 Y, 2 Z) of an axis-aligned direction, or null. */
export function axisIndex(d: readonly number[], tol = 1e-6): 0 | 1 | 2 | null {
  for (const i of [0, 1, 2] as const) if (Math.abs(Math.abs(d[i]!) - 1) < tol) return i
  return null
}

/**
 * Basis of the main view (alzado) that shows `main`. Side views keep Z up (functional position); views from above
 * or below keep X to the right. `horizontal` (a global axis lying in the view plane) is shown horizontally instead:
 * used for turned parts, drawn with their axis horizontal, and for flat parts seen from above with Y longer than X.
 */
export function mainBasis(main: MainView, horizontal?: 0 | 1 | 2 | null): ViewBasis {
  const N = MAIN_VIEW_DIR[main]
  const k = axisIndex(N)!
  let H: V3
  if (horizontal !== undefined && horizontal !== null && horizontal !== k) {
    H = [0, 0, 0]
    H[horizontal] = 1
  } else if (k === 2) H = [1, 0, 0]
  else H = cross3([0, 0, 1], N)
  return { H: clean(H), V: clean(cross3(N, H)), N: clean([...N] as V3) }
}

/** The default main view of earlier versions: seen from -Y, Z up. */
export const FRONT_BASIS: ViewBasis = mainBasis('front')

/**
 * Orientation of each view, derived from the main view: "top" is seen from above it (+V), "side" from its left (-H)
 * in first angle (placed to the right of the main view) or from its right (+H) in third angle, "iso" from the
 * front-right-top corner. With the default main view: front from -Y, top from +Z, side from -X (first angle).
 * The same vectors are used by CATIA (DefineFrontView / DefineIsometricView H, V).
 */
export function viewBasis(id: ViewId, projection: ProjectionMethod, main: ViewBasis = FRONT_BASIS): ViewBasis {
  const { H, V, N } = main
  switch (id) {
    case 'front':
      return { H: clean(H), V: clean(V), N: clean(N) }
    case 'top':
      return { H: clean(H), V: clean(scale3(N, -1)), N: clean(V) }
    case 'side':
      return projection === 'first'
        ? { H: clean(N), V: clean(V), N: clean(scale3(H, -1)) }
        : { H: clean(scale3(N, -1)), V: clean(V), N: clean(H) }
    case 'iso':
      return {
        H: clean(scale3(add3(H, scale3(N, -1)), 1 / SQ2)),
        V: clean(scale3(add3(scale3(V, 2), scale3(H, -1), scale3(N, -1)), 1 / SQ6)),
        N: clean(scale3(add3(H, N, V), 1 / SQ3)),
      }
  }
}

/** Projects a model point into view coordinates (model mm). */
export function toView(p: V3, b: { H: V3; V: V3 }): [number, number] {
  return [dot3(p, b.H), dot3(p, b.V)]
}

/** True when a direction is (anti)parallel to the view normal: it is seen end-on (circles appear as circles). */
export function seenEndOn(dir: V3, b: { N: V3 }, tol = 1e-4): boolean {
  return Math.abs(Math.abs(dot3(dir, b.N)) - 1) < tol
}

/** True when a direction lies in the view plane. */
export function inViewPlane(dir: V3, b: { N: V3 }, tol = 1e-4): boolean {
  return Math.abs(dot3(dir, b.N)) < tol
}

/** Grid cells (column, row) of each view: first angle puts the top view below the front view. */
export function viewCell(id: ViewId, projection: ProjectionMethod): { col: 0 | 1; row: 0 | 1 } {
  if (projection === 'first') {
    return { front: { col: 0, row: 0 }, side: { col: 1, row: 0 }, top: { col: 0, row: 1 }, iso: { col: 1, row: 1 } }[id] as {
      col: 0 | 1
      row: 0 | 1
    }
  }
  return { top: { col: 0, row: 0 }, iso: { col: 1, row: 0 }, front: { col: 0, row: 1 }, side: { col: 1, row: 1 } }[id] as {
    col: 0 | 1
    row: 0 | 1
  }
}
