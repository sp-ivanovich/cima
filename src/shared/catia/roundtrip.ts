/**
 * CATIA <-> CIMA round trip.
 *
 * When CIMA builds a document in CATIA it stores its own model (JSON, with the slider values applied)
 * inside the document, in a parameter set "CIMA" made of string parameters CIMA_MODEL_001..n (the
 * JSON is split in chunks), plus CIMA_FORMAT and CIMA_PART_ID. Importing the active document reads
 * those chunks back, so a CIMA-made part can be edited with the assistant and sent back.
 */
import type { CadModel, Parameter } from '../model/schema'

export const CIMA_FORMAT = 'cima-model-v1'
export const CIMA_SET_NAME = 'CIMA'
export const CIMA_CHUNK_PREFIX = 'CIMA_MODEL_'
/** Characters per string parameter (conservative: CATIA string parameters are not meant to be huge). */
export const CIMA_CHUNK_SIZE = 900

export function chunkModel(model: CadModel): string[] {
  // ASCII only (non-ASCII as \uXXXX escapes): the macro flavor is written in a single-byte code page.
  const json = JSON.stringify(model).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
  const out: string[] = []
  for (let i = 0; i < json.length; i += CIMA_CHUNK_SIZE) out.push(json.slice(i, i + CIMA_CHUNK_SIZE))
  return out
}

export function chunkName(i: number): string {
  return `${CIMA_CHUNK_PREFIX}${String(i + 1).padStart(3, '0')}`
}

/** Joins chunks read back from CATIA (keyed by parameter name, any path prefix) into the model JSON. */
export function joinChunks(params: ReadonlyArray<{ name: string; value: string }>): string | null {
  const parts = params
    .map((p) => {
      const m = new RegExp(`${CIMA_CHUNK_PREFIX}(\\d{3})$`).exec(p.name)
      return m ? { i: Number(m[1]), v: stripQuotes(p.value) } : null
    })
    .filter((x): x is { i: number; v: string } => !!x)
    .sort((a, b) => a.i - b.i)
  if (parts.length === 0) return null
  return parts.map((p) => p.v).join('')
}

/** CATIA ValueAsString may wrap strings in quotes. */
function stripQuotes(s: string): string {
  return s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s
}

/** Parses a CATIA ValueAsString such as "25mm", "12,5 mm", "30deg", "4" into model units (mm / deg). */
export function parseCatiaNumber(text: string, unit: Parameter['unit']): number | undefined {
  const m = /^\s*(-?\d+(?:[.,]\d+)?(?:e-?\d+)?)\s*([a-zA-Z°]*)\s*$/.exec(text)
  if (!m) return undefined
  let v = Number(m[1]!.replace(',', '.'))
  const u = (m[2] ?? '').toLowerCase()
  if (unit === 'mm') {
    if (u === 'm') v *= 1000
    else if (u === 'cm') v *= 10
    else if (u === 'in') v *= 25.4
  } else if (unit === 'deg') {
    if (u === 'rad') v = (v * 180) / Math.PI
  }
  return Number.isFinite(v) ? v : undefined
}

/**
 * Applies the current CATIA values of the user parameters (edited by hand in CATIA after the push) to
 * the model defaults. Only non-derived parameters whose name matches are touched.
 */
export function applyCatiaValues(
  model: CadModel,
  catiaParams: ReadonlyArray<{ name: string; value: string; numeric?: number }>,
): { model: CadModel; changed: string[] } {
  const byName = new Map<string, { value: string; numeric?: number }>()
  for (const p of catiaParams) {
    const short = p.name.split('\\').pop() ?? p.name
    byName.set(short, p)
  }
  const copy = structuredClone(model)
  const changed: string[] = []
  const visit = (params: Parameter[]) => {
    for (const p of params) {
      if (p.expression) continue
      const c = byName.get(p.name)
      if (!c) continue
      const v = c.numeric ?? parseCatiaNumber(c.value, p.unit)
      if (v === undefined || Math.abs(v - p.value) < 1e-9) continue
      p.value = v
      changed.push(p.name)
    }
  }
  visit(copy.parameters)
  for (const part of copy.parts) visit(part.parameters)
  return { model: copy, changed }
}

/**
 * Structure key of a model: everything except parameter values. Two models with the same key differ
 * only in parameter values, so CATIA can be updated by changing user parameters (formulas rebuild the
 * features) instead of rebuilding the part.
 */
export function structureKey(model: CadModel): string {
  const strip = (params: Parameter[]) => params.map((p) => ({ ...p, value: 0, min: undefined, max: undefined, step: undefined }))
  const copy = { ...model, parameters: strip(model.parameters), parts: model.parts.map((p) => ({ ...p, parameters: strip(p.parameters), color: undefined })) }
  return JSON.stringify(copy, (k, v) => (k === 'color' || k === 'description' ? undefined : v))
}
