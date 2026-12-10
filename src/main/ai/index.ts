/**
 * AI service: provider-neutral chat streaming. Every provider is OpenAI-compatible -> ./openai (Chat Completions).
 */
import type { ChatRequest, ChatStreamEvent, ProviderConfig } from '@shared/ai/types'
import type { ModelListResult, ModelTestKind, ProviderTestResult } from '@shared/ipc'
import type { AppSettings } from '@shared/settings'
import { findModel, modelLabel } from '@shared/ai/models'
import { SessionQuirks, errorText, truncate, type ChatError, type StreamEventBody } from './common'
import {
  listOpenAIModels,
  mapOpenAIError,
  runOpenAIChat,
  sdkOpenAITransport,
  testOpenAI,
  type OpenAITransportFactory,
} from './openai'
import { appLog } from '../logs'

export { buildSystemPrompt, SYSTEM_PROMPT } from './prompt'
export { cadToolSchema } from './schema'

export interface AiServiceDeps {
  getSettings(): AppSettings
  getApiKey(providerId: string): string | null
}

export interface AiService {
  /** Streams one assistant turn; events are delivered through `emit`. Never throws: errors become 'error' events. */
  chat(request: ChatRequest, emit: (event: ChatStreamEvent) => void): Promise<void>
  cancel(requestId: string): void
  testProvider(providerId: string): Promise<ProviderTestResult>
  testModel(providerId: string, modelId: string, kind: ModelTestKind): Promise<ProviderTestResult>
  listModels(providerId: string): Promise<ModelListResult>
}

/** SDK transports (overridable in tests). */
export interface AiTransports {
  openai: OpenAITransportFactory
}

export const TEST_TIMEOUT_MS = 60_000
const LIST_TIMEOUT_MS = 20_000

export function createAiService(deps: AiServiceDeps): AiService {
  return createAiServiceWithTransports(deps, { openai: sdkOpenAITransport })
}

type Resolved = { ok: true; provider: ProviderConfig; apiKey: string | null; settings: AppSettings } | { ok: false; error: ChatError }

function resolveProvider(deps: AiServiceDeps, providerId: string, forChat: boolean): Resolved {
  const settings = deps.getSettings()
  const provider = settings.providers.find((p) => p.id === providerId)
  if (!provider) return { ok: false, error: { code: 'unknown_provider', message: `Proveedor desconocido: "${providerId}".`, retryable: false } }
  if (forChat && !provider.enabled) {
    return { ok: false, error: { code: 'disabled', message: `El proveedor ${provider.label} está desactivado. Actívalo en Ajustes.`, retryable: false } }
  }
  const apiKey = deps.getApiKey(provider.id)
  if (provider.requiresApiKey && !apiKey) {
    return { ok: false, error: { code: 'auth', message: `Falta la clave API de ${provider.label}. Configúrala en Ajustes.`, retryable: false } }
  }
  if (!provider.baseURL?.trim()) {
    return { ok: false, error: { code: 'config', message: `Falta la URL base del proveedor ${provider.label}.`, retryable: false } }
  }
  return { ok: true, provider, apiKey, settings }
}

/** "Respondió X en lugar de Y" suffix for test results. */
function servedNote(requested: string, served: string | undefined): string {
  return served ? ` Atención: respondió «${served}» en lugar de «${requested}».` : ''
}

