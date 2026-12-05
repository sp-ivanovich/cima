/**
 * Removing parts and instances from a model (Árbol tab). Pure functions: they return a new model, or null when
 * nothing would be left.
 */
import type { CadModel } from './schema'

/** Removes a part definition and every instance of it. */
export function removePart(model: CadModel, partId: string): CadModel | null {
  if (!model.parts.some((p) => p.id === partId)) return model
  const parts = model.parts.filter((p) => p.id !== partId)
  if (parts.length === 0) return null
  const copy = structuredClone(model)
  copy.parts = structuredClone(parts)
  if (copy.kind === 'assembly') {
    copy.instances = (copy.instances ?? []).filter((i) => i.part !== partId)
    if (copy.instances.length === 0) return null
  }
  return copy
}

/** Removes one instance of an assembly; a part left without instances is removed too. */
export function removeInstance(model: CadModel, instanceId: string): CadModel | null {
  if (model.kind !== 'assembly') return model
  const inst = (model.instances ?? []).find((i) => i.id === instanceId)
  if (!inst) return model
  const copy = structuredClone(model)
  copy.instances = (copy.instances ?? []).filter((i) => i.id !== instanceId)
  if (copy.instances.length === 0) return null
  if (!copy.instances.some((i) => i.part === inst.part)) copy.parts = copy.parts.filter((p) => p.id !== inst.part)
  return copy
}
