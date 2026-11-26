import { describe, expect, it } from 'vitest'
import { EXAMPLES } from '../src/shared/model/examples'
import { validateModel } from '../src/shared/model/validate'
import { allowedStartModels, isAsdStartModel, sheetMetalStartModelProblem } from '../src/shared/catia/sheet-metal'
import type { CatiaScriptOptions } from '../src/shared/catia/types'

const base = EXAMPLES.find((e) => e.model.kind === 'part')!.model
const sheet = { ...structuredClone(base), parts: base.parts.map((p) => ({ ...p, sheetMetal: { thickness: 1.6, bendRadius: 2 } })) }
const opts: CatiaScriptOptions = { target: 'v5', flavor: 'vbs', createParameters: true, createFormulas: true, applyColors: true }
const models = [
  { name: 'DERIVAIR_PART', path: 'C:/m/DERIVAIR_PART.CATPart', type: 'part' as const },
  { name: 'DERIVAIR_ASD_PART', path: 'C:/m/DERIVAIR_ASD_PART.CATPart', type: 'part' as const },
  { name: 'DERIVAIR_ASD_PRODUCT', path: 'C:/m/DERIVAIR_ASD_PRODUCT.CATProduct', type: 'product' as const },
]

describe('sheet metal (ASD)', () => {
  it('sheetMetal is a valid optional part field', () => {
    expect(validateModel(sheet).ok).toBe(true)
  })
  it('detects ASD start models by file name', () => {
    expect(isAsdStartModel('C:/x/A350_ASD_Start.CATPart')).toBe(true)
    expect(isAsdStartModel('C:/ASD/Start.CATPart')).toBe(false)
  })
  it('restricts start models to ASD CATParts for sheet-metal models only', () => {
    expect(allowedStartModels(base, models)).toHaveLength(3)
    expect(allowedStartModels(sheet, models).map((m) => m.name)).toEqual(['DERIVAIR_ASD_PART'])
  })
  it('blocks a sheet-metal push without an ASD start model', () => {
    expect(sheetMetalStartModelProblem(base, opts)).toBeNull()
    expect(sheetMetalStartModelProblem(sheet, opts)).toMatch(/ASD/)
    expect(sheetMetalStartModelProblem(sheet, { ...opts, startModel: models[0]!.path })).toMatch(/no es de Aerospace/)
    expect(sheetMetalStartModelProblem(sheet, { ...opts, startModel: models[1]!.path })).toBeNull()
    expect(sheetMetalStartModelProblem(sheet, { ...opts, target: '3dx' })).toBeNull()
  })
})