export function createAiServiceWithTransports(deps: AiServiceDeps, transports: AiTransports): AiService {
  const controllers = new Map<string, AbortController>()
  const quirks = new SessionQuirks()

  async function runTest(provider: ProviderConfig, apiKey: string | null, model: string, kind: ModelTestKind): Promise<ProviderTestResult> {
    const t0 = Date.now()
    try {
      const { reply, servedModel } = await testOpenAI(provider, apiKey, model, TEST_TIMEOUT_MS, transports.openai, { image: kind === 'image' })
      const latencyMs = Date.now() - t0
      if (servedModel) appLog('warn', 'ai', `test [${provider.id}] requested ${model}, served by ${servedModel}`)
      const said = reply ? ` Respuesta: «${truncate(reply, 60)}».` : ''
      if (kind === 'image') {
        const saw = /\b(red|rojo|roja|crimson|scarlet)\b/i.test(reply)
        return saw
          ? { ok: true, message: `La imagen de prueba llegó a ${model}: identificó el color.${said}${servedNote(model, servedModel)}`, latencyMs, servedModel }
          : {
              ok: false,
              message: `${model} respondió, pero sin reconocer la imagen de prueba (un cuadrado rojo).${said} Puede que no admita imágenes.${servedNote(model, servedModel)}`,
              latencyMs,
              servedModel,
            }
      }
      return { ok: true, message: `Conexión correcta con ${provider.label} (${model}).${said}${servedNote(model, servedModel)}`, latencyMs, servedModel }
    } catch (err) {
      const latencyMs = Date.now() - t0
      const e = mapOpenAIError(err, provider.label, provider.baseURL)
      appLog('error', 'ai', `test [${provider.id}] ${model}${kind === 'image' ? ' (image)' : ''}: ${e.message}`)
      return { ok: false, message: e.message, latencyMs }
    }
  }

  return {
    async chat(request, emit) {
      const { requestId } = request
      let finished = false
      const send = (body: StreamEventBody) => {
        if (finished) return
        if (body.type === 'done' || body.type === 'error') finished = true
        if (body.type === 'error') appLog('error', 'ai', `chat [${request.providerId}] ${(body.error.code ?? 'error')}: ${body.error.message}`)
        if (body.type === 'done' && body.message.servedModel) {
          appLog('warn', 'ai', `chat [${request.providerId}] requested ${body.message.requestedModel ?? '?'}, served by ${body.message.servedModel}`)
        }
        try {
          emit({ ...body, requestId } as ChatStreamEvent)
        } catch {
          /* the renderer may be gone; never throw from chat() */
        }
      }

      const controller = new AbortController()
      controllers.get(requestId)?.abort()
      controllers.set(requestId, controller)
      try {
        const r = resolveProvider(deps, request.providerId, true)
        if (!r.ok) {
          send({ type: 'error', error: r.error })
          return
        }
        const model = (request.model ?? '').trim() || r.provider.model
        if (!model) {
          send({
            type: 'error',
            error: { code: 'config', message: `No hay ningún modelo configurado para ${r.provider.label}. Añádelo en Ajustes › Modelos de IA.`, retryable: false },
          })
          return
        }
        const ctx = {
          request,
          provider: r.provider,
          model,
          apiKey: r.apiKey,
          settings: r.settings,
          signal: controller.signal,
          quirks,
          emit: send,
        }
        await runOpenAIChat(ctx, transports.openai)
      } catch (err) {
        appLog('error', 'ai', `chat [${request.providerId}] internal: ${truncate(errorText(err), 300)}`)
        send({ type: 'error', error: { code: 'internal', message: `Error interno del servicio de IA: ${truncate(errorText(err), 300)}`, retryable: false } })
      } finally {
        if (controllers.get(requestId) === controller) controllers.delete(requestId)
        if (!finished) {
          if (controller.signal.aborted) send({ type: 'done', message: { role: 'assistant', text: '' }, stopReason: 'cancelled' })
          else send({ type: 'error', error: { code: 'internal', message: 'La respuesta terminó sin resultado.', retryable: true } })
        }
      }
    },

    cancel(requestId) {
      controllers.get(requestId)?.abort()
    },

    async testProvider(providerId) {
      const r = resolveProvider(deps, providerId, false)
      if (!r.ok) {
        return { ok: false, message: r.error.code === 'auth' ? 'Falta la clave API' : r.error.message }
      }
      const { provider, apiKey } = r
      if (provider.model) return runTest(provider, apiKey, provider.model, 'text')
      // No model yet: the model list checks endpoint, proxy, certificate and key.
      const t0 = Date.now()
      try {
        const ids = await listOpenAIModels(provider, apiKey, LIST_TIMEOUT_MS, transports.openai)
        return { ok: true, message: `Conexión correcta con ${provider.label}: el servidor ofrece ${ids.length} modelo${ids.length === 1 ? '' : 's'}.`, latencyMs: Date.now() - t0 }
      } catch (err) {
        const e = mapOpenAIError(err, provider.label, provider.baseURL)
        appLog('error', 'ai', `test [${providerId}] models: ${e.message}`)
        return { ok: false, message: e.message, latencyMs: Date.now() - t0 }
      }
    },

    async testModel(providerId, modelId, kind) {
      const r = resolveProvider(deps, providerId, false)
      if (!r.ok) return { ok: false, message: r.error.code === 'auth' ? 'Falta la clave API' : r.error.message }
      const m = findModel(r.provider, modelId)
      if (!m) return { ok: false, message: `El modelo «${modelId}» no está configurado en ${r.provider.label}.` }
      if (kind === 'image' && !m.capabilities.images) return { ok: false, message: `${modelLabel(m)} no está marcado como compatible con imágenes.` }
      return runTest(r.provider, r.apiKey, m.id, kind)
    },

    async listModels(providerId) {
      const r = resolveProvider(deps, providerId, false)
      if (!r.ok) return { ok: false, models: [], message: r.error.code === 'auth' ? 'Falta la clave API' : r.error.message }
      try {
        const models = await listOpenAIModels(r.provider, r.apiKey, LIST_TIMEOUT_MS, transports.openai)
        return { ok: true, models, message: models.length ? `${models.length} modelo${models.length === 1 ? '' : 's'} en el servidor.` : 'El servidor no lista ningún modelo.' }
      } catch (err) {
        const e = mapOpenAIError(err, r.provider.label, r.provider.baseURL)
        appLog('error', 'ai', `models [${providerId}]: ${e.message}`)
        return { ok: false, models: [], message: e.message }
      }
    },
  }
}
