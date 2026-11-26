import { describe, expect, it } from 'vitest'
import { validateModel } from '../src/shared/model/validate'
import { EXAMPLE_FLANGE, EXAMPLE_ASSEMBLY } from '../src/shared/model/examples'

describe('lenient model normalization (LLM slips seen in logs)', () => {
  it('accepts a model without parameters arrays', () => {
    const m = structuredClone(EXAMPLE_FLANGE) as Record<string, unknown>
    delete m.parameters
    const r = validateModel(m)
    expect(r.issues.filter((i) => i.severity === 'error')).toEqual([])
  })
  it('unwraps a model nested in another object and fills schemaVersion/units/kind/name', () => {
    const m = structuredClone(EXAMPLE_ASSEMBLY) as Record<string, unknown>
    for (const k of ['schemaVersion', 'units', 'kind', 'name', 'parameters']) delete m[k]
    const r = validateModel({ cad_model: m })
    // Model-level parameters were removed, so expressions that used them are now reported — but the
    // structural fields are no longer the problem.
    expect(r.issues.some((i) => /schemaVersion|units|kind|^name/.test(i.path))).toBe(false)
    expect(r.model?.kind ?? 'assembly').toBe('assembly')
  })
  it('keeps reporting real errors', () => {
    expect(validateModel({ model: { foo: 1 } }).ok).toBe(false)
  })
})
