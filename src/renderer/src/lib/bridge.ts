/**
 * Access to the `window.cima` bridge. When the renderer runs outside Electron (plain browser during
 * development) a small in-memory mock is used instead so the UI can be previewed: the AI replies
 * with one of the example models, CATIA reports "not available" and files are downloaded.
 */
import type { CimaApi, ModelListResult, ProviderTestResult, SaveResult } from '@shared/ipc'
import type { ChatRequest, ChatStreamEvent, ProviderConfig, UserMessage } from '@shared/ai/types'
import { CAD_TOOL_NAME } from '@shared/ai/types'
import type { CatiaJobEvent, CatiaStatus } from '@shared/catia/types'
import { DEFAULT_SETTINGS, applySettingsPatch, type AppSettings, type SettingsPatch } from '@shared/settings'
import { EXAMPLES } from '@shared/model/examples'

export const isMock = typeof window === 'undefined' || !(window as { cima?: CimaApi }).cima

function download(name: string, data: string | Uint8Array, type = 'application/octet-stream'): SaveResult {
  const blob = new Blob([typeof data === 'string' ? data : new Uint8Array(data)], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return { ok: true, path: name }
}

/** Same validation as the main process; API keys only exist as the hasApiKey flag here. */
function applyPatch(s: AppSettings, patch: SettingsPatch, keys: Set<string>): AppSettings {
  const { settings, removed } = applySettingsPatch(s, patch)
  for (const id of removed) keys.delete(id)
  for (const p of settings.providers) p.hasApiKey = keys.has(p.id)
  return settings
}

/** Browser mode: one simulated provider so that the model panel and the composer can be previewed. */
const MOCK_PROVIDER: ProviderConfig = {
  id: 'custom-demo',
  kind: 'openai-compatible',
  label: 'Servidor simulado',
  baseURL: 'http://localhost:8000/v1',
  model: 'demo-vision',
  models: [
    { id: 'demo-vision', label: 'Demo visión', capabilities: { text: true, images: true, video: false } },
    { id: 'demo-text', capabilities: { text: true, images: false, video: false } },
    { id: 'demo-video', label: 'Demo vídeo', capabilities: { text: true, images: true, video: true }, reasoning: true },
  ],
  hasApiKey: true,
  requiresApiKey: true,
  enabled: true,
}

function createMock(): CimaApi {
  const keys = new Set<string>([MOCK_PROVIDER.id])
  let settings: AppSettings = { ...structuredClone(DEFAULT_SETTINGS), activeProviderId: MOCK_PROVIDER.id, providers: [structuredClone(MOCK_PROVIDER)] }
  const aiListeners = new Set<(e: ChatStreamEvent) => void>()
  const catiaListeners = new Set<(e: CatiaJobEvent) => void>()
  const cancelled = new Set<string>()
  const emit = (e: ChatStreamEvent) => aiListeners.forEach((l) => l(e))
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

  async function chat(req: ChatRequest): Promise<void> {
    const id = req.requestId
    const requested = req.model ?? 'simulado'
    emit({ requestId: id, type: 'start', model: requested })
    const last = [...req.messages].reverse().find((m): m is UserMessage => m.role === 'user')
    const text = (last?.content.find((p) => p.type === 'text') as { text?: string } | undefined)?.text?.toLowerCase() ?? ''
    const ex =
      EXAMPLES.find((e) => text.includes(e.id) || e.title.toLowerCase().split(' ').some((w) => w.length > 4 && text.includes(w))) ??
      EXAMPLES[Math.floor(Math.random() * EXAMPLES.length)]!
    const reply = `Modo navegador (IA simulada). Te propongo **${ex.title}** como punto de partida:\n\n- Modelo paramétrico \`${ex.model.name}\`\n- Ajusta los parámetros en el panel derecho.`
    for (const chunk of reply.match(/.{1,12}/gs) ?? []) {
      if (cancelled.has(id)) break
      emit({ requestId: id, type: 'text_delta', text: chunk })
      await sleep(25)
    }
    const json = JSON.stringify(ex.model)
    for (let b = 0; b < json.length && !cancelled.has(id); b += 600) {
      emit({ requestId: id, type: 'tool_progress', name: CAD_TOOL_NAME, bytes: b })
      await sleep(30)
    }
    if (cancelled.has(id)) {
      emit({ requestId: id, type: 'done', message: { role: 'assistant', text: reply }, stopReason: 'cancelled' })
      return
    }
    emit({
      requestId: id,
      type: 'done',
      stopReason: 'tool_use',
      message: {
        role: 'assistant',
        text: reply,
        requestedModel: requested,
        // "fallback" in the prompt shows the notice of a server answering with another model.
        ...(text.includes('fallback') ? { servedModel: 'demo-fallback' } : {}),
        // "plantilla" in the prompt exercises the template tool path of the agent loop.
        toolCalls: text.includes('plantilla')
          ? [{ id: `call_${id}`, name: 'use_cad_template', input: { template: 'flange', name: 'Brida_plantilla', params: [{ name: 'bolt_count', value: 8 }] } }]
          : [{ id: `call_${id}`, name: CAD_TOOL_NAME, input: ex.model }],
      },
    })
  }

  const unavailable = (): never => {
    throw new Error('CATIA no está disponible en el modo navegador.')
  }

  return {
  app: {
    info: async () => ({ name: 'CIMA', version: 'dev', platform: 'browser', isPackaged: false, electron: '', userDataPath: '' }),
    openExternal: async (url) => void window.open(url, '_blank', 'noopener'),
    showItemInFolder: async () => {},
    openLogsFolder: async () => {},
    clientLog: async () => {},
  },
    settings: {
      get: async () => structuredClone(settings),
      update: async (patch) => (settings = applyPatch(settings, patch, keys)),
      setApiKey: async (providerId, key) => {
        if (key?.trim()) keys.add(providerId)
        else keys.delete(providerId)
        return (settings = applyPatch(settings, {}, keys))
      },
      chooseDirectory: async () => 'C:\\CIMA\\salida',
      chooseFile: async () => 'C:\\CIMA\\PowerCopies\\CHAPA_ALMA_ALA.CATPart',
    },
    ai: {
      chat,
      cancel: async (id) => void cancelled.add(id),
      onEvent: (l) => {
        aiListeners.add(l)
        return () => aiListeners.delete(l)
      },
      testProvider: async (): Promise<ProviderTestResult> => ({ ok: true, message: 'Simulado (modo navegador)', latencyMs: 42 }),
      testModel: async (_p, modelId, kind): Promise<ProviderTestResult> => ({
        ok: true,
        message: kind === 'image' ? `Simulado: la imagen de prueba llegó a ${modelId}.` : `Simulado: ${modelId} respondió «OK».`,
        latencyMs: 42,
      }),
      listModels: async (): Promise<ModelListResult> => ({
        ok: true,
        models: ['demo-text', 'demo-video', 'demo-vision', 'demo-xl'],
        message: '4 modelos en el servidor (simulado).',
      }),
    },
    catia: {
      status: async (): Promise<CatiaStatus> => ({
        platformSupported: false,
        cscriptAvailable: false,
        running: false,
        error: 'Modo navegador: CATIA no disponible.',
      }),
      generateScript: async (req) =>
        `' Vista previa simulada (modo navegador)\n' Modelo: ${req.model.name}\n' Destino: ${req.options.target} / ${req.options.flavor}\n`,
      push: async () => unavailable(),
      createDrawing: async () => unavailable(),
      createAnnotations: async () => unavailable(),
      readDrawingTemplate: async (template) => ({ ok: false, template, fields: [], tables: [], error: 'Modo navegador: CATIA no disponible.' }),
      cancel: async () => {},
      onEvent: (l) => {
        catiaListeners.add(l)
        return () => catiaListeners.delete(l)
      },
      exportMacro: async (req, name) =>
        download(`${name}.${req.options.flavor === 'catscript' ? 'catvbs' : 'vbs'}`, `' ${req.model.name}\n`, 'text/plain'),
      inspect: async () => unavailable(),
      exportReference: async () => ({ ok: false, error: 'Modo navegador: CATIA no disponible.' }),
      importModel: async () => ({
        ok: false,
        cimaOrigin: false,
        changedInCatia: [],
        parameters: [],
        warnings: [],
        error: 'Modo navegador: CATIA no disponible.',
      }),
      setParameters: async () => unavailable(),
      listStartModels: async () => ({ models: [] }),
      listSheetMetalTables: async () => ({ dir: '', tables: [], error: 'Modo navegador: CATIA no disponible.' }),
    },
    files: {
      openProject: async () => null,
      saveProject: async (project, options) =>
        options?.path && !options.saveAs
          ? { ok: true, path: options.path }
          : download(`${project.name || 'proyecto'}.cima`, JSON.stringify(project, null, 2), 'application/json'),
      saveFile: async (req) => download(req.defaultName, req.data),
      openReferenceStep: async () => null,
      // Browser mode: the sheet is downloaded as SVG (PDF printing needs the desktop app).
      exportDrawingPdf: async (req) => download(`${req.defaultName}.svg`, req.svg, 'image/svg+xml'),
      // Browser mode: plain text files only (Word/PDF extraction runs in the desktop app).
      extractDocument: async (name, data) => {
        if (!/\.(txt|md|csv|json|xml|ini|log|tsv)$/i.test(name)) return { ok: false, error: `${name}: en modo navegador solo se admiten archivos de texto.` }
        const text = new TextDecoder().decode(data).trim()
        return text
          ? { ok: true, document: { type: 'document', name, format: 'txt', text: text.slice(0, 60000), chars: text.length, truncated: text.length > 60000 || undefined } }
          : { ok: false, error: `${name}: el documento está vacío.` }
      },
    },
  }
}

export const cima: CimaApi = isMock ? createMock() : window.cima
