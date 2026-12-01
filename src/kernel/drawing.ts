/**
 * Drawing views of a built model: hidden-line removal projections (OpenCascade HLR through replicad) for the
 * front, top, side and isometric views, full sections with their cut faces for hatching, the automatic
 * annotations and the parts list. Environment independent (Web Worker and Node tests).
 */
import { ProjectionCamera, drawProjection, makeBox, makeCompound, makeCylinder, type Drawing, type Shape3D } from 'replicad'
import type { CadModel } from '../shared/model/schema'
import type { V3 } from '../shared/model/geometry'
import { deriveAnnotations } from '../shared/drawing/annotate'
import type { BomRow, DrawingGeometry, DrawingOptions, ViewGeometry, ViewId } from '../shared/drawing/types'
import { DEPTH_AXIS, dot3, viewBasis } from '../shared/drawing/views'
import { errorMessage, placeShape, type ModelBuildResult } from './builder'

const r3 = (n: number) => String(Math.round(n * 1000) / 1000)

function paths(d: Drawing): string[] {
  try {
    const p = d.toSVGPaths() as string[] | string[][]
    return (p as Array<string | string[]>).flat().filter((x): x is string => typeof x === 'string' && x.length > 0)
  } catch {
    return []
  }
}

function bounds2d(d: Drawing): { min: [number, number]; max: [number, number] } | null {
  try {
    const b = d.boundingBox.bounds
    const min: [number, number] = [b[0][0], b[0][1]]
    const max: [number, number] = [b[1][0], b[1][1]]
    if (![...min, ...max].every(Number.isFinite) || max[0] - min[0] < 1e-9 && max[1] - min[1] < 1e-9) return null
    return { min, max }
  } catch {
    return null
  }
}

/** 2D box of the projected 3D bounding box (fallback when HLR returns nothing). */
function projectedBox(bbox: [V3, V3], H: V3, V: V3): { min: [number, number]; max: [number, number] } {
  const us: number[] = []
  const vs: number[] = []
  for (const x of [bbox[0][0], bbox[1][0]])
    for (const y of [bbox[0][1], bbox[1][1]])
      for (const z of [bbox[0][2], bbox[1][2]]) {
        us.push(dot3([x, y, z], H))
        vs.push(dot3([x, y, z], V))
      }
  return { min: [Math.min(...us), Math.min(...vs)], max: [Math.max(...us), Math.max(...vs)] }
}

/** Removes the material between the cutting plane and the viewer (the half space dot(p - P0, N) > 0). */
function cutForSection(shape: Shape3D, N: V3, axis: 0 | 1 | 2, at: number, bbox: [V3, V3]): Shape3D {
  const pad = 1 + 0.01 * Math.max(...[0, 1, 2].map((i) => bbox[1][i]! - bbox[0][i]!))
  const lo: V3 = [bbox[0][0] - pad, bbox[0][1] - pad, bbox[0][2] - pad]
  const hi: V3 = [bbox[1][0] + pad, bbox[1][1] + pad, bbox[1][2] + pad]
  if (N[axis]! > 0) lo[axis] = at
  else hi[axis] = at
  return shape.clone().cut(makeBox(lo, hi)) as Shape3D
}

/** Cut faces (on the section plane, facing the viewer) as SVG path data of triangles in view coordinates. */
function hatchOf(cut: Shape3D, N: V3, axis: 0 | 1 | 2, at: number, H: V3, V: V3): string {
  const out: string[] = []
  for (const f of cut.faces) {
    try {
      if (f.geomType !== 'PLANE') continue
      const n = f.normalAt()
      if (Math.abs(n.x * N[0] + n.y * N[1] + n.z * N[2] - 1) > 1e-4) continue
      const c = f.center
      if (Math.abs([c.x, c.y, c.z][axis]! - at) > 1e-3) continue
      const m = f.mesh({ tolerance: 0.05, angularTolerance: 0.2 })
      // Same convention as replicad's toSVGPaths (SVG y = -v) so hatch and edges share one transform.
      const P = (i: number): [number, number] => {
        const p: V3 = [m.vertices[3 * i]!, m.vertices[3 * i + 1]!, m.vertices[3 * i + 2]!]
        return [dot3(p, H), -dot3(p, V)]
      }
      for (let t = 0; t + 2 < m.triangles.length; t += 3) {
        const a = P(m.triangles[t]!)
        const b = P(m.triangles[t + 1]!)
        const d = P(m.triangles[t + 2]!)
        out.push(`M${r3(a[0])} ${r3(a[1])}L${r3(b[0])} ${r3(b[1])}L${r3(d[0])} ${r3(d[1])}Z`)
      }
    } catch {
      /* skip faces that cannot be meshed */
    }
  }
  return out.join('')
}

