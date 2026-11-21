/**
 * Fallback for providers/models that write the model JSON as plain text instead of calling the tool:
 * finds a JSON object with `schemaVersion` (fenced ```json block, or the whole reply) and converts it into a
 * synthetic tool call.
 */

export interface ExtractedModel {
  /** Parsed model object. */
  model: Record<string, unknown>
  /** The text with the JSON block removed (what is shown to the user). */
  text: string
}

const FENCE_RE = /```[ \t]*([A-Za-z0-9_-]*)[ \t]*\r?\n([\s\S]*?)```/g

function parseModelObject(src: string): Record<string, unknown> | undefined {
  const trimmed = src.trim()
  if (!trimmed.startsWith('{')) return undefined
  try {
    const v: unknown = JSON.parse(trimmed)
    if (v && typeof v === 'object' && !Array.isArray(v) && 'schemaVersion' in v) return v as Record<string, unknown>
  } catch {
    /* not JSON */
  }
  return undefined
}

/** Returns the model found in `text` (last matching fenced block wins), or undefined. */
export function extractModelFromText(text: string): ExtractedModel | undefined {
  const blocks: Array<{ start: number; end: number; body: string; lang: string }> = []
  for (const m of text.matchAll(FENCE_RE)) {
    blocks.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, lang: (m[1] ?? '').toLowerCase(), body: m[2] ?? '' })
  }
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i]!
    if (b.lang !== '' && b.lang !== 'json' && b.lang !== 'jsonc' && b.lang !== 'javascript') continue
    const model = parseModelObject(b.body)
    if (model) {
      const rest = (text.slice(0, b.start) + text.slice(b.end)).replace(/\n{3,}/g, '\n\n').trim()
      return { model, text: rest }
    }
  }
  // Whole reply is a bare JSON object.
  const whole = parseModelObject(text)
  if (whole) return { model: whole, text: '' }
  // Unfenced JSON object after some prose (only when the reply has no code fences at all).
  if (blocks.length > 0) return undefined
  const idx = text.indexOf('{"schemaVersion"')
  if (idx >= 0) {
    const tail = text.slice(idx)
    const end = tail.lastIndexOf('}')
    if (end > 0) {
      const model = parseModelObject(tail.slice(0, end + 1))
      if (model) return { model, text: (text.slice(0, idx) + tail.slice(end + 1)).trim() }
    }
  }
  return undefined
}
