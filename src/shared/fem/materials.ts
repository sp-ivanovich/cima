/**
 * Small library of isotropic materials for the FEM study (typical room-temperature values: E, ν, yield
 * strength Rp0.2 and density). Values are for preliminary sizing; the user can edit them in the panel.
 */
import type { FemMaterial } from './types'

export const MATERIALS: ReadonlyArray<FemMaterial & { id: string; group: string }> = [
  { id: 'al-2024-t3', group: 'Aluminio', name: 'Aluminio 2024-T3', E: 73100, nu: 0.33, yield: 345, density: 2780 },
  { id: 'al-6061-t6', group: 'Aluminio', name: 'Aluminio 6061-T6', E: 68900, nu: 0.33, yield: 276, density: 2700 },
  { id: 'al-7075-t6', group: 'Aluminio', name: 'Aluminio 7075-T6', E: 71700, nu: 0.33, yield: 503, density: 2810 },
  { id: 'al-5083-h111', group: 'Aluminio', name: 'Aluminio 5083-H111', E: 71000, nu: 0.33, yield: 125, density: 2660 },
  { id: 'ti-6al-4v', group: 'Titanio', name: 'Titanio Ti-6Al-4V', E: 113800, nu: 0.342, yield: 880, density: 4430 },
  { id: 'ss-304', group: 'Acero inoxidable', name: 'Acero inoxidable AISI 304', E: 193000, nu: 0.29, yield: 215, density: 8000 },
  { id: 'ss-316l', group: 'Acero inoxidable', name: 'Acero inoxidable AISI 316L', E: 193000, nu: 0.3, yield: 170, density: 8000 },
  { id: 'ss-17-4ph', group: 'Acero inoxidable', name: 'Acero inoxidable 17-4PH H1025', E: 196500, nu: 0.27, yield: 1000, density: 7800 },
  { id: 'st-s275', group: 'Acero', name: 'Acero S275', E: 210000, nu: 0.3, yield: 275, density: 7850 },
  { id: 'st-s355', group: 'Acero', name: 'Acero S355', E: 210000, nu: 0.3, yield: 355, density: 7850 },
  { id: 'st-42crmo4', group: 'Acero', name: 'Acero 42CrMo4 templado y revenido', E: 210000, nu: 0.3, yield: 650, density: 7850 },
]

export const DEFAULT_MATERIAL_ID = 'al-6061-t6'

export function materialById(id: string | undefined): FemMaterial | null {
  const m = MATERIALS.find((x) => x.id === id)
  return m ? { id: m.id, name: m.name, E: m.E, nu: m.nu, yield: m.yield, density: m.density } : null
}

/** Specific grades first, then families. */
const RULES: Array<[RegExp, string]> = [
  [/2024/, 'al-2024-t3'],
  [/6061/, 'al-6061-t6'],
  [/7075/, 'al-7075-t6'],
  [/5083/, 'al-5083-h111'],
  [/ti-?6al-?4v|ta6v|grado5|grade5/, 'ti-6al-4v'],
  [/174ph|17\-4/, 'ss-17-4ph'],
  [/316/, 'ss-316l'],
  [/304/, 'ss-304'],
  [/s355/, 'st-s355'],
  [/s275|s235|a36/, 'st-s275'],
  [/42crmo4|4140|scm440/, 'st-42crmo4'],
  [/titan/, 'ti-6al-4v'],
  [/inox|stainless/, 'ss-304'],
  [/alumin|^al\b|alu\b/, 'al-6061-t6'],
  [/acero|steel/, 'st-s275'],
]

/**
 * Library material for a part's informative "material" text ("Aluminio 6061-T6", "AISI 304", "acero"...).
 * `matched` is false when the text names nothing known (then the default aluminium is returned).
 */
export function matchMaterial(text: string | undefined): { material: FemMaterial; matched: boolean } {
  const t = (text ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  const compact = t.replace(/[\s_.]/g, '')
  for (const [re, id] of RULES) {
    if (re.test(compact) || re.test(t)) return { material: materialById(id)!, matched: true }
  }
  return { material: materialById(DEFAULT_MATERIAL_ID)!, matched: false }
}
