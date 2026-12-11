/**
 * Sheet-metal mode of the assistant: the Aerospace Sheet Metal table and standard the user confirmed. They are
 * sent to the AI as a <chapa> block, and the audit checks the generated sheet-metal parts against them.
 * The choice is a per-user convenience (localStorage); the tables come from the CATIA program's settings.
 */
import { create } from 'zustand'
import type { CadModel } from '@shared/model/schema'
import { partContext, resolveModelParameters } from '@shared/model/evaluate'
import { isWebPart } from '@shared/model/sheet-metal'
import { sheetMetalContext, type SheetMetalChoice, type SheetMetalTableCatalog } from '@shared/sheet-metal-table'
import type { AuditFinding } from '../kernel/protocol'
import { cima } from '../lib/bridge'

const STORE_KEY = 'cima.sheetMetal'

interface Saved {
  enabled: boolean
  table: string | null
  standard: string | null
}

function readSaved(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Partial<Saved>
    return { enabled: !!v.enabled, table: v.table ?? null, standard: v.standard ?? null }
  } catch {
    return { enabled: false, table: null, standard: null }
  }
}

function save(s: Saved): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(s))
  } catch {
    /* private storage unavailable */
  }
}

interface SheetMetalState extends Saved {
  catalog: SheetMetalTableCatalog | null
  loading: boolean
  load(program: string | null | undefined): Promise<void>
  setEnabled(v: boolean): void
  choose(table: string, standard: string): void
}

export const useSheetMetal = create<SheetMetalState>((set, get) => ({
  ...readSaved(),
  catalog: null,
  loading: false,

  async load(program) {
    if (get().loading) return
    set({ loading: true })
    try {
      const catalog = await cima.catia.listSheetMetalTables(program ?? null)
      set({ catalog })
      // Keep the saved choice when it still exists; otherwise the first valid standard of the first table.
      const { table, standard } = get()
      const t = catalog.tables.find((x) => x.name === table) ?? catalog.tables[0]
      const row = t?.rows.find((r) => r.standard === standard && r.valid) ?? t?.rows.find((r) => r.valid)
      if (t && row && (t.name !== table || row.standard !== standard)) get().choose(t.name, row.standard)
    } catch (e) {
      set({ catalog: { dir: '', tables: [], error: (e as Error).message } })
    } finally {
      set({ loading: false })
    }
  },

  setEnabled(v) {
    set({ enabled: v })
    const { table, standard } = get()
    save({ enabled: v, table, standard })
  },

  choose(table, standard) {
    set({ table, standard })
    save({ enabled: get().enabled, table, standard })
  },
}))

/** The confirmed choice (with its numbers), or null when sheet-metal mode is off or nothing is chosen. */
export function sheetMetalChoice(): (SheetMetalChoice & { context: string }) | null {
  const s = useSheetMetal.getState()
  if (!s.enabled || !s.catalog) return null
  const t = s.catalog.tables.find((x) => x.name === s.table)
  const row = t?.rows.find((r) => r.standard === s.standard)
  if (!t || !row || !row.valid) return null
  const choice: SheetMetalChoice = {
    table: t.name,
    standard: row.standard,
    thickness: row.thickness,
    minBendRadius: row.minBendRadius,
    defaultBendRadius: row.defaultBendRadius,
  }
  return { ...choice, context: sheetMetalContext(choice, t.rows) }
}

