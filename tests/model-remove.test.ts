import { describe, expect, it } from 'vitest'
import { removeInstance, removePart } from '../src/shared/model/remove'
import { semanticIssues } from '../src/shared/model/validate'
import { EXAMPLES } from '../src/shared/model/examples'

const asm = EXAMPLES.find((e) => e.model.kind === 'assembly')!.model
const part = EXAMPLES.find((e) => e.model.kind === 'part')!.model

describe('removing parts and instances (Árbol tab)', () => {
  it('a single part leaves no model', () => {
    expect(removePart(part, part.parts[0]!.id)).toBeNull()
  })

  it('an assembly part goes away with all its instances and the model stays valid', () => {
    const p = asm.parts[0]!
    const out = removePart(asm, p.id)!
    expect(out.parts.some((x) => x.id === p.id)).toBe(false)
    expect((out.instances ?? []).some((i) => i.part === p.id)).toBe(false)
    expect(semanticIssues(out).filter((i) => i.severity === 'error')).toEqual([])
    // The original is untouched.
    expect(asm.parts.some((x) => x.id === p.id)).toBe(true)
  })

  it('removing the last instance of a part removes the part; the last instance of all leaves no model', () => {
    let m = asm
    const counts = new Map<string, number>()
    for (const i of asm.instances ?? []) counts.set(i.part, (counts.get(i.part) ?? 0) + 1)
    const single = [...counts].find(([, n]) => n === 1)
    if (single) {
      const inst = asm.instances!.find((i) => i.part === single[0])!
      const out = removeInstance(asm, inst.id)!
      expect(out.parts.some((p) => p.id === single[0])).toBe(false)
    }
    for (const inst of asm.instances ?? []) m = removeInstance(m, inst.id) ?? (null as never)
    expect(m).toBeNull()
  })

  it('unknown ids change nothing', () => {
    expect(removePart(asm, 'nope')).toBe(asm)
    expect(removeInstance(asm, 'nope')).toBe(asm)
  })
})
