/** Settings mirror of the main process (public view, no secrets). */
import { create } from 'zustand'
import type { ModelCapabilities, ModelConfig, ProviderConfig } from '@shared/ai/types'
import { TEXT_ONLY, findModel, providerReady } from '@shared/ai/models'
import { DEFAULT_SETTINGS, type AppSettings, type SettingsPatch } from '@shared/settings'
import { cima } from '../lib/bridge'
import { errorText } from '../lib/labels'
import { toast } from './ui'

interface SettingsState {
  settings: AppSettings
  loaded: boolean
  load(): Promise<void>
  update(patch: SettingsPatch): Promise<AppSettings | null>
  setApiKey(providerId: string, key: string | null): Promise<boolean>
  /** Makes a provider's model the one the chat uses (active provider + its default model). */
  selectModel(providerId: string, modelId: string): Promise<boolean>
}

export const useSettings = create<SettingsState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  loaded: false,
  async load() {
    try {
      set({ settings: await cima.settings.get(), loaded: true })
    } catch (e) {
      set({ loaded: true })
      toast('error', `No se pudieron cargar los ajustes: ${errorText(e)}`)
    }
  },
  async update(patch) {
    try {
      const settings = await cima.settings.update(patch)
      set({ settings })
      return settings
    } catch (e) {
      toast('error', `No se pudieron guardar los ajustes: ${errorText(e)}`)
      return null
    }
  },
  async setApiKey(providerId, key) {
    try {
      set({ settings: await cima.settings.setApiKey(providerId, key) })
      return true
    } catch (e) {
      toast('error', `No se pudo guardar la clave: ${errorText(e)}`)
      return false
    }
  },
  async selectModel(providerId, modelId) {
    return !!(await get().update({ activeProviderId: providerId, providers: [{ id: providerId, model: modelId }] }))
  },
}))

export { providerReady }

export function activeProvider(s: AppSettings): ProviderConfig | undefined {
  return s.providers.find((p) => p.id === s.activeProviderId) ?? s.providers.find((p) => p.enabled)
}

/** Model the chat uses: the active provider's default model (undefined when it has none). */
export function activeModel(s: AppSettings): { provider?: ProviderConfig; model?: ModelConfig; capabilities: ModelCapabilities } {
  const provider = activeProvider(s)
  const model = findModel(provider, provider?.model)
  return { provider, model, capabilities: model?.capabilities ?? TEXT_ONLY }
}
