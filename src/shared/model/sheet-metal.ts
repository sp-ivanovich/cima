/**
 * Sheet metal described with Aerospace Sheet Metal (ASD) concepts: a planar web and flanges bent from its edges.
 * Pure geometry shared by the validation, the geometry kernel, the CATIA generator and the drawing annotations.
 *
 * Conventions (every backend):
 *  - Web: its plane is the OUTER face of the web (outer mould line, OML) and the material goes along +normal
 *    (thickness t), like a pad of length t. The contour has 4 corners [u, v]; edge i goes from corner i to corner
 *    (i + 1) % 4. The contour is a convex quadrilateral (either orientation).
 *  - Flange on edge i, bent "up" (+normal, the material side: the usual case) or "down" (-normal). Its bend has
 *    inner radius r and outer radius R = r + t around one axis parallel to the edge. The outer faces of web and
 *    flange meet on the "virtual sharp" line: for "up" the contour edge itself; for "down" the contour edge moved
 *    by t along the normal (the outer face of the web at that bend is the face at +t). Contour dimensions are
 *    therefore outer dimensions, as on an ASD part whose web boundaries and flange supports are mould lines.
 *  - angle (alpha): angle between web and flange inside the bend (90 = square); bend angle beta = 180 - alpha.
 *  - height: "length from OML" (Surfacic Flange EOP "Length from OML"): from the virtual sharp to the free edge,
 *    along the outer face of the flange; the free edge is cut square to the flange. For a 90 degree flange it is the
 *    outer height above the outer face of the web.
 *  - Setback S = R * tan(beta / 2): the bend starts S away from the virtual sharp on the web (the flat part of the
 *    web stops at that bend line) and ends S away from it on the flange.
 *  - Lateral ends of a flange: next to a free edge, the plane through that edge perpendicular to the web (the
 *    flange ends flush with the side of the web); next to another flange (only at a square corner), the bend line
 *    of that flange, which leaves a square corner relief of S_i x S_j.
 *
 * Construction (the same in the kernel and in the CATIA Part Design fallback, see sheetMetalFeatures): the flat part
 * of the web is a pad of the contour with every flanged edge moved inwards by its setback; each flange is a pad of
 * its cross-section (bend + straight part) along its edge; an end that is not square to the edge is extruded past
 * the side and trimmed by a pocket.
 */
import type { EvalContext } from './evaluate'
import type { Feature, FlangeFeature, Part, WebFeature } from './schema'
import { ExprError } from './expr'
import { planeFrame, toWorld, toWorldDir, v3, type Frame, type V2, type V3 } from './geometry'

const DEG = Math.PI / 180
/** Margin (mm) of the extrusion and of the trim pocket of an end that is not square to its edge. */
const MARGIN = 1
/** Accepted range of the flange angle (degrees). */
export const FLANGE_ANGLE_RANGE: readonly [number, number] = [10, 170]
/** Tolerance of the "square corner" test (cosine of the angle between the edges). */
const SQUARE_TOL = 1e-6

/** Error of the sheet-metal description, attached to a feature (its id) when it concerns one. */
export class SheetMetalError extends ExprError {
  constructor(
    message: string,
    readonly featureId?: string,
  ) {
    super(message)
  }
}

// ---------------------------------------------------------------------------
// 2D helpers (web plane coordinates)
// ---------------------------------------------------------------------------

const sub2 = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]]
const add2 = (a: V2, b: V2): V2 => [a[0] + b[0], a[1] + b[1]]
const scale2 = (a: V2, s: number): V2 => [a[0] * s, a[1] * s]
const dot2 = (a: V2, b: V2): number => a[0] * b[0] + a[1] * b[1]
const cross2 = (a: V2, b: V2): number => a[0] * b[1] - a[1] * b[0]
const len2 = (a: V2): number => Math.hypot(a[0], a[1])

function polygonArea(pts: V2[]): number {
  let a = 0
  for (let i = 0; i < pts.length; i++) a += cross2(pts[i]!, pts[(i + 1) % pts.length]!)
  return a / 2
}

