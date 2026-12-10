/**
 * Models of the OpenAI-compatible providers: normalisation (settings migration and patches), capability lookup
 * and the checks that keep images / video away from models that do not accept them.
 */
import type { ChatContentPart, MediaInput, ModelCapabilities, ModelConfig, ProviderConfig } from './types'

export const TEXT_ONLY: ModelCapabilities = { text: true, images: false, video: false }

/** Spanish names of the optional inputs (UI). */
export const MEDIA_LABEL: Record<MediaInput, string> = { images: 'imágenes', video: 'vídeo' }

const MAX_ID = 200
const MAX_LABEL = 80
const MAX_NOTES = 500

/**
 * Image support of well-known multimodal families, used ONLY when migrating the old plain list of model names
 * (before capabilities existed those models already received the images the user attached). New models start as
 * text only and the user decides. Video is never inferred.
 */
export function inferLegacyImages(id: string): boolean {
  const name = id.toLowerCase().slice(id.lastIndexOf('/') + 1)
  return /^gemini|^gpt-4o|^gpt-4\.1|^gpt-5|^o3|^o4|vision|llava|pixtral|gemma3|qwen[\d.]*-?vl|[-_:]vl\b|minicpm-v|moondream|llama4/.test(name)
}

/** Normalises one stored model: an old plain name (`legacy` infers image support) or a ModelConfig-like object. */
export function normalizeModel(raw: unknown, legacy = false): ModelConfig | null {
  if (typeof raw === 'string') {
    const id = raw.trim().slice(0, MAX_ID)
    return id ? { id, capabilities: { text: true, images: legacy && inferLegacyImages(id), video: false } } : null
  }
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = typeof r.id === 'string' ? r.id.trim().slice(0, MAX_ID) : ''
  if (!id) return null
  const caps = (r.capabilities && typeof r.capabilities === 'object' ? r.capabilities : {}) as Record<string, unknown>
  const m: ModelConfig = { id, capabilities: { text: true, images: caps.images === true, video: caps.video === true } }
  const label = typeof r.label === 'string' ? r.label.trim().slice(0, MAX_LABEL) : ''
  if (label && label !== id) m.label = label
  if (r.reasoning === true) m.reasoning = true
  const notes = typeof r.notes === 'string' ? r.notes.trim().slice(0, MAX_NOTES) : ''
  if (notes) m.notes = notes
  return m
}

/** Normalises a stored model list: drops invalid entries and duplicate ids (first wins). */
export function normalizeModels(raw: unknown, legacy = false): ModelConfig[] {
  const out: ModelConfig[] = []
  for (const x of Array.isArray(raw) ? raw : []) {
    const m = normalizeModel(x, legacy)
    if (m && !out.some((o) => o.id === m.id)) out.push(m)
  }
  return out
}

/** Display name of a model. */
export function modelLabel(m: Pick<ModelConfig, 'id' | 'label'>): string {
  return m.label?.trim() || m.id
}

export function findModel(provider: ProviderConfig | undefined, id: string | undefined): ModelConfig | undefined {
  if (!provider || !id) return undefined
  return provider.models.find((m) => m.id === id)
}

/** Capabilities of a provider's model; an unknown model is treated as text only. */
export function capabilitiesOf(provider: ProviderConfig | undefined, id: string | undefined): ModelCapabilities {
  return findModel(provider, id)?.capabilities ?? TEXT_ONLY
}

/** Provider usable for chat: enabled and with its key when it needs one. */
export function providerReady(p: ProviderConfig | undefined): boolean {
  return !!p && p.enabled && (!p.requiresApiKey || p.hasApiKey)
}

/** Optional inputs used by a message's parts. */
export function mediaNeeds(parts: ReadonlyArray<Pick<ChatContentPart, 'type'>>): MediaInput[] {
  const out: MediaInput[] = []
  if (parts.some((p) => p.type === 'image')) out.push('images')
  if (parts.some((p) => p.type === 'video')) out.push('video')
  return out
}

/** Inputs among `needs` that the capabilities do not accept. */
export function missingInputs(caps: ModelCapabilities, needs: ReadonlyArray<MediaInput>): MediaInput[] {
  return needs.filter((n) => !caps[n])
}

/** Enabled models (all providers, active provider first) that accept every input in `needs`. */
export function capableModels(
  providers: ReadonlyArray<ProviderConfig>,
  needs: ReadonlyArray<MediaInput>,
  firstProviderId?: string,
): Array<{ provider: ProviderConfig; model: ModelConfig; ready: boolean }> {
  const ordered = [...providers].sort((a, b) => Number(b.id === firstProviderId) - Number(a.id === firstProviderId))
  const out: Array<{ provider: ProviderConfig; model: ModelConfig; ready: boolean }> = []
  for (const p of ordered) {
    if (!p.enabled) continue
    for (const m of p.models) if (missingInputs(m.capabilities, needs).length === 0) out.push({ provider: p, model: m, ready: providerReady(p) })
  }
  return out
}

/** "imágenes", "vídeo" or "imágenes ni vídeo" (for "no admite …"). */
export function mediaList(inputs: ReadonlyArray<MediaInput>, joiner = 'ni'): string {
  const names = inputs.map((i) => MEDIA_LABEL[i])
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} ${joiner} ${names[names.length - 1]}`
}

function canonicalModel(m: string): string {
  return m.trim().toLowerCase().replace(/^models\//, '').replace(/:latest$/, '')
}

/**
 * True when the model a server reports (the stream's "model" field) is the requested one: identical, a provider
 * prefix away ("openai/gpt-4o"), or a dated / numbered snapshot of it ("gpt-4o" -> "gpt-4o-2024-08-06",
 * "gemini-2.0-flash" -> "gemini-2.0-flash-001"). Anything else is a different model (fallback or re-routing).
 */
export function sameModel(requested: string, served: string | undefined): boolean {
  const a = canonicalModel(requested)
  const b = canonicalModel(served ?? '')
  if (!a || !b || a === b) return true
  const tail = (s: string) => s.slice(s.lastIndexOf('/') + 1)
  const ta = tail(a)
  const tb = tail(b)
  if (ta === tb) return true
  return tb.startsWith(ta) && /^[-@](\d{4}-\d{2}-\d{2}|\d{3,8})$/.test(tb.slice(ta.length))
}
