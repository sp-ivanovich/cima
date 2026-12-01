/**
 * Sheet-metal parts (Aerospace Sheet Metal, ASD).
 *
 * The department's ASD start models carry the parameter table that Aerospace Sheet Metal operations need,
 * so a sheet-metal part must be created from a start model whose file name contains "ASD" (V5).
 * CIMA builds the part as a constant-thickness solid inside that start model; the ASD features
 * themselves (web, flanges, joggles) have no public automation API.
 */
import type { CadModel } from '../model/schema'
import type { CatiaScriptOptions, CatiaStartModel } from './types'

export const isSheetMetalModel = (model: CadModel): boolean => model.parts.some((p) => !!p.sheetMetal)

/** True for an Aerospace Sheet Metal start model (file name contains "ASD"). */
export function isAsdStartModel(pathOrName: string): boolean {
  const base = pathOrName.split(/[\/]/).pop() ?? pathOrName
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
    return `Pieza de chapa: el modelo de inicio «${opts.startModel.split(/[\/]/).pop()}» no es de Aerospace Sheet Metal. Elige un CATPart cuyo nombre contenga «ASD».`
  }
  return null
}