/** Intersection of the lines p + s d and q + t g (not parallel). */
function intersect2(p: V2, d: V2, q: V2, g: V2): V2 | null {
  const den = cross2(d, g)
  if (Math.abs(den) < 1e-12) return null
  const s = cross2(sub2(q, p), g) / den
  return add2(p, scale2(d, s))
}

// ---------------------------------------------------------------------------
// Resolved description
// ---------------------------------------------------------------------------

/** Cross-section of a flange in its (a, b) frame: a outwards in the web plane, b towards the flange side. */
export interface FlangeSection {
  /** Start point and segments of the closed outline (bend line, inner arc, inner face, free edge, outer face, outer arc). */
  start: V2
  segments: Array<{ type: 'line'; to: V2 } | { type: 'arc'; to: V2; via: V2 }>
  /** Bend axis (centre of both arcs). */
  center: V2
  /** Ranges of the outline (arcs included). */
  aMin: number
  aMax: number
  bMax: number
  /** Exact area and a-coordinate of the centroid. */
  area: number
  centroidA: number
}

/** One lateral end of a flange. */
export interface FlangeEnd {
  /** Adjacent edge. */
  edge: number
  /** The adjacent edge carries a flange: the end is that flange's bend line (square corner, corner relief). */
  flanged: boolean
  /** The end is square to the flange edge (exact extrusion end); otherwise extrusion past it and a trim pocket. */
  square: boolean
  /** The end limit along the edge, sigma = c0 + c1 * a (distance from the start corner along the edge). */
  c0: number
  c1: number
}

export interface ResolvedFlange {
  id: string
  name?: string
  featureIndex: number
  edge: number
  side: 'up' | 'down'
  height: number
  /** Angle between web and flange (degrees). */
  angle: number
  /** Inner bend radius. */
  radius: number
  /** Setback of the bend from the virtual sharp: (r + t) tan(bend / 2). */
  setback: number
  /** Virtual sharp at the start corner of the edge (world). */
  origin: V3
  /** Unit edge direction (start corner to end corner), outward normal in the web plane, flange side (world). */
  e: V3
  o: V3
  w: V3
  section: FlangeSection
  start: FlangeEnd
  end: FlangeEnd
  /** Extrusion range along the edge (from the start corner). */
  from: number
  to: number
}

export interface ResolvedSheetMetal {
  partId: string
  webId: string
  webName?: string
  webIndex: number
  web: WebFeature
  frame: Frame
  thickness: number
  /** Bend radius of the part (sheetMetal.bendRadius, else the thickness). */
  bendRadius: number
  /** Contour corners as given (web plane coordinates) and their orientation. */
  corners: V2[]
  ccw: boolean
  /** Flat part of the web: the contour with every flanged edge moved inwards by its setback. */
  flat: V2[]
  flanges: ResolvedFlange[]
}

/** The active web of a part and its active flanges (in feature order), or null when the part has no active web. */
export function webOf(part: Part): { web: WebFeature; index: number; flanges: Array<{ f: FlangeFeature; index: number }> } | null {
  const i = part.features.findIndex((f) => f.type === 'web' && !f.suppressed)
  if (i < 0) return null
  const web = part.features[i] as WebFeature
  const flanges: Array<{ f: FlangeFeature; index: number }> = []
  part.features.forEach((f, index) => {
    if (f.type === 'flange' && !f.suppressed && f.web === web.id) flanges.push({ f, index })
  })
  return { web, index: i, flanges }
}

/** True when the part is described with a web (and flanges). */
export const isWebPart = (part: Part): boolean => part.features.some((f) => f.type === 'web' && !f.suppressed)

