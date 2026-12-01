/**
 * Automatic annotations of a part, derived from its CIMA model: overall size, hole callouts, diameters of
 * circular profiles, steps of revolved features and general notes. They feed the 2D drawing dimensions, the 3D
 * labels of the viewer and the FTA annotations created in CATIA.
 */
import type { CadModel, Feature, Part } from '../model/schema'
import { partContext, type EvalContext, type ModelParameterResolution } from '../model/evaluate'
import { planeFrame, resolvePositions, resolveSketch, toWorld, v3, type Loop, type V2, type V3 } from '../model/geometry'
import type { Annotation3D, HoleHead } from './types'

/** Number for drawings: up to 2 decimals, decimal comma (ISO / Spanish usage). */
export function fmtDim(n: number): string {
  const r = Math.round(n * 100) / 100
  const s = Number.isInteger(r) ? String(r) : String(r)
  return s.replace('.', ',')
}

const MAX_DIAMETERS = 8

function holeLines(count: number, d: number, through: boolean, depth: number | undefined, thread: { size: string; depth?: number } | undefined, head: HoleHead | undefined): string[] {
  const prefix = count > 1 ? `${count}× ` : ''
  const lines: string[] = []
  if (thread) {
    const td = thread.depth !== undefined ? ` ↧${fmtDim(thread.depth)}` : through ? ' pasante' : ''
    lines.push(`${prefix}${thread.size}${td}`)
    lines.push(`Ø${fmtDim(d)}${through ? ' pasante' : depth !== undefined ? ` ↧${fmtDim(depth)}` : ''}`)
  } else {
    lines.push(`${prefix}Ø${fmtDim(d)}${through ? ' pasante' : depth !== undefined ? ` ↧${fmtDim(depth)}` : ''}`)
  }
  if (head?.kind === 'counterbored') lines.push(`⌴ Ø${fmtDim(head.diameter)}${head.depth !== undefined ? ` ↧${fmtDim(head.depth)}` : ''}`)
  if (head?.kind === 'countersunk') lines.push(`⌵ Ø${fmtDim(head.diameter)} × ${fmtDim(head.angle ?? 90)}°`)
  return lines
}

function holeAnnotation(f: Extract<Feature, { type: 'hole' }>, ctx: EvalContext, index: number): Annotation3D | null {
  const frame = planeFrame(f.plane, ctx, `${f.id}.plane`)
  const pts = resolvePositions(f.positions, f.repeat, ctx, f.id)
  if (pts.length === 0) return null
  const d = ctx.pos(f.diameter, `${f.id}.diameter`)
  const through = !!f.throughAll
  const depth = through ? undefined : ctx.opt(f.depth, `${f.id}.depth`)
  const axis = f.reverse ? frame.n : v3.scale(frame.n, -1)
  let head: HoleHead | undefined
  if (f.kind === 'counterbored' && f.headDiameter !== undefined) {
    head = { kind: 'counterbored', diameter: ctx.pos(f.headDiameter), depth: ctx.opt(f.headDepth) }
  } else if (f.kind === 'countersunk' && f.headDiameter !== undefined) {
    head = { kind: 'countersunk', diameter: ctx.pos(f.headDiameter), angle: ctx.opt(f.headAngle) ?? 90 }
  }
  const thread = f.thread ? { size: f.thread.size, depth: ctx.opt(f.thread.depth) } : undefined
  let pattern: { center: V3; radius: number } | undefined
  if (f.repeat?.type === 'circular') {
    const c = ctx.vec2(f.repeat.center)
    const r = Math.hypot(pts[0]![0] - c[0], pts[0]![1] - c[1])
    if (r > 1e-6) pattern = { center: toWorld(frame, c), radius: r }
  }
  return {
    kind: 'hole',
    id: `hole_${index}`,
    featureId: f.id,
    lines: holeLines(pts.length, d, through, depth, thread, head),
    count: pts.length,
    diameter: d,
    depth,
    through,
    thread: thread?.size,
    head,
    axis,
    centers: pts.map((p) => toWorld(frame, p)),
    pattern,
  }
}

function circleAnnotations(f: Extract<Feature, { type: 'pad' | 'pocket' }>, ctx: EvalContext, out: Annotation3D[]): void {
  const sk = resolveSketch(f.sketch, ctx, f.id)
  // Circles drawn inside another circle of the same sketch are holes of a ring (inner); the others are outer.
  const circles = sk.loops.filter((l): l is Extract<Loop, { kind: 'circle' }> => l.kind === 'circle')
  for (const c of circles) {
    if (out.filter((a) => a.kind === 'diameter').length >= MAX_DIAMETERS) return
    const center = toWorld(sk.frame, c.center)
    const dia = 2 * c.radius
    const dup = out.some(
      (a) => a.kind === 'diameter' && Math.abs(a.diameter - dia) < 1e-6 && v3.len(v3.sub(a.center, center)) < 1e-6,
    )
    if (dup) continue
    const inside = circles.some((o) => o !== c && o.radius > c.radius && Math.hypot(o.center[0] - c.center[0], o.center[1] - c.center[1]) + c.radius <= o.radius + 1e-9)
    out.push({
      kind: 'diameter',
      id: `dia_${out.length}`,
      featureId: f.id,
      center,
      axis: sk.frame.n,
      diameter: dia,
      inner: f.type === 'pocket' || inside,
    })
  }
}