/** Sheet-metal parts that do not follow the confirmed table (thickness of a valid standard, radius >= minimum). */
export function sheetMetalFindings(model: CadModel): AuditFinding[] {
  const s = useSheetMetal.getState()
  const choice = sheetMetalChoice()
  if (!choice) return []
  const rows = s.catalog?.tables.find((t) => t.name === choice.table)?.rows.filter((r) => r.valid) ?? []
  const out: AuditFinding[] = []
  const res = resolveModelParameters(model)
  for (const part of model.parts) {
    if (part.base === 'reference') continue
    if (!part.sheetMetal) {
      out.push({
        severity: 'error',
        code: 'sheetmetal',
        part: part.id,
        fix: true,
        message: `«${part.name}» no es una pieza de chapa (modo chapa activo).`,
        llm: `Sheet-metal mode is on: part "${part.id}" must be a sheet-metal part (add the "sheetMetal" block: thickness ${choice.thickness} mm, inner bend radius ${choice.defaultBendRadius} mm, standard "${choice.standard}"; describe it with a web and flanges).`,
      })
      continue
    }
    let t = NaN
    let r = NaN
    try {
      const ctx = partContext(model, part.id, res)
      t = ctx.n(part.sheetMetal.thickness, 'sheetMetal.thickness')
      r = part.sheetMetal.bendRadius === undefined ? NaN : ctx.n(part.sheetMetal.bendRadius, 'sheetMetal.bendRadius')
    } catch {
      continue
    }
    const named = part.sheetMetal.standard
    if (named) {
      const row = rows.find((x) => x.standard === named)
      if (!row) {
        out.push({
          severity: 'error',
          code: 'sheetmetal',
          part: part.id,
          fix: true,
          message: `Estándar «${named}» de «${part.name}»: no es un estándar válido de la tabla ${choice.table}.`,
          llm: `Part "${part.id}" uses sheetMetal.standard "${named}", which is not a valid standard of the confirmed table. Use "${choice.standard}" (${choice.thickness} mm) or another valid standard of the table.`,
        })
        continue
      }
      if (Math.abs(row.thickness - t) > 1e-6) {
        out.push({
          severity: 'error',
          code: 'sheetmetal',
          part: part.id,
          fix: true,
          message: `El estándar «${named}» es de ${String(row.thickness).replace('.', ',')} mm y «${part.name}» tiene ${String(t).replace('.', ',')} mm.`,
          llm: `Standard "${named}" has thickness ${row.thickness} mm but part "${part.id}" has sheet thickness ${t} mm: make them agree (thickness ${row.thickness} mm, or the standard of ${t} mm).`,
        })
        continue
      }
    }
    if (!isWebPart(part)) {
      out.push({
        severity: 'info',
        code: 'sheetmetal',
        part: part.id,
        fix: false,
        message: `«${part.name}» está descrita como sólido de espesor constante: en CATIA se construye con Part Design, no con alma y alas de Aerospace Sheet Metal.`,
        llm: `Part "${part.id}" is described as a constant-thickness solid, so CATIA gets a Part Design solid instead of Aerospace Sheet Metal features. If its shape fits a web (4-edge outline) with flanges, prefer that description; otherwise tell the user in one sentence why it cannot.`,
      })
    }
    const std = rows.find((x) => Math.abs(x.thickness - t) < 1e-6)
    if (!std) {
      out.push({
        severity: 'error',
        code: 'sheetmetal',
        part: part.id,
        fix: true,
        message: `Espesor ${String(t).replace('.', ',')} mm de «${part.name}»: no es un estándar válido de la tabla ${choice.table}.`,
        llm: `Part "${part.id}" has sheet thickness ${t} mm, which is not a valid standard of the confirmed table. Use ${choice.thickness} mm (${choice.standard}) unless the user asked for another standard of the table.`,
      })
    } else if (Number.isFinite(r) && r < std.minBendRadius - 1e-6) {
      out.push({
        severity: 'error',
        code: 'sheetmetal',
        part: part.id,
        fix: true,
        message: `Radio de doblado ${String(r).replace('.', ',')} mm de «${part.name}» por debajo del mínimo ${String(std.minBendRadius).replace('.', ',')} mm (${std.standard}).`,
        llm: `Part "${part.id}" uses inner bend radius ${r} mm, below the minimum ${std.minBendRadius} mm of standard ${std.standard}. Use ${std.defaultBendRadius} mm.`,
      })
    }
  }
  return out
}
