/**
 * Aerospace Sheet Metal tables of a CATIA program (files "AEROSPACE-SHEETMETAL-TABLE*" in
 * <settings>\{programa}\tables): one row per sheet standard with its thickness and bend radii. Pure parsing
 * and selection; the files are read in the main process (src/main/sheet-metal-tables.ts).
 */

/** Default folder of the tables; {programa} is the CATIA program code (e.g. the one in the window title). */
export const SHEET_METAL_TABLES_DIR = 'F:\\Sw\\catia\\Entrada_unica\\general\\Catia\\general\\Mcatsettings\\{programa}\\tables'
export const SHEET_METAL_TABLE_PREFIX = 'AEROSPACE-SHEETMETAL-TABLE'

export interface SheetMetalStandard {
  /** e.g. "ABS5044D004". */
  standard: string
  thickness: number
  minBendRadius: number
  defaultBendRadius: number
  beadStd?: string
  extrudedHoleStd?: string
  /** False for rows marked ANULADO (cancelled standards). */
  valid: boolean
}

export interface SheetMetalTable {
  name: string
  path: string
  rows: SheetMetalStandard[]
}

export interface SheetMetalTableCatalog {
  dir: string
  tables: SheetMetalTable[]
  error?: string
}

/** The sheet-metal settings chosen in the assistant (sent to the AI and checked by the audit). */
export interface SheetMetalChoice {
  table: string
  standard: string
  thickness: number
  minBendRadius: number
  defaultBendRadius: number
}

const num = (s: string | undefined): number => Number(String(s ?? '').trim().replace(',', '.'))

/** Parses the tab-separated table (header line with SheetMetalStandard, Thickness (mm), ...). */
export function parseSheetMetalTable(text: string): SheetMetalStandard[] {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim())
  if (!lines.length) return []
  const split = (l: string) => l.split('\t').map((c) => c.trim())
  // Columns by header name when present; otherwise the documented order.
  const header = split(lines[0]!).map((h) => h.toLowerCase())
  const hasHeader = header.some((h) => h.startsWith('sheetmetalstandard'))
  const col = (key: string, fallback: number) => {
    const i = header.findIndex((h) => h.startsWith(key))
    return hasHeader && i >= 0 ? i : fallback
  }
  const c = {
    std: col('sheetmetalstandard', 0),
    t: col('thickness', 1),
    rmin: col('minimumbendradius', 2),
    rdef: col('defaultbendradius', 3),
    bead: col('beadstd', 4),
    hole: col('extrudedholestd', 5),
  }
  const out: SheetMetalStandard[] = []
  for (const l of hasHeader ? lines.slice(1) : lines) {
    const cells = split(l)
    const standard = cells[c.std] ?? ''
    const thickness = num(cells[c.t])
    const minBendRadius = num(cells[c.rmin])
    const defaultBendRadius = num(cells[c.rdef])
    if (!standard || !(thickness > 0) || !Number.isFinite(minBendRadius) || !Number.isFinite(defaultBendRadius)) continue
    out.push({
      standard,
      thickness,
      minBendRadius,
      defaultBendRadius,
      ...(cells[c.bead] ? { beadStd: cells[c.bead] } : {}),
      ...(cells[c.hole] ? { extrudedHoleStd: cells[c.hole] } : {}),
      valid: !/^anulad/i.test(standard),
    })
  }
  return out
}

/** Valid standard of a table closest to a thickness (exact match first). */
export function standardForThickness(rows: SheetMetalStandard[], thickness: number): SheetMetalStandard | null {
  const valid = rows.filter((r) => r.valid)
  if (!valid.length) return null
  return valid.reduce((best, r) => (Math.abs(r.thickness - thickness) < Math.abs(best.thickness - thickness) ? r : best))
}

/** Context block for the AI: the sheet-metal settings the user confirmed. */
export function sheetMetalContext(c: SheetMetalChoice, rows: SheetMetalStandard[]): string {
  const valid = rows.filter((r) => r.valid)
  const list = valid
    .slice(0, 40)
    .map((r) => `${r.standard}: t=${r.thickness} Rmin=${r.minBendRadius} Rdef=${r.defaultBendRadius}`)
    .join('; ')
  return [
    `<chapa tabla="${c.table.replace(/"/g, "'")}" estandar="${c.standard}" espesor="${c.thickness}" radio_minimo="${c.minBendRadius}" radio_por_defecto="${c.defaultBendRadius}">`,
    'The user confirmed this Aerospace Sheet Metal table: every new part is a sheet-metal part ("sheetMetal" block) with',
    `thickness ${c.thickness} mm, inner bend radius ${c.defaultBendRadius} mm (never below ${c.minBendRadius} mm) and standard "${c.standard}"`,
    '(sheetMetal.standard) unless the user asks for another standard of the table; another thickness must be one of these',
    'valid standards (then use its name as sheetMetal.standard and its default radius):',
    list,
    'Describe the parts with a web and flanges (see "Sheet metal" in the guidance); a constant-thickness solid only for',
    'shapes they cannot express, saying so.',
    '</chapa>',
  ].join('\n')
}
