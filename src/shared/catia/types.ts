/**
 * Contracts of the CATIA connectors (V5 and 3DEXPERIENCE).
 *
 * Flow: renderer -> main (CatiaPushRequest) -> script generator (shared, pure TS) -> cscript.exe
 * -> CATIA COM automation. The generated script reports progress on stdout using lines that start
 * with CATIA_LINE_PREFIX followed by a JSON payload (CatiaScriptEvent).
 */
import type { CadModel } from '../model/schema'
import type { ParamOverrides } from '../model/evaluate'
import type { Annotation3D, DrawingLayout } from '../drawing/types'
import type { TemplateWrite } from '../drawing/template'

export type { TemplateField, TemplateReadResult, TemplateWrite } from '../drawing/template'

export type CatiaTarget = 'v5' | '3dx'

/** Local start model (Documents.NewFrom template) listed in the CATIA tab. */
export interface CatiaStartModel {
  /** File name without extension (shown in the UI). */
  name: string
  /** Absolute path of the template file. */
  path: string
  type: 'part' | 'product' | 'drawing'
}

export interface CatiaScriptOptions {
  target: CatiaTarget
  /** 'vbs' = external script run by cscript (attaches via COM); 'catscript' = macro run inside CATIA. */
  flavor: 'vbs' | 'catscript'
  /** Create CATIA user parameters for the model parameters. */
  createParameters: boolean
  /** Drive feature dimensions with formulas referencing the user parameters. */
  createFormulas: boolean
  /** Apply part colors. */
  applyColors: boolean
  /** If set, save the documents (CATPart / CATProduct) into this folder (V5 only). */
  saveDirectory?: string
  /** If set together with saveDirectory, also export a STEP file of the root document. */
  exportStep?: boolean
  /** V5 only: path of a local .CATPart / .CATProduct start model, opened with Documents.NewFrom instead of an empty document. */
  startModel?: string
  /** V5 only: custom name for the Part/Product created from the start model; overrides the model's part name (PartNumber, saved file name). */
  startModelName?: string
  /**
   * Rebuild inside the active CATIA part instead of creating a new document (single-part models).
   * The previous CIMA features, sketches, formulas and parameters of that part are removed first.
   */
  inPlace?: boolean
  /**
   * Apply the changes of a model with base "reference" to the existing CATIA part they were designed on
   * (appended to its main body, with fixed values). Applying the same session again replaces its changes.
   */
  edit?: CatiaEditTarget
  /**
   * V5 only: PowerCopies that build sheet-metal parts described with a web and flanges as Aerospace Sheet Metal
   * features (Settings › CATIA). Without them those parts are built as Part Design solids.
   */
  powerCopies?: SheetMetalPowerCopies
}

/**
 * The "web + one flange" PowerCopy: its name, the names of its inputs and of its published parameters, as defined in
 * the CATPart (PowerCopy definition › Inputs / Parameters).
 */
export interface WebFlangePowerCopy {
  /** PowerCopy name in the CATPart, e.g. "PowerCopy.1". */
  name: string
  /** Support plane of the web (outer face of the web). */
  webPlane: string
  /** Boundary line of the web on the flange edge. */
  flangeEdge: string
  /** Boundary line of the web opposite to the flange edge. */
  oppositeEdge: string
  /** Side boundary line at the start of the flange edge. */
  sideEdge1: string
  /** Side boundary line at the end of the flange edge. */
  sideEdge2: string
  /** Support plane of the flange (outer face of the flange, through the flange edge). */
  flangePlane: string
  /** Published parameters ('' = not published: the PowerCopy keeps its own value). */
  heightParam: string
  angleParam: string
  radiusParam: string
  /** Reverse the normal of the support planes (to settle the material side after the first test in CATIA). */
  invertWebPlane: boolean
  invertFlangePlane: boolean
}

/** The "web only" PowerCopy: a web bounded by four lines on its support plane (no flange). */
export interface WebOnlyPowerCopy {
  /** CATPart that holds it ('' = the same CATPart as the web + flange PowerCopy). */
  path: string
  /** PowerCopy name in the CATPart, e.g. "PowerCopy.1". */
  name: string
  /** Support plane of the web (outer face of the web). */
  webPlane: string
  /** Boundary lines in order around the contour: edge i of the web goes to edges[i]. */
  edge1: string
  edge2: string
  edge3: string
  edge4: string
  /** Reverse the normal of the web plane (material side, after the first test in CATIA). */
  invertWebPlane: boolean
}

/** PowerCopies of sheet metal (Aerospace Sheet Metal) available to CIMA. */
export interface SheetMetalPowerCopies {
  /** CATPart that holds the web + flange PowerCopy ('' = not configured). */
  path: string
  webFlange: WebFlangePowerCopy
  web: WebOnlyPowerCopy
}

/** Existing CATIA part that receives the changes of a model with base "reference". */
export interface CatiaEditTarget {
  /** Document name as CATIA shows it, e.g. "PIEZA_0001.CATPart". */
  documentName: string
  /** Editing session id: changes applied before with the same id are replaced. */
  session: string
}

export interface CatiaScriptRequest {
  model: CadModel
  overrides: ParamOverrides
  options: CatiaScriptOptions
}

export interface CatiaPushRequest extends CatiaScriptRequest {
  jobId: string
  /** Kill cscript after this many milliseconds (default 10 minutes). */
  timeoutMs?: number
}

/**
 * Which 3D document a drawing or the 3D annotations are made from: the active part or product; when the active
 * document is a drawing, the 3D document its views show; else an open document with one of these names (the part
 * CIMA sent last, the model's part name). The script logs which one it used.
 */
