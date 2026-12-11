/** Application settings (public view — API keys are stored encrypted in the main process only). */
import type { Effort, ProviderConfig } from './ai/types'
import { normalizeModel, normalizeModels } from './ai/models'
import type { CatiaTarget, SheetMetalPowerCopies } from './catia/types'
import { DEFAULT_POWERCOPIES, normalizePowerCopies } from './catia/sheet-metal'

export interface AiSettings {
  /** Reasoning effort for providers and models that support it. */
  effort: Effort
  /** Automatic repair rounds when the generated model is invalid or fails to build. */
  maxRepairAttempts: number
  /** Server-side refusal fallbacks, only for providers and models that support them. */
  refusalFallback: boolean
  /** Show summarized reasoning in the chat when the provider returns it. */
  showThinking: boolean
  /** Offer the parametric template library to the AI (tool use_cad_template). */
  templates: boolean
  /** Audit generated models against the request (dimensions, holes...) and geometric sanity. */
  audit: boolean
}

export interface CatiaSettings {
  /** 'auto' = detect the running CATIA. */
  target: CatiaTarget | 'auto'
  createParameters: boolean
  createFormulas: boolean
  applyColors: boolean
  saveDirectory: string
  exportStep: boolean
  timeoutSec: number
  /** PowerCopies that build sheet-metal parts with Aerospace Sheet Metal features (V5). */
  powerCopies: SheetMetalPowerCopies
}

export interface ViewerSettings {
  showEdges: boolean
  showGrid: boolean
  showAxes: boolean
  /** Background of the 3D view only ('dark' gradient or 'light' studio grey). */
  background: 'dark' | 'light'
  /** Show the automatic 3D annotations (dimensions, hole callouts) over the model. */
  showAnnotations: boolean
  /** Clipping view: left of a draggable vertical line the model is drawn as wireframe (edges and points), right of it solid. */
  clipView: boolean
  /** Interface: Ajustín's one-time contextual tips ("Consejos de Ajustín"). Absent = on. */
  ajustinTips?: boolean
}

export interface AppSettings {
  language: 'es' | 'en'
  activeProviderId: string
  providers: ProviderConfig[]
  ai: AiSettings
  catia: CatiaSettings
  viewer: ViewerSettings
}

export type SettingsPatch = {
  language?: AppSettings['language']
  activeProviderId?: string
  /** Partial updates of existing providers (matched by id) or new providers. `models` replaces the whole list. */
  providers?: Array<Partial<ProviderConfig> & { id: string }>
  /** Remove providers by id (their stored API keys are deleted too). */
  removeProviders?: string[]
  ai?: Partial<AiSettings>
  /** `powerCopies` may be partial too (only the fields to change). */
  catia?: Partial<Omit<CatiaSettings, 'powerCopies'>> & {
    powerCopies?: Partial<Omit<SheetMetalPowerCopies, 'webFlange' | 'web'>> & { webFlange?: Partial<SheetMetalPowerCopies['webFlange']>; web?: Partial<SheetMetalPowerCopies['web']> }
  }
  viewer?: Partial<ViewerSettings>
}

/**
 * A fresh installation has no provider: the user adds OpenAI-compatible providers and their models in
 * Ajustes › Modelos de IA.
 */
export const DEFAULT_PROVIDERS: ProviderConfig[] = []

/** Default endpoint offered when a provider is added. */
export const DEFAULT_BASE_URL = 'https://api.openai.com/v1'

/** Endpoints of the provider kinds that existed before every provider became OpenAI-compatible. */
const LEGACY_KINDS: Record<string, { label: string; baseURL: string; requiresApiKey: boolean }> = {
  gemini: { label: 'Google Gemini', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/', requiresApiKey: true },
  ollama: { label: 'Ollama (local)', baseURL: 'http://localhost:11434/v1', requiresApiKey: false },
}

/** Provider ids: letters, digits, '-' and '_' (the encrypted API key is stored under the id). */
export const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i

/** Keeps the default model consistent with the model list: one of its ids, or '' when the list is empty. */
export function fixDefaultModel(p: ProviderConfig): ProviderConfig {
  if (!p.models.some((m) => m.id === p.model)) p.model = p.models[0]?.id ?? ''
  return p
}

/**
 * Normalises a stored provider into the current format. Old formats are migrated without losing anything:
 *  - kind 'gemini' / 'ollama' (and any other) becomes 'openai-compatible', keeping its id (so its stored API key
 *    still applies), base URL (the old built-in endpoint when it had none), proxy, CA certificate and flags;
 *  - the old list of model names becomes model objects: text always, images only for well-known multimodal
 *    families (inferLegacyImages), video never; the old default model is kept and added to the list if missing.
 */
export function normalizeProvider(raw: unknown): ProviderConfig | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = typeof r.id === 'string' ? r.id.trim() : ''
  if (!PROVIDER_ID_RE.test(id)) return null
  const legacyKind = typeof r.kind === 'string' && r.kind !== 'openai-compatible' ? (LEGACY_KINDS[r.kind] ?? null) : null
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const legacyList = Array.isArray(r.models) && r.models.some((m) => typeof m === 'string')
  const models = normalizeModels(r.models, legacyList)
  const model = str(r.model) ?? ''
  // A default outside the list only exists in the old format (free-text model field): keep it as a model.
  if (model && !models.some((m) => m.id === model)) models.unshift(normalizeModel(model, true)!)
  const p: ProviderConfig = {
    id,
    kind: 'openai-compatible',
    label: str(r.label) ?? legacyKind?.label ?? 'Proveedor OpenAI',
    baseURL: str(r.baseURL) ?? legacyKind?.baseURL,
    proxy: str(r.proxy),
    caCertificate: str(r.caCertificate),
    model,
    models,
    hasApiKey: false,
    requiresApiKey: typeof r.requiresApiKey === 'boolean' ? r.requiresApiKey : (legacyKind?.requiresApiKey ?? true),
    enabled: r.enabled !== false,
  }
  if (!p.proxy) delete p.proxy
  if (!p.caCertificate) delete p.caCertificate
  return fixDefaultModel(p)
}

