/**
 * Product workflow: a part goes through three decoupled stages,
 *   1. Diseño (design: AI + parametric model),
 *   2. DFM (design for manufacturing: is it manufacturable? validated per model version),
 *   3. FEM (structural analysis of the validated design).
 * Each stage works on the current model; a validation belongs to the exact model (geometry and parameter
 * values) it was given for, so any later change of the model makes it stale.
 */
import type { CadModel } from './model/schema'

export type Stage = 'design' | 'dfm' | 'fem'

export const STAGES: ReadonlyArray<{ id: Stage; label: string; hint: string }> = [
  { id: 'design', label: 'Diseño', hint: 'Modelo paramétrico con el asistente' },
  { id: 'dfm', label: 'DFM', hint: 'Fabricabilidad: validar el diseño para fabricación' },
  { id: 'fem', label: 'FEM', hint: 'Cálculo estructural del diseño validado' },
]

/** A stage validated for one model state. */
export interface StageValidation {
  /** modelKey() of the effective model when it was validated. */
  modelKey: string
  /** Version label shown to the user (v3...). */
  version?: string
  at: string
  by: 'user' | 'checks'
  note?: string
}

/** Saved with the project. */
export interface WorkflowData {
  dfm?: StageValidation | null
}

/** Stable key of a model state (display colours and descriptions do not count). */
export function modelKey(model: CadModel): string {
  const json = JSON.stringify(model, (k, v) => (k === 'color' || k === 'description' ? undefined : v))
  // FNV-1a 64-bit (two 32-bit halves) as hex: short and collision-safe enough for this purpose.
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < json.length; i++) {
    const c = json.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}-${json.length}`
}