/** Cross-section of a flange (see the conventions at the top of the file). */
export function flangeSection(t: number, r: number, angleDeg: number, h: number): FlangeSection {
  const alpha = angleDeg * DEG
  const R = r + t
  const S = R / Math.tan(alpha / 2)
  const d: V2 = [-Math.cos(alpha), Math.sin(alpha)]
  const nf: V2 = [-Math.sin(alpha), -Math.cos(alpha)]
  const C: V2 = [-S, R]
  const Tw: V2 = [-S, 0]
  const Aw: V2 = [-S, t]
  const Tf = scale2(d, S)
  const If = add2(Tf, scale2(nf, t))
  const Eo = scale2(d, h)
  const Ei = add2(Eo, scale2(nf, t))
  // Both arcs run from angle -90 deg (on the web) to 90 deg - alpha (on the flange) around C.
  const phiM = -angleDeg / 2 // midpoint angle (deg)
  const at = (rho: number, phiDeg: number): V2 => [C[0] + rho * Math.cos(phiDeg * DEG), C[1] + rho * Math.sin(phiDeg * DEG)]
  const segments: FlangeSection['segments'] = [
    { type: 'line', to: Aw },
    { type: 'arc', to: If, via: at(r, phiM) },
    { type: 'line', to: Ei },
    { type: 'line', to: Eo },
    { type: 'line', to: Tf },
    { type: 'arc', to: Tw, via: at(R, phiM) },
  ]
  // Ranges: vertices plus sampled arcs (only used for margins and trim regions).
  const pts: V2[] = [Tw, Aw, If, Ei, Eo, Tf]
  for (let k = 0; k <= 32; k++) {
    const phi = -90 + ((180 - angleDeg) * k) / 32
    pts.push(at(r, phi), at(R, phi))
  }
  const beta = (180 - angleDeg) * DEG
  // Exact area and centroid: annular sector of the bend + straight part (a t x (h - S) rectangle).
  const areaBend = (beta / 2) * (R * R - r * r)
  const rhoBar = ((4 / 3) * (R ** 3 - r ** 3) * Math.sin(beta / 2)) / ((R * R - r * r) * beta)
  const aBend = -S + rhoBar * Math.cos(alpha / 2)
  const areaFlat = (h - S) * t
  const aFlat = ((S + h) / 2) * d[0] + (t / 2) * nf[0]
  const area = areaBend + areaFlat
  return {
    start: Tw,
    segments,
    center: C,
    aMin: Math.min(...pts.map((p) => p[0])),
    aMax: Math.max(...pts.map((p) => p[0])),
    bMax: Math.max(...pts.map((p) => p[1])),
    area,
    centroidA: (areaBend * aBend + areaFlat * aFlat) / area,
  }
}

/** Distance along a flange edge of one of its ends at transverse position a. */
export const endAt = (end: FlangeEnd, a: number): number => end.c0 + end.c1 * a

/**
 * Resolves the web and flanges of a part with the current parameter values. Throws SheetMetalError (attached to
 * the feature concerned) when the description is not buildable.
 */
