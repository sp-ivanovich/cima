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

/**
 * Principal views by role: "front" is the main view (alzado), "top" the view from above it (planta), "side" the
 * view from its left (perfil, first angle) or right (third angle) and "iso" the isometric view. Which side of the
 * part the main view shows is the drawing orientation.
 */
export type ViewId = 'front' | 'top' | 'side' | 'iso'
export const VIEW_IDS: readonly ViewId[] = ['front', 'top', 'side', 'iso']
/** Views of the sheet: the principal views plus detail views ("detail-B"). */
export type SheetViewId = ViewId | `detail-${string}`
/** ISO first angle (European, "E") or third angle (American). */
export type ProjectionMethod = 'first' | 'third'

/**
 * Side of the part shown by the main view: "front" = seen from -Y (the default of earlier versions), "back" from
 * +Y, "left" from -X, "right" from +X, "top" from +Z, "bottom" from -Z. "auto" lets CIMA choose the most
 * informative one (see chooseOrientation in src/kernel/drawing.ts).
 */
export type MainView = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom'
export type Orientation = 'auto' | MainView
export const MAIN_VIEWS: readonly MainView[] = ['front', 'back', 'left', 'right', 'top', 'bottom']

/** A principal view drawn as a full section through a plane parallel to the view. */
export interface SectionSpec {
  view: 'front' | 'top' | 'side'
  /**
   * Position of the cutting plane along the view's depth axis, in model coordinates (the global axis the view
   * looks along: Y for the front view in the default orientation). Default: through the holes and bores that
   * lie in a plane parallel to the view (the most informative position), else through the most material.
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
  /** Side of the part shown by the main view (alzado); "auto" = the most informative one. */
  orientation: Orientation
  views: Record<ViewId, boolean>
  sections: SectionSpec[]
  /**
   * Automatic detail views (small features enlarged at a standard scale) and, without explicit sections, an
   * automatic section through holes or cavities that the views only show with hidden lines.
   */
  autoViews: boolean
  /** Automatic dimensions and hole callouts. */
  dimensions: boolean
  hiddenLines: boolean
  centerLines: boolean
  /** Extra general notes (user or assistant), one per line. */
  notes: string[]
  /** e.g. "ISO 2768-mK"; empty = no general tolerance note. */
  generalTolerance: string
  titleBlock: TitleBlock
  /**
   * Values typed by the user for the title block of the CATIA drawing start model (template), by field key (see
   * src/shared/drawing/template.ts). Only the fields the user changed; the others take CIMA's automatic value or
   * keep the template's own text.
   */
  templateFields: Record<string, string>
}

export const DEFAULT_DRAWING_OPTIONS: DrawingOptions = {
  target: 'model',
  format: 'auto',
  scale: 'auto',
  projection: 'first',
  orientation: 'auto',
  views: { front: true, top: true, side: true, iso: true },
  sections: [],
  autoViews: true,
  dimensions: true,
  hiddenLines: true,
  centerLines: true,
  notes: [],
  generalTolerance: 'ISO 2768-mK',
  titleBlock: {},
  templateFields: {},
}

function stringRecord(o: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!o || typeof o !== 'object' || Array.isArray(o)) return out
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) if (typeof v === 'string') out[k] = v
  return out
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
    orientation: src.orientation && (src.orientation === 'auto' || MAIN_VIEWS.includes(src.orientation)) ? src.orientation : d.orientation,
    views: { ...d.views, ...(src.views ?? {}) },
    sections: Array.isArray(src.sections)
      ? src.sections.filter((s) => s && (s.view === 'front' || s.view === 'top' || s.view === 'side')).slice(0, 3)
      : [],
    autoViews: src.autoViews ?? d.autoViews,
    dimensions: src.dimensions ?? d.dimensions,
    hiddenLines: src.hiddenLines ?? d.hiddenLines,
    centerLines: src.centerLines ?? d.centerLines,
    notes: Array.isArray(src.notes) ? src.notes.filter((n) => typeof n === 'string' && n.trim()).map((n) => n.trim()) : [],
    generalTolerance: typeof src.generalTolerance === 'string' ? src.generalTolerance : d.generalTolerance,
    titleBlock: { ...(src.titleBlock ?? {}) },
    templateFields: stringRecord(src.templateFields),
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
  /**
   * Bend of a formed (sheet-metal) profile: concentric inner and outer arcs around an axis along the extrusion.
   * `from` / `to` are the radial unit directions of both ends of the arc (model coordinates).
   */
  | { kind: 'bend'; id: string; featureId: string; center: V3; axis: V3; inner: number; thickness: number; from: V3; to: V3 }
  /**
   * Convex arc of the outer profile of a pad (rounded end of a lug or clevis, rounded corner): centre and axis
   * (model coordinates), radius and the radial unit directions of its start, middle and end points.
   */
  | { kind: 'arc'; id: string; featureId: string; center: V3; axis: V3; radius: number; from: V3; mid: V3; to: V3 }
  /** Groove of a revolved part: axial range on the axis (same parameter as the revolved steps) and bottom diameter. */
  | { kind: 'groove'; id: string; featureId: string; origin: V3; axis: V3; radial: V3; from: number; to: number; diameter: number; outer: number }

