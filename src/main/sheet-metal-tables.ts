/** Reads the Aerospace Sheet Metal tables of a CATIA program from the settings share. */
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  SHEET_METAL_TABLES_DIR,
  SHEET_METAL_TABLE_PREFIX,
  parseSheetMetalTable,
  type SheetMetalTableCatalog,
} from '@shared/sheet-metal-table'

export async function listSheetMetalTables(program: string | null | undefined, dirTemplate = SHEET_METAL_TABLES_DIR): Promise<SheetMetalTableCatalog> {
  if (!program) return { dir: dirTemplate, tables: [], error: 'Sin programa de CATIA: conecta CATIA para saber de qué programa leer las tablas de chapa.' }
  const dir = dirTemplate.replace(/\{programa\}/gi, program)
  let names: string[]
  try {
    names = await fs.readdir(dir)
  } catch (e) {
    return { dir, tables: [], error: `No se puede leer ${dir} (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}).` }
  }
  const files = names.filter((n) => n.toUpperCase().startsWith(SHEET_METAL_TABLE_PREFIX)).sort()
  const tables: SheetMetalTableCatalog['tables'] = []
  for (const name of files) {
    const p = path.join(dir, name)
    try {
      const buf = await fs.readFile(p)
      // Tables are usually ANSI (Windows-1252) or UTF-16 text files.
      const text = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le') : buf.toString('latin1')
      const rows = parseSheetMetalTable(text)
      if (rows.length) tables.push({ name: name.replace(/\.[^.]+$/, ''), path: p, rows })
    } catch {
      /* unreadable file: skipped */
    }
  }
  return tables.length ? { dir, tables } : { dir, tables, error: `No hay tablas ${SHEET_METAL_TABLE_PREFIX}* con filas válidas en ${dir}.` }
}