export function resolveSheetMetal(part: Part, ctx: EvalContext): ResolvedSheetMetal {
  const found = webOf(part)
  if (!found) throw new SheetMetalError(`part "${part.id}" has no active web`)
  const { web, index: webIndex } = found
  if (!part.sheetMetal) {
    throw new SheetMetalError('a web needs the part\'s "sheetMetal" block (thickness and bendRadius)', web.id)
  }
  const path = `parts.${part.id}.features[${webIndex}]`
  const t = ctx.pos(part.sheetMetal.thickness, `parts.${part.id}.sheetMetal.thickness`)
  const defaultRadius = part.sheetMetal.bendRadius === undefined ? t : ctx.pos(part.sheetMetal.bendRadius, `parts.${part.id}.sheetMetal.bendRadius`)
  const frame = planeFrame(web.plane, ctx, `${path}.plane`)
  if (web.contour.length !== 4) throw new SheetMetalError(`the web contour must have exactly 4 corners (found ${web.contour.length})`, web.id)
  const corners = web.contour.map((p, i) => ctx.vec2(p, `${path}.contour[${i}]`))

  // --- contour: convex quadrilateral --------------------------------------------------------
  const dirs: V2[] = []
  for (let i = 0; i < 4; i++) {
    const d = sub2(corners[(i + 1) % 4]!, corners[i]!)
    const l = len2(d)
    if (l < 1e-3) throw new SheetMetalError(`web edge ${i} (corner ${i} to corner ${(i + 1) % 4}) has zero length`, web.id)
    dirs.push(scale2(d, 1 / l))
  }
  const area = polygonArea(corners)
  const ccw = area > 0
  for (let i = 0; i < 4; i++) {
    const turn = cross2(dirs[(i + 3) % 4]!, dirs[i]!)
    if (Math.abs(turn) < 1e-9 || turn > 0 !== ccw) {
      throw new SheetMetalError(`the web contour must be a convex quadrilateral (check corner ${i} and the order of the corners)`, web.id)
    }
  }
  /** Outward unit normal of edge i in the web plane. */
  const out = (i: number): V2 => (ccw ? [dirs[i]![1], -dirs[i]![0]] : [-dirs[i]![1], dirs[i]![0]])

  // --- flanges: values --------------------------------------------------------------------------
  const byEdge = new Map<number, { f: FlangeFeature; index: number; angle: number; radius: number; height: number; setback: number }>()
  for (const { f, index } of found.flanges) {
    const fp = `parts.${part.id}.features[${index}]`
    if (byEdge.has(f.edge)) throw new SheetMetalError(`edge ${f.edge} of web "${web.id}" already has the flange "${byEdge.get(f.edge)!.f.id}": one flange per edge`, f.id)
    const angle = f.angle === undefined ? 90 : ctx.n(f.angle, `${fp}.angle`)
    if (!(angle >= FLANGE_ANGLE_RANGE[0] && angle <= FLANGE_ANGLE_RANGE[1])) {
      throw new SheetMetalError(`flange "${f.id}": angle must be between ${FLANGE_ANGLE_RANGE[0]} and ${FLANGE_ANGLE_RANGE[1]} degrees (got ${angle})`, f.id)
    }
    const radius = f.radius === undefined ? defaultRadius : ctx.pos(f.radius, `${fp}.radius`)
    const height = ctx.pos(f.height, `${fp}.height`)
    const setback = (radius + t) / Math.tan((angle * DEG) / 2)
    if (height <= setback + 0.01) {
      throw new SheetMetalError(
        `flange "${f.id}": height ${round(height)} must be larger than the bend setback ${round(setback)} mm ((r + t) x tan(bend / 2) with r ${round(radius)}, t ${round(t)}), so that the flange has a flat part`,
        f.id,
      )
    }
    byEdge.set(f.edge, { f, index, angle, radius, height, setback })
  }
  const setbackOf = (i: number) => byEdge.get(i)?.setback ?? 0

  // --- flat part of the web --------------------------------------------------------------------
  const offsetPoint = (i: number): V2 => add2(corners[i]!, scale2(out(i), -setbackOf(i)))
  const flat: V2[] = []
  for (let k = 0; k < 4; k++) {
    const prev = (k + 3) % 4
    const p = intersect2(offsetPoint(prev), dirs[prev]!, offsetPoint(k), dirs[k]!)
    if (!p) throw new SheetMetalError(`web corner ${k}: adjacent edges are parallel`, web.id)
    flat.push(p)
  }
  for (let k = 0; k < 4; k++) {
    const e = sub2(flat[(k + 1) % 4]!, flat[k]!)
    if (len2(e) < 0.01 || dot2(e, dirs[k]!) <= 0) {
      throw new SheetMetalError(
        `the bends do not fit in the web: its flat part vanishes along edge ${k} (the web is too small for the bend setbacks of its flanges)`,
        web.id,
      )
    }
  }

  // --- flanges: frames, ends and extrusion range ---------------------------------------------------
  const n = frame.n
  const flanges: ResolvedFlange[] = []
  for (const [edge, fl] of [...byEdge.entries()].sort((a, b) => a[1].index - b[1].index)) {
    const f = fl.f
    const side = f.side ?? 'up'
    const section = flangeSection(t, fl.radius, fl.angle, fl.height)
    const e2 = dirs[edge]!
    const o2 = out(edge)
    const P = corners[edge]!
    const endFor = (adj: number): FlangeEnd => {
      const flanged = byEdge.has(adj)
      const cos = dot2(e2, dirs[adj]!)
      const square = Math.abs(cos) < SQUARE_TOL
      if (flanged) {
        const other = byEdge.get(adj)!
        if (!square) {
          throw new SheetMetalError(
            `flanges "${f.id}" and "${other.f.id}" meet at a corner of ${round(180 - Math.acos(Math.max(-1, Math.min(1, cos))) / DEG)} degrees: two flanges can only share a square (90 degree) corner`,
            f.id,
          )
        }
        if (fl.angle < 90 && other.angle < 90) {
          throw new SheetMetalError(`flanges "${f.id}" and "${other.f.id}" share a corner and both close over the web (angle < 90): they would collide`, f.id)
        }
      }
      // Limit line: the adjacent edge, moved inwards by its setback when it carries a flange. Kept side: inwards.
      const m = scale2(out(adj), -1)
      const Q = offsetPoint(adj)
      const c2 = dot2(e2, m)
      if (Math.abs(c2) < 1e-12) throw new SheetMetalError(`web corner of edge ${edge}: adjacent edges are parallel`, web.id)
      // Kept: (P + s e2 + a o2 - Q) . m >= 0  =>  s = -((P - Q).m + a o2.m) / (e2.m)
      const c0 = -dot2(sub2(P, Q), m) / c2
      const c1 = square ? 0 : -dot2(o2, m) / c2
      return { edge: adj, flanged, square, c0, c1 }
    }
    const start = endFor((edge + 3) % 4)
    const end = endFor((edge + 1) % 4)
    const a1 = section.aMin - MARGIN
    const a2 = section.aMax + MARGIN
    const from = start.square ? start.c0 : Math.min(endAt(start, a1), endAt(start, a2)) - MARGIN
    const to = end.square ? end.c0 : Math.max(endAt(end, a1), endAt(end, a2)) + MARGIN
    for (const a of [section.aMin, section.aMax, 0]) {
      if (endAt(end, a) - endAt(start, a) < 0.01) {
        throw new SheetMetalError(`flange "${f.id}" is too short between its ends (the corner reliefs of the adjacent flanges take the whole edge)`, f.id)
      }
    }
    const origin = v3.add(toWorld(frame, P), side === 'down' ? v3.scale(n, t) : [0, 0, 0])
    flanges.push({
      id: f.id,
      name: f.name,
      featureIndex: fl.index,
      edge,
      side,
      height: fl.height,
      angle: fl.angle,
      radius: fl.radius,
      setback: fl.setback,
      origin,
      e: toWorldDir(frame, e2),
      o: toWorldDir(frame, o2),
      w: side === 'up' ? n : v3.scale(n, -1),
      section,
      start,
      end,
      from,
      to,
    })
  }
  return { partId: part.id, webId: web.id, webName: web.name, webIndex, web, frame, thickness: t, bendRadius: defaultRadius, corners, ccw, flat, flanges }
}