export interface CatiaSourceHint {
  /** Document names or part numbers to look for, in order of preference (with or without extension). */
  names: string[]
}

/** Native 2D drawing (CATDrawing) of a CATIA part or product, from the CIMA drawing layout. */
export interface CatiaDrawingRequest {
  jobId: string
  target: CatiaTarget
  layout: DrawingLayout
  /**
   * .CATDrawing start model (V5): its frame, title block and notes are used and CIMA draws none of them.
   * Empty = CIMA frame, title block and notes.
   */
  template?: string
  /**
   * Values for the title block of the start model (texts, table cells and ditto texts of its background view), as
   * edited in the Plano tab. Only with a template.
   */
  templateFields?: TemplateWrite[]
  /**
   * Also run CATIA "Generate dimensions" (CATIA's own associative dimensions from the 3D, placed by CATIA on the
   * geometry). CIMA's dimensions (layout.dimensions) are always created, outside the part.
   */
  generateDimensions: boolean
  source?: CatiaSourceHint
}

/** 3D annotations (FTA) on a CATIA part. */
export interface CatiaAnnotationRequest {
  jobId: string
  target: CatiaTarget
  annotations: Annotation3D[]
  notes: string[]
  /** Bounding box of the part (model mm): overall sizes already given by a diameter are not repeated. */
  bbox?: [[number, number, number], [number, number, number]]
  /** Normals of the drawing's principal views, main view first: annotation views follow the drawing orientation. */
  viewNormals?: Array<[number, number, number]>
  source?: CatiaSourceHint
}

/** Prefix of machine-readable stdout lines emitted by generated scripts. */
export const CATIA_LINE_PREFIX = '@@CIMA@@'

/** Payload of a machine-readable line (JSON after the prefix). */
export type CatiaScriptEvent =
  | { t: 'start'; target: CatiaTarget; version?: string }
  | { t: 'log'; level: 'info' | 'warn' | 'error'; msg: string }
  | { t: 'part'; part: string; status: 'start' | 'ok' | 'error'; msg?: string }
  | { t: 'feature'; part: string; feature: string; status: 'ok' | 'error' | 'skipped'; msg?: string }
  | { t: 'saved'; path: string }
  | { t: 'end'; ok: boolean; errors: number; warnings: number }

export type CatiaJobEvent =
  | { jobId: string; type: 'script'; event: CatiaScriptEvent }
  | { jobId: string; type: 'stdout'; line: string }
  | { jobId: string; type: 'stderr'; line: string }

export interface CatiaFeatureResult {
  part: string
  feature: string
  status: 'ok' | 'error' | 'skipped'
  msg?: string
}

export interface CatiaJobResult {
  jobId: string
  ok: boolean
  exitCode: number | null
  cancelled: boolean
  timedOut: boolean
  durationMs: number
  features: CatiaFeatureResult[]
  errors: string[]
  warnings: string[]
  savedFiles: string[]
  /** Path of the script that was executed (kept for troubleshooting). */
  scriptPath?: string
}

export interface CatiaStatus {
  /** CATIA automation is only possible on Windows. */
  platformSupported: boolean
  cscriptAvailable: boolean
  /** True if a CATIA session answered on COM. */
  running: boolean
  target?: CatiaTarget
  /** Human readable version, e.g. "V5-6R2022 SP3" or "3DEXPERIENCE R2024x". */
  version?: string
  /**
   * cima: "model" when the document was made by CIMA (it carries its CIMA model), "edit" when it is an
   * existing part with changes applied from CIMA; absent for any other document.
   */
  activeDocument?: { name: string; type: string; cima?: 'model' | 'edit' }
  /** Full path of the active document, when available (V5). */
  docPath?: string
  /** Session context from the CATIA window caption: program code (e.g. DERIVAIR), department and user. */
  program?: string
  department?: string
  user?: string
  host?: string
  error?: string
}

export interface CatiaParameterInfo {
  name: string
  value: string
  /** Numeric value in model units (mm / deg) when the parameter is numeric. */
  numeric?: number
  kind?: string
  userParameter: boolean
}

export interface CatiaInspection {
  ok: boolean
  documentName?: string
  documentType?: string
  parameters: CatiaParameterInfo[]
  error?: string
}

/** STEP file used as reference geometry (exported from the active CATIA document or opened from disk). */
export interface ReferenceFile {
  ok: boolean
  /** Display name (document or file name). */
  name?: string
  /** STEP bytes. */
  data?: Uint8Array
  /** Where the STEP file is (exported from CATIA to %TEMP%\cima, or the file the user opened). */
  path?: string
  /** CATIA document the STEP was exported from, e.g. "PIEZA_0001.CATPart" (changes can be applied to it). */
  documentName?: string
  /**
   * The part already had changes applied from CIMA: the STEP is its original geometry (those features were
   * deactivated during the export), editModel holds the changes and session their editing session.
   */
  editModel?: CadModel
  session?: string
  error?: string
}

/** Result of importing the active CATIA document into CIMA. */
export interface CatiaImportResult {
  ok: boolean
  documentName?: string
  documentType?: string
  /** True when the document carries a CIMA model (it was created by CIMA). */
  cimaOrigin: boolean
  /** CIMA model recovered from the document, with the current CATIA parameter values applied. */
  model?: CadModel
  /** Part id the document corresponds to (part documents created from an assembly). */
  partId?: string
  /** Model parameters whose value had been changed by hand in CATIA. */
  changedInCatia: string[]
  /** User parameters of the document (also returned for documents not made by CIMA). */
  parameters: CatiaParameterInfo[]
  warnings: string[]
  error?: string
}

export interface CatiaSetParametersRequest {
  values: Array<{ name: string; value: number }>
}
