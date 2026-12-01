import { describe, expect, it } from 'vitest'
import { fmtReasoning, fmtReasoningLive, reasoningMs, withReasoningTime } from '../src/renderer/src/lib/reasoning'
import type { AssistantMessage } from '../src/shared/ai/types'

describe('reasoning time', () => {
  it('counts until the first visible output, or until now while still reasoning', () => {
    expect(reasoningMs({ startedAt: 1000, firstOutputAt: 13_500 }, 99_000)).toBe(12_500)
    expect(reasoningMs({ startedAt: 1000 }, 4_200)).toBe(3_200)
    expect(reasoningMs({ startedAt: 5000 }, 4_000)).toBe(0)
  })

  it('stores the time on the finished message without touching the rest', () => {
    const msg: AssistantMessage = { role: 'assistant', text: 'hola', toolCalls: [{ id: 't1', name: 'emit_cad_model', input: {} }] }
    const out = withReasoningTime(msg, { startedAt: 0, firstOutputAt: 45_000 }, 60_000)
    expect(out).toEqual({ ...msg, reasoningMs: 45_000 })
    expect(msg.reasoningMs).toBeUndefined()
    // No visible output at all (e.g. a provider that does not stream): until the end of the response.
    expect(withReasoningTime(msg, { startedAt: 0 }, 7_000).reasoningMs).toBe(7_000)
    // No stream state (should not happen): unchanged.
    expect(withReasoningTime(msg, null)).toBe(msg)
  })

  it('formats durations in Spanish', () => {
    expect(fmtReasoning(400)).toBe('0,4 s')
    expect(fmtReasoning(8_460)).toBe('8,5 s')
    expect(fmtReasoning(9_960)).toBe('10 s')
    expect(fmtReasoning(45_200)).toBe('45 s')
    expect(fmtReasoning(65_000)).toBe('1 min 5 s')
    expect(fmtReasoning(120_000)).toBe('2 min')
    expect(fmtReasoningLive(800)).toBe('')
    expect(fmtReasoningLive(12_900)).toBe('12 s')
    expect(fmtReasoningLive(61_000)).toBe('1 min 1 s')
  })
})
