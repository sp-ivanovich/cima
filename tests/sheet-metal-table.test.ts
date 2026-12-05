import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseSheetMetalTable, sheetMetalContext, standardForThickness } from '../src/shared/sheet-metal-table'
import { listSheetMetalTables } from '../src/main/sheet-metal-tables'

const SAMPLE = [
  'SheetMetalStandard\tThickness (mm)\tMinimumBendRadius (mm)\tDefaultBendRadius (mm)\tBeadStd\tExtrudedHoleStd',
  'ABS5044D004\t0,4\t0,6\t1\t\TABLESGEN\CAN16019_E00_4.txt\t\TABLESGEN\CAN16070BT_E00_4.txt',
  'ANULADO_ABS5044D006\t0,6\t0,8\t1,2\t\t',
  'ABS5044D016\t1,6\t2,4\t3\t\t',
  '',
].join('\r\n')

describe('Aerospace Sheet Metal tables', () => {
  it('parses the columns with decimal comma and marks ANULADO rows invalid', () => {
    const rows = parseSheetMetalTable(SAMPLE)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({ standard: 'ABS5044D004', thickness: 0.4, minBendRadius: 0.6, defaultBendRadius: 1, valid: true })
    expect(rows[0]!.beadStd).toBe('\TABLESGEN\CAN16019_E00_4.txt')
    expect(rows[1]).toMatchObject({ standard: 'ANULADO_ABS5044D006', valid: false })
    expect(rows[2]).toMatchObject({ thickness: 1.6, minBendRadius: 2.4, defaultBendRadius: 3 })
  })

  it('picks the closest valid standard and describes the choice for the AI', () => {
    const rows = parseSheetMetalTable(SAMPLE)
    expect(standardForThickness(rows, 0.6)!.standard).toBe('ABS5044D004')
    expect(standardForThickness(rows, 1.5)!.standard).toBe('ABS5044D016')
    const ctx = sheetMetalContext({ table: 'T', standard: 'ABS5044D016', thickness: 1.6, minBendRadius: 2.4, defaultBendRadius: 3 }, rows)
    expect(ctx).toContain('espesor="1.6"')
    expect(ctx).toContain('ABS5044D004: t=0.4 Rmin=0.6 Rdef=1')
    expect(ctx).not.toContain('ANULADO')
  })

  it('reads the AEROSPACE-SHEETMETAL-TABLE files of the program folder', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cima-sm-'))
    const dir = path.join(root, 'PROG', 'tables')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'AEROSPACE-SHEETMETAL-TABLE_AL.txt'), Buffer.from(SAMPLE, 'latin1'))
    fs.writeFileSync(path.join(dir, 'OTHER-TABLE.txt'), 'x')
    const cat = await listSheetMetalTables('PROG', path.join(root, '{programa}', 'tables'))
    expect(cat.error).toBeUndefined()
    expect(cat.tables.map((t) => t.name)).toEqual(['AEROSPACE-SHEETMETAL-TABLE_AL'])
    expect(cat.tables[0]!.rows).toHaveLength(3)
    expect((await listSheetMetalTables(null)).error).toMatch(/programa/)
    expect((await listSheetMetalTables('NOPE', path.join(root, '{programa}', 'tables'))).error).toMatch(/No se puede leer/)
  })
})
