/** Application settings (public view — API keys are stored encrypted in the main process only). */
import type { Effort, ProviderConfig } from './ai/types'
import type { CatiaTarget } from './catia/types'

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
  /** Partial updates of existing providers (matched by id) or new custom providers. */
  providers?: Array<Partial<ProviderConfig> & { id: string }>
  /** Remove custom providers by id. */
  removeProviders?: string[]
  ai?: Partial<AiSettings>
  catia?: Partial<CatiaSettings>
  viewer?: Partial<ViewerSettings>
}

export const DEFAULT_PROVIDERS: ProviderConfig[] = [
  {
    id: 'gemini',
    kind: 'gemini',
    label: 'Google Gemini',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    model: 'gemini-flash-latest',
    models: ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-2.5-pro'],
    hasApiKey: false,
    requiresApiKey: true,
    enabled: true,
  },
  {
    id: 'ollama',
    kind: 'ollama',
    label: 'Ollama (local)',
    baseURL: 'http://localhost:11434/v1',
    model: 'qwen3:32b',
    models: ['qwen3:32b', 'llama3.3:70b', 'gpt-oss:20b'],
    hasApiKey: false,
    requiresApiKey: false,
    enabled: true,
  },
]

export const DEFAULT_SETTINGS: AppSettings = {
  language: 'es',
  activeProviderId: 'gemini',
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
  },
  viewer: { showEdges: true, showGrid: true, showAxes: true, background: 'dark', showAnnotations: false, clipView: false },
}
