/**
 * 2D drawings (planos) and 3D annotations — shared contract.
 *
 * One description drives every output:
 *  - the in-app drawing (SVG preview, PDF/SVG export), composed in src/shared/drawing/compose.ts;
 *  - the native CATDrawing generated in CATIA (src/main/catia/drawing-script.ts);
 *  - the 3D annotations: labels in the viewer and FTA annotations in CATIA (src/main/catia/fta-script.ts).
 *
 * Everything is automatic: views, scale and format, dimensions, hole callouts and notes are derived from the
 * model. DrawingOptions only holds what the user or the assistant chose to change.
 */
import type { V3 } from '../model/geometry'

export type SheetFormat = 'A4' | 'A3' | 'A2' | 'A1' | 'A0'
export const SHEET_FORMATS: readonly SheetFormat[] = ['A4', 'A3', 'A2', 'A1', 'A0']
/** Landscape sheet sizes (mm), ISO 216. */
export const SHEET_SIZES: Record<SheetFormat, { w: number; h: number }> = {
  A4: { w: 297, h: 210 },
  A3: { w: 420, h: 297 },
  A2: { w: 594, h: 420 },
  A1: { w: 841, h: 594 },
  A0: { w: 1189, h: 841 },
}
/** ISO 5455 scales, largest first (2 = 2:1, 0.5 = 1:2). */
export const STANDARD_SCALES: readonly number[] = [10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01]

export type ViewId = 'front' | 'top' | 'side' | 'iso'
export const VIEW_IDS: readonly ViewId[] = ['front', 'top', 'side', 'iso']
/** ISO first angle (European, "E") or third angle (American). */
export type ProjectionMethod = 'first' | 'third'

/** A principal view drawn as a full section through a plane parallel to the view. */
export interface SectionSpec {
  view: 'front' | 'top' | 'side'
  /**
   * Position of the cutting plane along the view's depth axis, in model coordinates: Y for the front view,
   * Z for the top view, X for the side view. Default: through the middle of the part.
   */
  at?: number
  /** Letter of the section ("A" -> "A-A"). */
  label?: string
}

export interface TitleBlock {
  title?: string
  number?: string
  material?: string
  author?: string
  revision?: string
  organization?: string
}

export interface DrawingOptions {
  /** 'model' = the whole part or assembly; otherwise the id of one part of an assembly. */
  target: string
  format: 'auto' | SheetFormat
  scale: 'auto' | number
  projection: ProjectionMethod
  views: Record<ViewId, boolean>
  sections: SectionSpec[]
  /** Automatic dimensions and hole callouts. */
  dimensions: boolean
  hiddenLines: boolean
  centerLines: boolean
  /** Extra general notes (user or assistant), one per line. */
  notes: string[]
  /** e.g. "ISO 2768-mK"; empty = no general tolerance note. */
  generalTolerance: string
  titleBlock: TitleBlock
}

export const DEFAULT_DRAWING_OPTIONS: DrawingOptions = {
  target: 'model',
  format: 'auto',
  scale: 'auto',
  projection: 'first',
  views: { front: true, top: true, side: true, iso: true },
  sections: [],
  dimensions: true,
  hiddenLines: true,
  centerLines: true,
  notes: [],
  generalTolerance: 'ISO 2768-mK',
  titleBlock: {},
}

/** Fills missing fields with the defaults (options come from projects, the UI and the assistant). */
export function normalizeDrawingOptions(o?: Partial<DrawingOptions> | null): DrawingOptions {
  const d = DEFAULT_DRAWING_OPTIONS
  const src = o ?? {}
  const format = src.format && (src.format === 'auto' || SHEET_FORMATS.includes(src.format)) ? src.format : d.format
  const scale = typeof src.scale === 'number' && src.scale > 0 && Number.isFinite(src.scale) ? src.scale : 'auto'
  return {
    target: typeof src.target === 'string' && src.target ? src.target : d.target,
    format,
    scale,
    projection: src.projection === 'third' ? 'third' : 'first',
    views: { ...d.views, ...(src.views ?? {}) },
    sections: Array.isArray(src.sections)
      ? src.sections.filter((s) => s && (s.view === 'front' || s.view === 'top' || s.view === 'side')).slice(0, 3)
      : [],
    dimensions: src.dimensions ?? d.dimensions,
    hiddenLines: src.hiddenLines ?? d.hiddenLines,
    centerLines: src.centerLines ?? d.centerLines,
    notes: Array.isArray(src.notes) ? src.notes.filter((n) => typeof n === 'string' && n.trim()).map((n) => n.trim()) : [],
    generalTolerance: typeof src.generalTolerance === 'string' ? src.generalTolerance : d.generalTolerance,
    titleBlock: { ...(src.titleBlock ?? {}) },
  }
}

