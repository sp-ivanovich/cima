/**
 * Labels of the 3D viewer for the automatic annotations (the same ones the drawing and the CATIA FTA use): overall
 * sizes as dimension lines along edges of the bounding box, moved outside it in both directions perpendicular to the
 * dimension (never over the part), hole callouts and diameters as leader labels.
 */
import type { V3 } from '../model/geometry'
import { coveredOverallAxes, fmtDim } from './annotate'
import type { Annotation3D } from './types'

export type ViewerLabel =
  | { kind: 'label'; anchor: V3; lines: string[] }
  | { kind: 'dim'; a: V3; b: V3; text: string }

export function viewerAnnotations(anns: Annotation3D[], bb: [V3, V3]): ViewerLabel[] {
  const out: ViewerLabel[] = []
  const [lo, hi] = bb
  const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1)
  // Distance of the dimension lines from the box, in both directions perpendicular to each of them.
  const off = size * 0.08
  // Overall sizes already given by a diameter (discs, shafts) are not repeated, as in the drawing.
  // (The axial length of a turned part is kept: the viewer has no axial chain.)
  const covered = coveredOverallAxes(anns, bb)
  for (const a of anns) {
    if (a.kind !== 'revolved') continue
    const k = [0, 1, 2].find((i) => Math.abs(Math.abs(a.axis[i]!) - 1) < 1e-6)
    if (k !== undefined) covered.delete(k)
  }
  for (const a of anns) {
    if (a.kind === 'overall') {
      if (covered.has(a.axis)) continue
      const text = fmtDim(a.max - a.min)
      // X: below and in front of the front-bottom edge; Y: right of and below the right-bottom edge; Z: left of
      // and in front of the front-left edge.
      if (a.axis === 0) out.push({ kind: 'dim', a: [lo[0], lo[1] - off, lo[2] - off], b: [hi[0], lo[1] - off, lo[2] - off], text })
      else if (a.axis === 1) out.push({ kind: 'dim', a: [hi[0] + off, lo[1], lo[2] - off], b: [hi[0] + off, hi[1], lo[2] - off], text })
      else out.push({ kind: 'dim', a: [lo[0] - off, lo[1] - off, lo[2]], b: [lo[0] - off, lo[1] - off, hi[2]], text })
    } else if (a.kind === 'hole') {
      const c = a.centers[0]
      if (c) out.push({ kind: 'label', anchor: c, lines: a.lines })
    } else if (a.kind === 'diameter') {
      // Point on the circle, perpendicular to the axis.
      const ax = a.axis
      const ref: V3 = Math.abs(ax[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]
      const px = ax[1] * ref[2] - ax[2] * ref[1]
      const py = ax[2] * ref[0] - ax[0] * ref[2]
      const pz = ax[0] * ref[1] - ax[1] * ref[0]
      const l = Math.hypot(px, py, pz) || 1
      const r = a.diameter / 2
      out.push({ kind: 'label', anchor: [a.center[0] + (px / l) * r, a.center[1] + (py / l) * r, a.center[2] + (pz / l) * r], lines: [`Ø${fmtDim(a.diameter)}`] })
    } else if (a.kind === 'revolved') {
      for (const s of a.steps.slice(0, 4)) {
        const t = (s.from + s.to) / 2
        const r = s.diameter / 2
        out.push({
          kind: 'label',
          anchor: [a.origin[0] + a.axis[0] * t + a.radial[0] * r, a.origin[1] + a.axis[1] * t + a.radial[1] * r, a.origin[2] + a.axis[2] * t + a.radial[2] * r],
          lines: [`Ø${fmtDim(s.diameter)}`],
        })
      }
    }
  }
  return out
}