/** True for settings written before models had capabilities (provider kinds other than OpenAI-compatible, plain model names). */
export function isLegacySettings(stored: unknown): boolean {
  const providers = (stored as { providers?: unknown } | null)?.providers
  if (!Array.isArray(providers)) return false
  return providers.some((p) => {
    const r = (p ?? {}) as { kind?: unknown; models?: unknown }
    return r.kind !== 'openai-compatible' || (Array.isArray(r.models) && r.models.some((m) => typeof m === 'string'))
  })
}

/** Settings read from disk (any older format, or null on a fresh installation) merged over the defaults. */
export function migrateSettings(stored: unknown): AppSettings {
  const base = structuredClone(DEFAULT_SETTINGS)
  if (!stored || typeof stored !== 'object') return base
  const s = stored as Partial<Record<keyof AppSettings, unknown>>
  const providers: ProviderConfig[] = []
  for (const raw of Array.isArray(s.providers) ? s.providers : []) {
    const p = normalizeProvider(raw)
    if (p && !providers.some((x) => x.id === p.id)) providers.push(p)
  }
  const wanted = typeof s.activeProviderId === 'string' ? s.activeProviderId : ''
  const obj = <T>(v: unknown): Partial<T> => (v && typeof v === 'object' ? (v as Partial<T>) : {})
  return {
    language: s.language === 'en' ? 'en' : base.language,
    activeProviderId: providers.some((p) => p.id === wanted) ? wanted : (providers.find((p) => p.enabled) ?? providers[0])?.id ?? '',
    providers,
    ai: { ...base.ai, ...obj<AiSettings>(s.ai) },
    // Nested objects are completed field by field (settings written before a field existed lack it).
    catia: { ...base.catia, ...obj<CatiaSettings>(s.catia), powerCopies: normalizePowerCopies(obj<CatiaSettings>(s.catia).powerCopies) },
    viewer: { ...base.viewer, ...obj<ViewerSettings>(s.viewer) },
  }
}

/**
 * Applies a settings patch (validated: it comes from the renderer). Returns the new settings and the ids of the
 * removed providers (whose API keys the caller deletes). `hasApiKey` is never taken from the patch.
 */
export function applySettingsPatch(current: AppSettings, patch: SettingsPatch): { settings: AppSettings; removed: string[] } {
  const s = structuredClone(current)
  if (patch.language === 'es' || patch.language === 'en') s.language = patch.language
  if (patch.ai) s.ai = { ...s.ai, ...patch.ai }
  if (patch.catia) {
    const { powerCopies, ...rest } = patch.catia
    s.catia = { ...s.catia, ...rest }
    // A partial PowerCopy patch (e.g. only the path) keeps the other fields.
    if (powerCopies) {
      const now = normalizePowerCopies(s.catia.powerCopies)
      s.catia.powerCopies = normalizePowerCopies({ ...now, ...powerCopies, webFlange: { ...now.webFlange, ...(powerCopies.webFlange ?? {}) }, web: { ...now.web, ...(powerCopies.web ?? {}) } })
    }
  }
  if (patch.viewer) s.viewer = { ...s.viewer, ...patch.viewer }
  const removed = (patch.removeProviders ?? []).filter((id) => s.providers.some((p) => p.id === id))
  if (removed.length) s.providers = s.providers.filter((p) => !removed.includes(p.id))
  for (const p of patch.providers ?? []) {
    const existing = s.providers.find((x) => x.id === p.id)
    if (existing) {
      const str = (v: unknown) => (typeof v === 'string' ? v.trim() : undefined)
      const label = str(p.label)
      if (label) existing.label = label.slice(0, 80)
      for (const k of ['baseURL', 'proxy', 'caCertificate'] as const) {
        if (k in p) {
          const v = str(p[k])
          if (v) existing[k] = v
          else delete existing[k]
        }
      }
      if (Array.isArray(p.models)) existing.models = normalizeModels(p.models)
      if (typeof p.model === 'string') existing.model = p.model.trim()
      if (typeof p.enabled === 'boolean') existing.enabled = p.enabled
      if (typeof p.requiresApiKey === 'boolean') existing.requiresApiKey = p.requiresApiKey
      fixDefaultModel(existing)
    } else {
      const created = normalizeProvider({ ...p, kind: 'openai-compatible' })
      if (created) s.providers.push({ ...created, hasApiKey: false })
    }
  }
  if (patch.activeProviderId && s.providers.some((p) => p.id === patch.activeProviderId)) s.activeProviderId = patch.activeProviderId
  if (!s.providers.some((p) => p.id === s.activeProviderId)) s.activeProviderId = (s.providers.find((p) => p.enabled) ?? s.providers[0])?.id ?? ''
  return { settings: s, removed }
}

export const DEFAULT_SETTINGS: AppSettings = {
  language: 'es',
  activeProviderId: '',
  providers: DEFAULT_PROVIDERS,
  ai: { effort: 'high', maxRepairAttempts: 3, refusalFallback: true, showThinking: true, templates: true, audit: true },
  catia: {
    target: 'auto',
    createParameters: true,
    createFormulas: true,
    applyColors: true,
    saveDirectory: '',
    exportStep: false,
    timeoutSec: 600,
    powerCopies: DEFAULT_POWERCOPIES,
  },
  viewer: { showEdges: true, showGrid: true, showAxes: true, background: 'dark', showAnnotations: false, clipView: false },
}
