/** View orientations of the drawing (ISO first / third angle) and small 2D helpers. */
import type { V3 } from '../model/geometry'
import type { ProjectionMethod, ViewId } from './types'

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

/**
 * Orientation of each view (Z up). Front: seen from -Y. Top: seen from +Z. Side: seen from the left (-X) in first
 * angle (it is placed to the right of the front view) or from the right (+X) in third angle. Iso: from (+1,-1,+1).
 * The same vectors are used by CATIA (DefineFrontView / DefineIsometricView H, V).
 */
export function viewBasis(id: ViewId, projection: ProjectionMethod): ViewBasis {
  switch (id) {
    case 'front':
      return { H: [1, 0, 0], V: [0, 0, 1], N: [0, -1, 0] }
    case 'top':
      return { H: [1, 0, 0], V: [0, 1, 0], N: [0, 0, 1] }
    case 'side':
      return projection === 'first' ? { H: [0, -1, 0], V: [0, 0, 1], N: [-1, 0, 0] } : { H: [0, 1, 0], V: [0, 0, 1], N: [1, 0, 0] }
    case 'iso':
      return { H: [1 / SQ2, 1 / SQ2, 0], V: [-1 / SQ6, 1 / SQ6, 2 / SQ6], N: [1 / SQ3, -1 / SQ3, 1 / SQ3] }
  }
}

/** Global axis index (0 X, 1 Y, 2 Z) measured along the depth of a principal view. */
export const DEPTH_AXIS: Record<'front' | 'top' | 'side', 0 | 1 | 2> = { front: 1, top: 2, side: 0 }

export const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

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
