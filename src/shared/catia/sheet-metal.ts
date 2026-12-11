/**
 * Sheet-metal parts (Aerospace Sheet Metal, ASD).
 *
 * The department's ASD start models carry the parameter table that Aerospace Sheet Metal operations need,
 * so a sheet-metal part must be created from a start model whose file name contains "ASD" (V5).
 * ASD operations (Web, Surfacic Flange, Joggle...) have no automation API of their own: a part described with a web
 * and flanges is built natively by instantiating the user's PowerCopies (InstanceFactory) when they are configured
 * (Settings › CATIA) and the part fits them; otherwise, and for parts described as constant-thickness solids, CIMA
 * builds the same geometry with Part Design features inside the ASD start model.
 */
import type { CadModel, Part } from '../model/schema'
import { webOf } from '../model/sheet-metal'
import type { CatiaScriptOptions, CatiaStartModel, SheetMetalPowerCopies, WebFlangePowerCopy, WebOnlyPowerCopy } from './types'

export const isSheetMetalModel = (model: CadModel): boolean => model.parts.some((p) => !!p.sheetMetal)

/** True for an Aerospace Sheet Metal start model (file name contains "ASD"). */
export function isAsdStartModel(pathOrName: string): boolean {
  const base = pathOrName.split(/[\\/]/).pop() ?? pathOrName
  return /asd/i.test(base)
}

/** Start models allowed for the model: only ASD CATParts when it contains sheet-metal parts. */
export function allowedStartModels(model: CadModel | null | undefined, models: CatiaStartModel[]): CatiaStartModel[] {
  if (!model || !isSheetMetalModel(model)) return models
  return models.filter((m) => m.type === 'part' && isAsdStartModel(m.path))
}

/** Reason why the request cannot be sent (sheet metal without an ASD start model), or null. */
export function sheetMetalStartModelProblem(model: CadModel, opts: CatiaScriptOptions): string | null {
  // Changes to an existing part go into that part: no start model involved.
  if (!isSheetMetalModel(model) || opts.target !== 'v5' || opts.inPlace || opts.edit) return null
  if (model.parts.some((p) => p.base === 'reference')) return null
  if (!opts.startModel) {
    return 'Pieza de chapa: selecciona en la pestaña CATIA un modelo de inicio de Aerospace Sheet Metal (CATPart con «ASD» en el nombre); contiene la tabla de parámetros de chapa.'
  }
  if (!isAsdStartModel(opts.startModel) || !/\.catpart$/i.test(opts.startModel)) {
    return `Pieza de chapa: el modelo de inicio «${opts.startModel.split(/[\\/]/).pop()}» no es de Aerospace Sheet Metal. Elige un CATPart cuyo nombre contenga «ASD».`
  }
  return null
}

// ---------------------------------------------------------------------------
// PowerCopies (settings)
// ---------------------------------------------------------------------------

/** Names of the "web + flange" PowerCopy (P1) as published in its definition (Inputs / Parameters tabs). */
export const DEFAULT_WEB_FLANGE_POWERCOPY: WebFlangePowerCopy = {
  name: 'PowerCopy.1',
  webPlane: 'PLANO_WEB',
  flangeEdge: 'BORDE_FLANGE',
  oppositeEdge: 'BORDE_OPUESTO',
  sideEdge1: 'LATERAL_1',
  sideEdge2: 'LATERAL_2',
  flangePlane: 'PLANO_FLANGE',
  heightParam: 'ALTURA_FLANGE',
  angleParam: '',
  radiusParam: '',
  invertWebPlane: false,
  invertFlangePlane: false,
}

/** Names of the "web only" PowerCopy (P1b). */
export const DEFAULT_WEB_POWERCOPY: WebOnlyPowerCopy = {
  path: '',
  name: 'PowerCopy.1',
  webPlane: 'PLANO_WEB',
  edge1: 'BORDE_1',
  edge2: 'BORDE_2',
  edge3: 'BORDE_3',
  edge4: 'BORDE_4',
  invertWebPlane: false,
}

