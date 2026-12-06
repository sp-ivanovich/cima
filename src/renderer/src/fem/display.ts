/**
 * What the 3D view shows for a result field (pure): normalised value per surface vertex, colour scale,
 * range and units for the legend, deformation scale and the marker of the extreme value.
 */
import type { FemResult, Vec3 } from '@shared/fem/types'
import { SAFETY_MAX, type ColorScale } from './colormap'
import { num, sig } from './format'

export type FemField = 'vonMises' | 'displacement' | 'safety'

export const FIELD_LABELS: Record<FemField, { label: string; title: string; unit: string }> = {
  vonMises: { label: 'Von Mises', title: 'Tensión de von Mises', unit: 'MPa' },
  displacement: { label: 'Desplazamiento', title: 'Desplazamiento', unit: 'mm' },
  safety: { label: 'Coef. seguridad', title: 'Coeficiente de seguridad', unit: '' },
}

export interface FieldDisplay {
  values: Float32Array
  scale: ColorScale
  min: number
  max: number
  disp: Float32Array | null
  edgeDisp: Float32Array | null
  /** Automatic exaggeration (largest displacement ≈ 6 % of the part size) and the one applied. */
  autoFactor: number
  factor: number
  marker: { at: Vec3; text: string } | null
}

/** Size of the analysed part (diagonal of the voxel grid). */
export function partSize(r: FemResult): number {
  const { n, h } = r.grid
  return Math.hypot(n[0] * h[0], n[1] * h[1], n[2] * h[2])
}

export function autoFactor(r: FemResult): number {
  const d = r.maxDisplacement.value
  return d > 0 ? (0.06 * partSize(r)) / d : 0
}

/** Safety-factor verdict: < 1 fails, 1–1,5 tight, ≥ 1,5 fine. */
export function verdict(sf: number): 'fail' | 'tight' | 'ok' {
  return sf < 1 ? 'fail' : sf < 1.5 ? 'tight' : 'ok'
}

export function fieldDisplay(
  r: FemResult,
  yieldStrength: number,
  field: FemField,
  nVertices: number,
  deformed: boolean,
  scaleMul: number,
): FieldDisplay | null {
  const s = r.samples
  if (!s || s.vonMises.length < nVertices) return null
  const values = new Float32Array(nVertices)
  const vm = s.vonMises
  const d = s.disp
  let min = 0
  let max = 1
  let scale: ColorScale = 'rainbow'
  if (field === 'vonMises') {
    // Scale from zero, like the displacement: colours read as fractions of the peak.
    min = 0
    max = Math.max(r.maxVonMises.value, 1e-9)
    for (let i = 0; i < nVertices; i++) values[i] = (vm[i]! - min) / (max - min)
  } else if (field === 'displacement') {
    min = 0
    max = Math.max(r.maxDisplacement.value, 1e-12)
    for (let i = 0; i < nVertices; i++) values[i] = Math.hypot(d[3 * i]!, d[3 * i + 1]!, d[3 * i + 2]!) / max
  } else {
    scale = 'safety'
    min = 0
    max = SAFETY_MAX
    for (let i = 0; i < nVertices; i++) {
      const v = vm[i]!
      values[i] = (v > 0 ? Math.min(SAFETY_MAX, yieldStrength / v) : SAFETY_MAX) / SAFETY_MAX
    }
  }
  const auto = autoFactor(r)
  const factor = deformed ? auto * scaleMul : 0
  const disp = d.subarray(0, 3 * nVertices)
  const edgeDisp = d.length > 3 * nVertices ? d.subarray(3 * nVertices) : null
  const place = (e: { at: Vec3; disp: Vec3 }): Vec3 => [e.at[0] + factor * e.disp[0], e.at[1] + factor * e.disp[1], e.at[2] + factor * e.disp[2]]
  let marker: FieldDisplay['marker'] = null
  if (field === 'vonMises' && r.maxVonMises.value > 0) marker = { at: place(r.maxVonMises), text: `Máx. ${sig(r.maxVonMises.value, 3)} MPa` }
  else if (field === 'displacement' && r.maxDisplacement.value > 0) marker = { at: place(r.maxDisplacement), text: `Máx. ${sig(r.maxDisplacement.value, 3)} mm` }
  else if (field === 'safety' && r.maxVonMises.value > 0) marker = { at: place(r.maxVonMises), text: `Mín. ${num(r.minSafetyFactor, 2)}` }
  return { values, scale, min, max, disp, edgeDisp, autoFactor: auto, factor, marker }
}