function project(shape: Shape3D, id: ViewId, opt: DrawingOptions, bbox: [V3, V3], warnings: string[], isAssembly: boolean): ViewGeometry {
  const b = viewBasis(id, opt.projection)
  const section = id === 'iso' ? undefined : opt.sections.find((s) => s.view === id)
  let target = shape
  let hatch = ''
  let sectionInfo: ViewGeometry['section']
  if (section) {
    const axis = DEPTH_AXIS[id as 'front' | 'top' | 'side']
    const at = section.at ?? (bbox[0][axis] + bbox[1][axis]) / 2
    try {
      target = cutForSection(shape, b.N, axis, at, bbox)
      hatch = hatchOf(target, b.N, axis, at, b.H, b.V)
      sectionInfo = { label: (section.label || 'A').slice(0, 2).toUpperCase(), at }
    } catch (e) {
      warnings.push(`Sección de la vista ${id}: ${errorMessage(e)}`)
      target = shape
    }
  }
  let visible: string[] = []
  let hidden: string[] = []
  let box: { min: [number, number]; max: [number, number] } | null = null
  try {
    const cam = new ProjectionCamera([0, 0, 0], b.N, b.H)
    const proj = drawProjection(target, cam)
    visible = paths(proj.visible)
    // Section views show what is cut: no hidden lines (ISO 128).
    // Assemblies: no hidden lines either (they only add clutter between the parts).
    if (opt.hiddenLines && id !== 'iso' && !sectionInfo && !isAssembly) hidden = paths(proj.hidden)
    box = bounds2d(proj.visible)
  } catch (e) {
    warnings.push(`Vista ${id}: ${errorMessage(e)}`)
  }
  const bb = box ?? projectedBox(bbox, b.H, b.V)
  return { id, H: b.H, V: b.V, N: b.N, visible, hidden, hatch, min: bb.min, max: bb.max, section: sectionInfo }
}

/**
 * Length of material around a hole along its axis, from its entry point: a thin tube just outside the hole is
 * intersected with the solid. Gives where a through hole really ends (for its centre line in side views).
 */
function holeSpan(shape: Shape3D, entry: V3, axis: V3, diameter: number, maxLen: number): number | undefined {
  try {
    const r = diameter / 2
    const start: V3 = [entry[0] - axis[0] * 0.05, entry[1] - axis[1] * 0.05, entry[2] - axis[2] * 0.05]
    const ring = makeCylinder(r + 0.6, maxLen, start, axis).cut(makeCylinder(r + 0.15, maxLen, start, axis))
    const inter = shape.clone().intersect(ring) as Shape3D
    const b = inter.boundingBox.bounds
    let tMax = 0
    for (const x of [b[0][0], b[1][0]])
      for (const y of [b[0][1], b[1][1]])
        for (const z of [b[0][2], b[1][2]]) tMax = Math.max(tMax, (x - entry[0]) * axis[0] + (y - entry[1]) * axis[1] + (z - entry[2]) * axis[2])
    return tMax > 1e-3 && Number.isFinite(tMax) ? tMax : undefined
  } catch {
    return undefined
  }
}

function bomOf(model: CadModel): BomRow[] {
  if (model.kind !== 'assembly') return []
  const counts = new Map<string, number>()
  for (const i of model.instances ?? []) counts.set(i.part, (counts.get(i.part) ?? 0) + 1)
  return model.parts
    .filter((p) => counts.has(p.id))
    .map((p, i) => ({ item: i + 1, partId: p.id, name: p.name, qty: counts.get(p.id)!, material: p.material }))
}

/**
 * Projected views, annotations and parts list of the model (or of one of its parts) for the drawing composer.
 */
export function computeDrawingGeometry(model: CadModel, built: ModelBuildResult, opt: DrawingOptions): DrawingGeometry {
  const warnings: string[] = []
  const part = opt.target !== 'model' ? model.parts.find((p) => p.id === opt.target) : model.kind === 'part' ? model.parts[0] : undefined
  if (opt.target !== 'model' && !part) warnings.push(`La pieza «${opt.target}» no existe: se dibuja el modelo completo.`)
  let shape: Shape3D | null = null
  if (part) {
    shape = built.parts.find((p) => p.partId === part.id)?.shape ?? null
  } else {
    const byId = new Map(built.parts.map((p) => [p.partId, p.shape]))
    const placed: Shape3D[] = []
    for (const pl of built.placements) {
      const s = byId.get(pl.partId)
      if (!s) continue
      try {
        placed.push(placeShape(s, pl.transform))
      } catch {
        /* skip */
      }
    }
    if (placed.length === 1) shape = placed[0]!
    else if (placed.length > 1) shape = makeCompound(placed) as unknown as Shape3D
  }
  const name = part ? part.name : model.name
  const isAssembly = !part && model.kind === 'assembly'
  if (!shape) {
    return { target: part?.id ?? 'model', name, isAssembly, bbox: [[0, 0, 0], [0, 0, 0]], views: [], annotations: [], bom: [], warnings: [...warnings, 'No hay geometría que dibujar.'] }
  }
  const bb = shape.boundingBox.bounds as [V3, V3]
  const bbox: [V3, V3] = [
    [bb[0][0], bb[0][1], bb[0][2]],
    [bb[1][0], bb[1][1], bb[1][2]],
  ]
  const ids = (['front', 'top', 'side', 'iso'] as ViewId[]).filter((id) => opt.views[id])
  const views = (ids.length ? ids : (['front'] as ViewId[])).map((id) => project(shape!, id, opt, bbox, warnings, isAssembly))
  let annotations: DrawingGeometry['annotations'] = []
  try {
    annotations = deriveAnnotations(model, built.resolution, part?.id ?? null, bbox)
  } catch (e) {
    warnings.push(`Anotaciones: ${errorMessage(e)}`)
  }
  const diag = Math.hypot(bbox[1][0] - bbox[0][0], bbox[1][1] - bbox[0][1], bbox[1][2] - bbox[0][2]) + 1
  for (const a of annotations) {
    if (a.kind === 'hole' && a.through && a.centers.length) a.span = holeSpan(shape, a.centers[0]!, a.axis, a.diameter, diag)
  }
  return {
    target: part?.id ?? 'model',
    name,
    isAssembly,
    material: part?.material,
    bbox,
    views,
    annotations,
    bom: isAssembly ? bomOf(model) : [],
    warnings,
  }
}