/** Input names of the first version of P1 (before they were renamed): stored settings with them are upgraded. */
const LEGACY_WEB_FLANGE_NAMES = { webPlane: 'Plane.1', flangeEdge: 'Line.2', oppositeEdge: 'Line.3', sideEdge1: 'Line.1', sideEdge2: 'Line.4', flangePlane: 'Plane.2' }

export const DEFAULT_POWERCOPIES: SheetMetalPowerCopies = { path: '', webFlange: DEFAULT_WEB_FLANGE_POWERCOPY, web: DEFAULT_WEB_POWERCOPY }

/** Input fields of the web + flange PowerCopy, in the order they are given to the instance factory. */
export const WEB_FLANGE_INPUTS = ['webPlane', 'flangeEdge', 'sideEdge1', 'oppositeEdge', 'sideEdge2', 'flangePlane'] as const
export type WebFlangeInput = (typeof WEB_FLANGE_INPUTS)[number]

/** Spanish labels of the inputs (settings and log). */
export const WEB_FLANGE_INPUT_LABELS: Record<WebFlangeInput, string> = {
  webPlane: 'Plano del alma',
  flangeEdge: 'Borde del ala',
  sideEdge1: 'Lateral 1 (inicio del borde del ala)',
  oppositeEdge: 'Borde opuesto',
  sideEdge2: 'Lateral 2 (final del borde del ala)',
  flangePlane: 'Plano del ala',
}

/** Input fields of the web only PowerCopy, in contour order. */
export const WEB_INPUTS = ['webPlane', 'edge1', 'edge2', 'edge3', 'edge4'] as const
export type WebInput = (typeof WEB_INPUTS)[number]

export const WEB_INPUT_LABELS: Record<WebInput, string> = {
  webPlane: 'Plano del alma',
  edge1: 'Borde 1',
  edge2: 'Borde 2',
  edge3: 'Borde 3',
  edge4: 'Borde 4',
}

const text = (v: unknown, fallback: string, max = 300): string => (typeof v === 'string' ? v.trim().slice(0, max) : fallback)

/** PowerCopy settings of any stored format, completed with the defaults (never throws). */
export function normalizePowerCopies(raw: unknown): SheetMetalPowerCopies {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const w = r.webFlange && typeof r.webFlange === 'object' ? (r.webFlange as Record<string, unknown>) : {}
  const d = DEFAULT_WEB_FLANGE_POWERCOPY
  const out: WebFlangePowerCopy = { ...d }
  // Settings saved with the original input names of P1 (Plane.1, Line.2...) take the published names.
  const legacy = Object.entries(LEGACY_WEB_FLANGE_NAMES).every(([k, v]) => w[k] === v)
  if (!legacy) for (const k of ['name', 'webPlane', 'flangeEdge', 'oppositeEdge', 'sideEdge1', 'sideEdge2', 'flangePlane'] as const) out[k] = text(w[k], d[k], 120)
  else out.name = text(w.name, d.name, 120)
  for (const k of ['heightParam', 'angleParam', 'radiusParam'] as const) out[k] = legacy && k === 'heightParam' && !text(w[k], '') ? d[k] : text(w[k], d[k], 120)
  for (const k of ['invertWebPlane', 'invertFlangePlane'] as const) out[k] = typeof w[k] === 'boolean' ? (w[k] as boolean) : d[k]
  const b = r.web && typeof r.web === 'object' ? (r.web as Record<string, unknown>) : {}
  const dw = DEFAULT_WEB_POWERCOPY
  const web: WebOnlyPowerCopy = { ...dw }
  for (const k of ['name', ...WEB_INPUTS] as const) web[k] = text(b[k], dw[k], 120)
  web.path = text(b.path, '', 1000)
  web.invertWebPlane = typeof b.invertWebPlane === 'boolean' ? b.invertWebPlane : dw.invertWebPlane
  return { path: text(r.path, '', 1000), webFlange: out, web }
}