/** Cut face of a section view: SVG path data (view coordinates) and its characteristic width (model mm). */
export interface HatchRegion {
  d: string
  /** About twice area / perimeter: the thickness of a strip, the diameter of a disc. */
  width: number
  /** Area (model mm²). */
  area: number
  /** Number of holes (inner boundaries) of the cut face. */
  holes?: number
}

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
  /** Section faces (filled with hatching, or solid when thin on paper), SVG path data in the same convention. */
  hatch: HatchRegion[]
  /** 2D bounding box of the visible geometry (view coordinates). */
  min: [number, number]
  max: [number, number]
  /** Section view: label, cutting plane position along the global axis `axis` and how it was chosen. */
  section?: { label: string; at: number; axis: 0 | 1 | 2; auto: boolean }
}

/** Orientation actually used for the drawing (resolved from the options). */
export interface DrawingOrientation {
  main: MainView
  /** True when CIMA chose it (orientation "auto"). */
  auto: boolean
  /** Short explanation of the automatic choice (Spanish, shown in the Plano tab). */
  reason?: string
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
  orientation: DrawingOrientation
  views: ViewGeometry[]
  annotations: Annotation3D[]
  /**
   * Positions of the planar faces perpendicular to a global axis (single parts): the steps of the outline that the
   * dimension chains cover (silhouettes and tangent edges of curved faces are not steps).
   */
  planes?: Array<{ axis: 0 | 1 | 2; at: number }>
  bom: BomRow[]
  warnings: string[]
}

/**
 * A dimension of the sheet in view coordinates (model mm in the view axes, like the callouts):
 *  - "h" / "v": horizontal / vertical distance between the measured points a and b;
 *  - "a": distance along the segment a-b (aligned);
 *  - "r": radius, a = centre and b = point on the arc.
 * `at` is the middle of the value, on the dimension line: it fixes where the dimension line runs (outside the
 * part) and where the value sits.
 */
export interface LayoutDimension {
  view: SheetViewId
  orient: 'h' | 'v' | 'a' | 'r'
  a: [number, number]
  b: [number, number]
  at: [number, number]
  value: number
  /** Symbol before the value ("Ø", "R"). */
  prefix?: string
  /** Text as written on the sheet ("Ø40", "12,5"). */
  text: string
}

/** Result of the composer: the sheet as SVG and the layout that CATIA reproduces. */
export interface DrawingLayout {
  format: SheetFormat
  width: number
  height: number
  scale: number
  projection: ProjectionMethod
  orientation: DrawingOrientation
  views: Array<{
    id: SheetViewId
    /** View name as shown on the sheet and in CATIA ("Alzado", "Sección A-A", "Detalle B (5:1)"). */
    name: string
    H: V3
    V: V3
    /** Sheet position (mm) of the view origin (projection of the model origin). */
    ox: number
    oy: number
    /** Scale of the view (detail views are enlarged; the others use the sheet scale). */
    scale: number
    /** Section view: cutting line in the parent view and the side the material is kept. */
    section?: { label: string; parent: ViewId; profile: [number, number, number, number]; side: 0 | 1 }
    /** Detail view: circle (centre and radius in parent view coordinates, model mm) around the enlarged feature. */
    detail?: { label: string; parent: ViewId; center: [number, number]; radius: number }
  }>
  /** Leader texts (hole callouts, diameters) in view coordinates (model mm). */
  callouts: Array<{ view: SheetViewId; lines: string[]; anchor: [number, number]; at: [number, number] }>
  /** Dimensions exactly as placed on the sheet (outside the views), reproduced as CATIA drawing dimensions. */
  dimensions: LayoutDimension[]
  /** Hidden lines drawn (dashed) in the principal views (option "Líneas ocultas"). */
  hiddenLines: boolean
  notes: string[]
  title: Required<Pick<TitleBlock, 'title' | 'number'>> & TitleBlock & { date: string; scaleText: string }
  bom: BomRow[]
  /** Frame and title block rectangles (sheet mm), drawn when there is no drawing template. */
  frame: [number, number, number, number]
  titleRect: [number, number, number, number]
  warnings: string[]
}
