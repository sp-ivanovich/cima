/**
 * Reasoning time of an assistant response: from the request until its first visible output (text or a
 * tool call). It also works when the provider streams no reasoning text at all.
 */
import type { AssistantMessage } from '@shared/ai/types'

/** The part of the stream state that times the reasoning. */
export interface ReasoningClock {
  /** Date.now() when the request was sent. */
  startedAt: number
  /** Date.now() of the first visible output; undefined while the assistant is still reasoning. */
  firstOutputAt?: number
}

/** Milliseconds spent reasoning: until the first visible output, or until `now` if there was none yet. */
export function reasoningMs(clock: ReasoningClock, now: number): number {
  return Math.max(0, (clock.firstOutputAt ?? now) - clock.startedAt)
}

/** Stores the reasoning time on the finished assistant message (a response without any visible output counts until its end). */
export function withReasoningTime(message: AssistantMessage, clock: ReasoningClock | null | undefined, now = Date.now()): AssistantMessage {
  return clock ? { ...message, reasoningMs: reasoningMs(clock, now) } : message
}

/** Spanish duration: "0,4 s", "8,5 s", "45 s", "1 min 5 s", "2 min". */
export function fmtReasoning(ms: number): string {
  const s = Math.max(0, ms) / 1000
  if (s < 9.95) return `${s.toFixed(1).replace('.', ',')} s`
  const total = Math.round(s)
  if (total < 60) return `${total} s`
  const min = Math.floor(total / 60)
  const sec = total % 60
  return sec ? `${min} min ${sec} s` : `${min} min`
}

/** Live counter while reasoning: whole seconds, nothing during the first second ("Razonando…" alone). */
export function fmtReasoningLive(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000)
  if (total < 1) return ''
  if (total < 60) return `${total} s`
  const min = Math.floor(total / 60)
  const sec = total % 60
  return sec ? `${min} min ${sec} s` : `${min} min`
}