/** CATPart of the web only PowerCopy (its own, else the one of the web + flange PowerCopy). */
export const webPowerCopyPath = (pc: SheetMetalPowerCopies): string => pc.web.path.trim() || pc.path.trim()

// ---------------------------------------------------------------------------
// Route of a sheet-metal part in CATIA
// ---------------------------------------------------------------------------

export interface SheetMetalRoute {
  /** Built with Aerospace Sheet Metal features (PowerCopy instantiation); otherwise Part Design features. */
  native: boolean
  /** Spanish explanation for the log and the CATIA tab. */
  reason: string
}

const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p

/** How a sheet-metal part is built in CATIA, and why (null for parts that are not sheet metal). */
export function sheetMetalRoute(part: Part, opts: Pick<CatiaScriptOptions, 'target' | 'startModel' | 'inPlace' | 'powerCopies'>): SheetMetalRoute | null {
  if (!part.sheetMetal || part.base === 'reference') return null
  const found = webOf(part)
  if (!found) {
    return { native: false, reason: 'Chapa descrita como sólido de espesor constante (sin alma ni alas): se construye con operaciones de Part Design.' }
  }
  const solid = 'el alma y las alas se construyen como sólido de Part Design'
  if (opts.target !== 'v5') return { native: false, reason: `3DEXPERIENCE: las PowerCopies de chapa solo se instancian en CATIA V5; ${solid}.` }
  if (!opts.inPlace && !(opts.startModel && isAsdStartModel(opts.startModel))) {
    return { native: false, reason: `Sin modelo de inicio ASD (tabla de espesores de chapa): ${solid}.` }
  }
  const pc = opts.powerCopies
  const n = found.flanges.length
  if (n === 0) {
    if (!pc || !webPowerCopyPath(pc)) return { native: false, reason: `PowerCopies de chapa sin configurar (Ajustes › CATIA): ${solid}.` }
    const t = pc.web
    const missing = WEB_INPUTS.filter((k) => !t[k].trim()).map((k) => WEB_INPUT_LABELS[k])
    if (!t.name.trim()) missing.unshift('nombre de la PowerCopy')
    if (missing.length) return { native: false, reason: `PowerCopy «Alma» incompleta en Ajustes › CATIA (falta: ${missing.join(', ')}): el alma se construye como sólido de Part Design.` }
    return { native: true, reason: `Alma con la PowerCopy «${t.name}» de ${fileName(webPowerCopyPath(pc))} (Aerospace Sheet Metal).` }
  }
  if (!pc || !pc.path.trim()) return { native: false, reason: `PowerCopies de chapa sin configurar (Ajustes › CATIA): ${solid}.` }
  const t = pc.webFlange
  const missing = WEB_FLANGE_INPUTS.filter((k) => !t[k].trim()).map((k) => WEB_FLANGE_INPUT_LABELS[k])
  if (!t.name.trim()) missing.unshift('nombre de la PowerCopy')
  if (missing.length) return { native: false, reason: `PowerCopy «Alma + ala» incompleta en Ajustes › CATIA (falta: ${missing.join(', ')}): ${solid}.` }
  if (n !== 1) {
    return {
      native: false,
      reason: `La PowerCopy «Alma + ala» crea un alma con un ala y esta pieza tiene ${n} alas: ${solid} (hacen falta PowerCopies con más alas).`,
    }
  }
  return { native: true, reason: `Alma y ala con la PowerCopy «${t.name}» de ${fileName(pc.path)} (Aerospace Sheet Metal).` }
}

/** Route of every sheet-metal part of a model (the CATIA tab shows them before sending). */
export function sheetMetalRoutes(model: CadModel, opts: Pick<CatiaScriptOptions, 'target' | 'startModel' | 'inPlace' | 'powerCopies'>): Array<{ part: Part; route: SheetMetalRoute }> {
  const out: Array<{ part: Part; route: SheetMetalRoute }> = []
  for (const part of model.parts) {
    const route = sheetMetalRoute(part, opts)
    if (route) out.push({ part, route })
  }
  return out
}