const round = (x: number) => Math.round(x * 1000) / 1000

// ---------------------------------------------------------------------------
// Construction as plain pads and pockets
// ---------------------------------------------------------------------------

/** World point of the flange frame at distance s along the edge and (a, b) in the cross-section. */
export function flangePoint(fl: ResolvedFlange, s: number, a: number, b: number): V3 {
  return v3.add(fl.origin, v3.add(v3.scale(fl.e, s), v3.add(v3.scale(fl.o, a), v3.scale(fl.w, b))))
}

/**
 * The sheet-metal description as ordinary pads and pockets with numeric values, per web / flange feature id (in
 * build order): the flat part of the web, then for each flange the pad of its cross-section and the trim pockets of
 * its skewed ends. Used by the kernel and by the CATIA generator when the part is not built with ASD features.
 */
export function sheetMetalFeatures(sm: ResolvedSheetMetal): Map<string, Feature[]> {
  const out = new Map<string, Feature[]>()
  const t = sm.thickness
  out.set(sm.webId, [
    {
      id: sm.webId,
      ...(sm.webName ? { name: sm.webName } : {}),
      type: 'pad',
      sketch: { plane: sm.web.plane, profiles: [{ type: 'polygon', points: sm.flat.map((p) => [p[0], p[1]]) }] },
      length: t,
    },
  ])
  const f = sm.frame
  for (const fl of sm.flanges) {
    const k = v3.cross(fl.o, fl.w)
    // The sketch normal k is +e or -e: the sketch sits at the end the extrusion starts from.
    const s0 = v3.dot(k, fl.e) > 0 ? fl.from : fl.to
    const sec = fl.section
    const feats: Feature[] = [
      {
        id: fl.id,
        ...(fl.name ? { name: fl.name } : {}),
        type: 'pad',
        sketch: {
          plane: { type: 'custom', origin: flangePoint(fl, s0, 0, 0), normal: k, uDir: fl.o },
          profiles: [
            {
              type: 'path',
              start: [sec.start[0], sec.start[1]],
              segments: sec.segments.map((s) => (s.type === 'line' ? { type: 'line' as const, to: [s.to[0], s.to[1]] } : { type: 'arc' as const, to: [s.to[0], s.to[1]], via: [s.via[0], s.via[1]] })),
            },
          ],
        },
        length: fl.to - fl.from,
      },
    ]
    // Skewed ends: pocket of the region beyond the side (outside the web), through the flange height.
    let trim = 0
    for (const [end, beyond] of [
      [fl.start, -1],
      [fl.end, 1],
    ] as const) {
      if (end.square) continue
      const a1 = sec.aMin - MARGIN
      const a2 = sec.aMax + MARGIN
      const far = beyond < 0 ? fl.from - MARGIN : fl.to + MARGIN
      // Web plane coordinates of the flange frame point (s, a): the corner + s e2 + a o2.
      const P = sm.corners[fl.edge]!
      const e2 = worldDirToPlane(f, fl.e)
      const o2 = worldDirToPlane(f, fl.o)
      const at = (s: number, a: number): [number, number] => {
        const q = add2(P, add2(scale2(e2, s), scale2(o2, a)))
        return [q[0], q[1]]
      }
      const up = fl.side === 'up'
      feats.push({
        id: `${fl.id}.${++trim}`,
        name: `${fl.name ?? fl.id} (extremo)`,
        type: 'pocket',
        sketch: {
          plane: { type: 'custom', origin: v3.add(f.origin, v3.scale(f.n, up ? -MARGIN : t + MARGIN)), normal: f.n, uDir: f.u },
          profiles: [{ type: 'polygon', points: [at(endAt(end, a1), a1), at(endAt(end, a2), a2), at(far, a2), at(far, a1)] }],
        },
        depth: sec.bMax + 2 * MARGIN,
        direction: up ? 'normal' : 'reverse',
      })
    }
    out.set(fl.id, feats)
  }
  return out
}

