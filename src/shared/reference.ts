/**
 * Reference geometry summary (existing part brought from CATIA as STEP) and the text block that
 * describes it to the LLM. Pure data: the analysis itself runs in the geometry kernel (src/kernel/reference.ts).
 */
import type { V3 } from './model/geometry'

export interface ReferenceHole {
  /** Diameter (mm). */
  diameter: number
  /** Point on the axis at mid depth. */
  center: V3
  /** Unit axis direction. */
  axis: V3
  /** Length of the cylindrical wall along the axis (mm). */
  depth: number
}

export interface ReferenceBoss {
  diameter: number
  center: V3
  axis: V3
  length: number
}

export interface ReferencePlane {
  /** Outward unit normal. */
  normal: V3
  /** Plane offset: dot(normal, point). */
  offset: number
  area: number
  /** Bounding box of the face. */
  min: V3
  max: V3
}

/** Non-round opening of a planar wall (inner loop of a planar face): slot, rectangle or other cut-out. */
export interface ReferenceOpening {
  kind: 'slot' | 'rect' | 'cutout'
  /** Centre of the opening (on the wall mid-plane when it was found on both faces of the wall). */
  center: V3
  /** Unit normal of the wall (canonical direction). */
  normal: V3
  /** Unit direction of the long side, in the wall plane. */
  direction: V3
  /** Size along the long side and across it (mm). */
  length: number
  width: number
  /** Corner radius of a rounded rectangle (mm). */
  radius?: number
  /** Thickness of the wall it goes through (mm), when found on both faces. */
  through?: number
}

export interface ReferenceSummary {
  name: string
  min: V3
  max: V3
  size: V3
  volume: number
  faces: number
  /** Through or blind holes (concave full cylinders), largest groups first. */
  holes: ReferenceHole[]
  /** Pins / shafts / bosses (convex full cylinders). */
  bosses: ReferenceBoss[]
  /** Largest planar faces. */
  planes: ReferencePlane[]
  /** Slots, rectangular and other non-round openings of planar walls. */
  openings?: ReferenceOpening[]
  /** Dominant distance between opposite parallel faces (sheet / wall thickness), when there is one. */
  wallThickness?: number
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d

/** Canonical axis direction (first non-zero component positive) so opposite directions compare equal. */
export function canonicalAxis(a: V3): V3 {
  const i = Math.abs(a[0]) > 1e-6 ? 0 : Math.abs(a[1]) > 1e-6 ? 1 : 2
  return a[i]! < 0 ? [-a[0], -a[1], -a[2]] : a
}

const fv = (p: V3) => `[${p.map((x) => round(x)).join(', ')}]`
const axisName = (a: V3): string => {
  const c = canonicalAxis(a)
  if (Math.abs(c[0] - 1) < 1e-4) return 'X'
  if (Math.abs(c[1] - 1) < 1e-4) return 'Y'
  if (Math.abs(c[2] - 1) < 1e-4) return 'Z'
  return fv(c)
}
const normalName = (n: V3): string => {
  for (const [i, ax] of (['X', 'Y', 'Z'] as const).entries()) {
    if (Math.abs(Math.abs(n[i]!) - 1) < 1e-4) return `${n[i]! > 0 ? '+' : '-'}${ax}`
  }
  return fv(n)
}

const KIND_TEXT: Record<ReferenceOpening['kind'], string> = { slot: 'slot', rect: 'rectangular opening', cutout: 'cut-out' }

/** Text block sent to the LLM describing the reference geometry (same coordinate system as the model). */
export function referenceText(s: ReferenceSummary): string {
  const mid = s.min.map((v, i) => (v + s.max[i]!) / 2) as V3
  const L: string[] = [
    `<geometria_referencia nombre="${s.name.replace(/"/g, "'")}">`,
    'Existing part from CATIA, in the SAME coordinate system as the CIMA model (mm); CIMA keeps its exact geometry.',
    'To CHANGE this part: one part with "base": "reference" and only the new features. To design NEW parts: fit them to it',
    '(mount on its faces, align with its holes, keep clearances, no interference).',
    `Bounding box: min ${fv(s.min)} max ${fv(s.max)} (size ${fv(s.size)}, centre ${fv(mid)}). Volume ${round(s.volume, 0)} mm3. ${s.faces} faces.`,
  ]
  if (s.wallThickness) L.push(`Dominant wall thickness: ${round(s.wallThickness)} mm (distance between opposite parallel faces).`)
  if (s.holes.length) {
    L.push(`Round holes (${s.holes.length}): diameter, axis, centre at mid depth, depth:`)
    for (const h of s.holes) L.push(`- Ø${round(h.diameter)} axis ${axisName(h.axis)} centre ${fv(h.center)} depth ${round(h.depth)}`)
  } else L.push('Round holes: none detected.')
  if (s.openings?.length) {
    L.push(`Other openings in planar walls (${s.openings.length}): kind, length x width, long side, centre, wall:`)
    for (const o of s.openings) {
      const r = o.radius ? `, corner R${round(o.radius)}` : ''
      const wall = o.through ? `through the ${round(o.through)} mm wall with normal ${axisName(o.normal)}` : `in a face with normal ${axisName(o.normal)}`
      L.push(`- ${KIND_TEXT[o.kind]} ${round(o.length)} x ${round(o.width)}${r}, long side along ${axisName(o.direction)}, centre ${fv(o.center)}, ${wall}`)
    }
  }
  if (s.bosses.length) {
    L.push(`Cylindrical bosses/shafts (${s.bosses.length}):`)
    for (const b of s.bosses) L.push(`- Ø${round(b.diameter)} axis ${axisName(b.axis)} centre ${fv(b.center)} length ${round(b.length)}`)
  }
  if (s.planes.length) {
    L.push('Largest planar faces (outward normal, plane position along the normal axis, area, extent):')
    for (const p of s.planes) {
      const nn = normalName(p.normal)
      const pos = /^[+-][XYZ]$/.test(nn) ? `${nn[1]} = ${round(p.offset * (nn[0] === '-' ? -1 : 1))}` : `d = ${round(p.offset)}`
      L.push(`- normal ${nn}, ${pos}, area ${round(p.area, 0)} mm2, from ${fv(p.min)} to ${fv(p.max)}`)
    }
  }
  L.push('</geometria_referencia>')
  return L.join('\n')
}