function revolvedAnnotation(f: Extract<Feature, { type: 'shaft' }>, ctx: EvalContext, index: number): Annotation3D | null {
  const sk = resolveSketch(f.sketch, ctx, f.id)
  const axial = (p: V2) => (f.axis === 'u' ? p[0] : p[1])
  const radial = (p: V2) => Math.abs(f.axis === 'u' ? p[1] : p[0])
  const steps: Array<{ from: number; to: number; diameter: number }> = []
  const breaks = new Set<number>()
  for (const loop of sk.loops) {
    if (loop.kind !== 'segments') continue
    for (const s of loop.segments) {
      if (s.kind !== 'line') continue
      const r0 = radial(s.from)
      const r1 = radial(s.to)
      const a0 = axial(s.from)
      const a1 = axial(s.to)
      if (r0 > 1e-6 || r1 > 1e-6) {
        breaks.add(Math.round(a0 * 1e6) / 1e6)
        breaks.add(Math.round(a1 * 1e6) / 1e6)
      }
      if (Math.abs(r0 - r1) < 1e-9 && r0 > 1e-6 && Math.abs(a1 - a0) > 1e-6) {
        steps.push({ from: Math.min(a0, a1), to: Math.max(a0, a1), diameter: 2 * r0 })
      }
    }
  }
  if (steps.length === 0) return null
  // One step per diameter (the longest), ordered along the axis.
  const best = new Map<string, { from: number; to: number; diameter: number }>()
  for (const s of steps) {
    const k = s.diameter.toFixed(6)
    const prev = best.get(k)
    if (!prev || s.to - s.from > prev.to - prev.from) best.set(k, s)
  }
  const axisDir = f.axis === 'u' ? sk.frame.u : sk.frame.v
  const radialDir = f.axis === 'u' ? sk.frame.v : sk.frame.u
  return {
    kind: 'revolved',
    id: `rev_${index}`,
    featureId: f.id,
    origin: sk.frame.origin,
    axis: axisDir,
    radial: radialDir,
    steps: [...best.values()].sort((a, b) => a.from - b.from),
    breaks: [...breaks].sort((a, b) => a - b),
  }
}

function noteAnnotations(part: Part, ctx: EvalContext, out: Annotation3D[]): void {
  const radii = new Set<string>()
  const chamfers = new Set<string>()
  const shells = new Set<string>()
  for (const f of part.features) {
    if (f.suppressed) continue
    try {
      if (f.type === 'fillet') radii.add(fmtDim(ctx.pos(f.radius)))
      else if (f.type === 'chamfer') chamfers.add(fmtDim(ctx.pos(f.distance)))
      else if (f.type === 'shell') shells.add(fmtDim(ctx.pos(f.thickness)))
    } catch {
      /* invalid expression: reported by the validation */
    }
  }
  if (radii.size === 1) out.push({ kind: 'note', id: 'note_r', text: `Radios no indicados R${[...radii][0]}` })
  else if (radii.size > 1) out.push({ kind: 'note', id: 'note_r', text: `Redondeos: ${[...radii].map((r) => `R${r}`).join(', ')}` })
  if (chamfers.size) out.push({ kind: 'note', id: 'note_c', text: `Chaflanes ${[...chamfers].map((c) => `${c}×45°`).join(', ')}` })
  if (shells.size) out.push({ kind: 'note', id: 'note_s', text: `Espesor de pared ${[...shells].join(', ')}` })
  if (part.sheetMetal) {
    try {
      const t = fmtDim(ctx.pos(part.sheetMetal.thickness))
      const r = part.sheetMetal.bendRadius !== undefined ? fmtDim(ctx.pos(part.sheetMetal.bendRadius)) : null
      out.push({ kind: 'note', id: 'note_sm', text: `Chapa e = ${t}${r ? `, radio interior de plegado R${r}` : ''}` })
    } catch {
      /* ignore */
    }
  }
}

/**
 * Annotations of one part (part coordinates) or, with partId null, of a whole assembly (overall size only).
 * `bbox` is the bounding box of what is drawn.
 */
export function deriveAnnotations(
  model: CadModel,
  resolution: ModelParameterResolution,
  partId: string | null,
  bbox: [V3, V3],
): Annotation3D[] {
  const out: Annotation3D[] = []
  for (const axis of [0, 1, 2] as const) {
    const min = bbox[0][axis]
    const max = bbox[1][axis]
    if (max - min > 1e-6) out.push({ kind: 'overall', id: `overall_${'XYZ'[axis]}`, axis, min, max })
  }
  if (!partId) return out
  const part = model.parts.find((p) => p.id === partId)
  if (!part) return out
  const ctx = partContext(model, part.id, resolution)
  let holeIndex = 0
  let revIndex = 0
  for (const f of part.features) {
    if (f.suppressed) continue
    try {
      if (f.type === 'hole') {
        const a = holeAnnotation(f, ctx, holeIndex++)
        if (a) out.push(a)
      } else if (f.type === 'pad' || f.type === 'pocket') {
        circleAnnotations(f, ctx, out)
      } else if (f.type === 'shaft') {
        const a = revolvedAnnotation(f, ctx, revIndex++)
        if (a) out.push(a)
      }
    } catch {
      /* features with invalid values are reported by the validation; no annotation */
    }
  }
  noteAnnotations(part, ctx, out)
  return out
}