function worldDirToPlane(f: Frame, d: V3): V2 {
  return [v3.dot(d, f.u), v3.dot(d, f.v)]
}

/** Exact volume of the web and its flanges (mm3). */
export function sheetMetalVolume(sm: ResolvedSheetMetal): number {
  let v = sm.thickness * Math.abs(polygonArea(sm.flat))
  for (const fl of sm.flanges) {
    // The lateral length is affine in a: the volume of the trimmed prism is area x length at the centroid.
    const a = fl.section.centroidA
    v += fl.section.area * (endAt(fl.end, a) - endAt(fl.start, a))
  }
  return v
}

/** Bend of a flange for the drawing annotations: axis, inner radius and radial directions of both tangent lines. */
export function flangeBend(sm: ResolvedSheetMetal, fl: ResolvedFlange): { center: V3; axis: V3; inner: number; from: V3; to: V3 } {
  const mid = (endAt(fl.start, 0) + endAt(fl.end, 0)) / 2
  const c = fl.section.center
  const alpha = fl.angle * DEG
  return {
    center: flangePoint(fl, mid, c[0], c[1]),
    axis: fl.e,
    inner: fl.radius,
    from: v3.scale(fl.w, -1),
    to: v3.add(v3.scale(fl.o, Math.sin(alpha)), v3.scale(fl.w, Math.cos(alpha))),
  }
}