/** "1:2", "2:1", "1:1". */
export function scaleText(s: number): string {
  if (s >= 1) return `${trimNum(s)}:1`
  return `1:${trimNum(1 / s)}`
}

/** Parses "1:2", "2:1", "0.5", "1/2" into a scale factor (null when invalid). */
export function parseScale(text: string): number | null {
  const t = text.trim().replace(',', '.')
  let m = /^(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/.exec(t)
  if (m) {
    const a = Number(m[1])
    const b = Number(m[2])
    return a > 0 && b > 0 ? a / b : null
  }
  m = /^\d+(?:\.\d+)?$/.exec(t)
  if (m) {
    const v = Number(t)
    return v > 0 ? v : null
  }
  return null
}

function trimNum(n: number): string {
  return String(Math.round(n * 1000) / 1000)
}

// ---------------------------------------------------------------------------
// Annotations derived from the model (3D, in part / model coordinates)
// ---------------------------------------------------------------------------

export interface HoleHead {
  kind: 'counterbored' | 'countersunk'
  diameter: number
  depth?: number
  angle?: number
}

export type Annotation3D =
  /** Overall size of the part along a global axis. */
  | { kind: 'overall'; id: string; axis: 0 | 1 | 2; min: number; max: number }
  /** A hole feature (all its copies): callout text, centres on the entry face and drilling axis. */
  | {
      kind: 'hole'
      id: string
      featureId: string
      /** Callout lines, e.g. ["4× Ø9 pasante"] or ["Ø6,8 ↧15", "M8 ↧12"]. */
      lines: string[]
      count: number
      diameter: number
      depth?: number
      through: boolean
      thread?: string
      head?: HoleHead
      /** Unit drilling direction (into the material). */
      axis: V3
      /** Entry points (on the entry plane). */
      centers: V3[]
      /** Bolt circle when the holes are a circular pattern. */
      pattern?: { center: V3; radius: number }
      /** Length of material around the hole along its axis (measured on the solid; for centre lines). */
      span?: number
    }
  /** A circular profile of a pad or pocket (outer diameter of a disc, a bore...). */
  | { kind: 'diameter'; id: string; featureId: string; center: V3; axis: V3; diameter: number; inner: boolean }
  /** A revolved feature (shaft): diameters per step and the axial break points. */
  | {
      kind: 'revolved'
      id: string
      featureId: string
      origin: V3
      axis: V3
      radial: V3
      steps: Array<{ from: number; to: number; diameter: number }>
      breaks: number[]
    }
  /** General note derived from the model (radii, chamfers, wall thickness, sheet metal...). */
  | { kind: 'note'; id: string; text: string }

/** Drawing geometry computed by the geometry kernel for the composer. */
export interface ViewGeometry {
  id: ViewId
  /** Screen right, screen up and toward-the-viewer directions of the view (model coordinates). */
  H: V3
  V: V3
  N: V3
  /** SVG path data in view coordinates, model mm, with SVG y = -v (replicad's toSVGPaths convention). */
  visible: string[]
  hidden: string[]
  /** Section faces (filled with hatching), SVG path data in the same convention. */
  hatch: string
  /** 2D bounding box of the visible geometry (view coordinates). */
  min: [number, number]
  max: [number, number]
  section?: { label: string; at: number }
}

export interface BomRow {
  item: number
  partId: string
  name: string
  qty: number
  material?: string
}

export interface DrawingGeometry {
  /** 'model' or part id actually drawn. */
  target: string
  /** Part or assembly name. */
  name: string
  isAssembly: boolean
  material?: string
  bbox: [V3, V3]
  views: ViewGeometry[]
  annotations: Annotation3D[]
  bom: BomRow[]
  warnings: string[]
}

/** Result of the composer: the sheet as SVG and the layout that CATIA reproduces. */
export interface DrawingLayout {
  format: SheetFormat
  width: number
  height: number
  scale: number
  projection: ProjectionMethod
  views: Array<{
    id: ViewId
    H: V3
    V: V3
    /** Sheet position (mm) of the view origin (projection of the model origin). */
    ox: number
    oy: number
    /** Section view: cutting line in the parent view and the side the material is kept. */
    section?: { label: string; parent: ViewId; profile: [number, number, number, number]; side: 0 | 1 }
  }>
  /** Leader texts (hole callouts, diameters) in view coordinates (model mm). */
  callouts: Array<{ view: ViewId; lines: string[]; anchor: [number, number]; at: [number, number] }>
  notes: string[]
  title: Required<Pick<TitleBlock, 'title' | 'number'>> & TitleBlock & { date: string; scaleText: string }
  bom: BomRow[]
  /** Frame and title block rectangles (sheet mm), drawn when there is no drawing template. */
  frame: [number, number, number, number]
  titleRect: [number, number, number, number]
  warnings: string[]
}