// ---------------------------------------------------------------------------
// Inputs of the "web + flange" PowerCopy (CATIA)
// ---------------------------------------------------------------------------

/** Plane ax + by + cz = d with unit normal (a, b, c). */
export interface PlaneEq {
  normal: V3
  d: number
}

export interface PowerCopyGeometry {
  /** Web support: the outer face of the web at the flange's bend, normal towards the material. */
  webPlane: PlaneEq
  /** Contour corners on that plane (world). */
  corners: V3[]
  /** Boundary lines, one per contour edge (edge i from corner i to corner i + 1), extended past both corners. */
  lines: Array<{ from: V3; to: V3 }>
  /** Flange support: the outer face of the flange, through the flange edge, normal towards the flange material. */
  flangePlane: PlaneEq
  /** Contour edge of the flange, and the adjacent edges at its start and end and the opposite edge. */
  flangeEdge: number
  startEdge: number
  endEdge: number
  oppositeEdge: number
  /** Extension of the lines past the corners (mm). */
  extension: number
}

/**
 * Inputs of a web with one flange, for a PowerCopy whose supports are mould lines (outer faces): the web plane is the
 * outer face of the web at the bend, with the material on its normal side, so a "down" flange is the same as an "up"
 * one on the plane at +t with the opposite normal.
 */
/** Web support plane, contour corners and boundary lines (edge i from corner i to i + 1, extended past both corners). */
export function webGeometry(sm: ResolvedSheetMetal, down = false): Pick<PowerCopyGeometry, 'webPlane' | 'corners' | 'lines' | 'extension'> {
  const n = sm.frame.n
  const shift = down ? v3.scale(n, sm.thickness) : ([0, 0, 0] as V3)
  const normal = down ? v3.scale(n, -1) : n
  const corners = sm.corners.map((c) => v3.add(toWorld(sm.frame, c), shift))
  const lengths = corners.map((c, i) => v3.len(v3.sub(corners[(i + 1) % 4]!, c)))
  const extension = Math.min(5, Math.max(0.5, 0.1 * Math.min(...lengths)))
  const lines = corners.map((c, i) => {
    const next = corners[(i + 1) % 4]!
    const e = v3.norm(v3.sub(next, c))
    return { from: v3.sub(c, v3.scale(e, extension)), to: v3.add(next, v3.scale(e, extension)) }
  })
  return { webPlane: { normal, d: v3.dot(normal, corners[0]!) }, corners, lines, extension }
}

export function powerCopyGeometry(sm: ResolvedSheetMetal, fl: ResolvedFlange): PowerCopyGeometry {
  const { webPlane, corners, lines, extension } = webGeometry(sm, fl.side === 'down')
  const alpha = fl.angle * DEG
  // Outer face of the flange: through the edge, direction -cos(a) o + sin(a) w; its inward normal -sin(a) o - cos(a) w.
  const nf = v3.norm(v3.add(v3.scale(fl.o, -Math.sin(alpha)), v3.scale(fl.w, -Math.cos(alpha))))
  return {
    webPlane,
    corners,
    lines,
    flangePlane: { normal: nf, d: v3.dot(nf, corners[fl.edge]!) },
    flangeEdge: fl.edge,
    startEdge: (fl.edge + 3) % 4,
    endEdge: (fl.edge + 1) % 4,
    oppositeEdge: (fl.edge + 2) % 4,
    extension,
  }
}
