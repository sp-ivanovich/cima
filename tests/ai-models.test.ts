import { describe, expect, it } from 'vitest'
import type { ChatCompletionChunk, ChatCompletionCreateParamsStreaming } from 'openai/resources/chat/completions/completions'
import { APIError } from 'openai'
import {
  capableModels,
  capabilitiesOf,
  inferLegacyImages,
  mediaList,
  mediaNeeds,
  missingInputs,
  normalizeModels,
  sameModel,
} from '../src/shared/ai/models'
import { DEFAULT_SETTINGS, applySettingsPatch, isLegacySettings, migrateSettings, type AppSettings } from '../src/shared/settings'
import type { ChatContentPart, ChatMessage, ChatStreamEvent, ModelCapabilities, ProviderConfig } from '../src/shared/ai/types'
import { IMAGE_OMITTED_NOTE, TEST_IMAGE_PNG, VIDEO_OMITTED_NOTE, toOpenAIMessages, type OpenAITransport } from '../src/main/ai/openai'
import { createAiServiceWithTransports, type AiTransports } from '../src/main/ai'

/** settings.json as written by the versions with Gemini / Ollama provider kinds and plain model names. */
const OLD_SETTINGS = {
  language: 'es',
  activeProviderId: 'custom-1700000000000',
  providers: [
    {
      id: 'gemini',
      kind: 'gemini',
      label: 'Google Gemini',
      baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
      model: 'gemini-2.5-pro',
      models: ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-2.5-pro'],
      hasApiKey: true,
      requiresApiKey: true,
      enabled: true,
    },
    {
      id: 'ollama',
      kind: 'ollama',
      label: 'Ollama (local)',
      baseURL: 'http://localhost:11434/v1',
      model: 'qwen3:32b',
      models: ['qwen3:32b', 'llava:13b', 'gpt-oss:20b'],
      hasApiKey: false,
      requiresApiKey: false,
      enabled: false,
    },
    {
      id: 'custom-1700000000000',
      kind: 'openai-compatible',
      label: 'Pasarela corporativa',
      baseURL: 'https://llm.example.internal/v1',
      proxy: 'http://user:pass@proxy:3128',
      caCertificate: 'C:\\certs\\corp.pem',
      model: 'typed-by-hand',
      models: ['gpt-4o', 'my-text-model'],
      hasApiKey: true,
      requiresApiKey: true,
      enabled: true,
    },
  ],
  ai: { effort: 'medium', maxRepairAttempts: 2, refusalFallback: true, showThinking: false, templates: true, audit: true },
  viewer: { showEdges: false },
}

const caps = (images: boolean, video: boolean): ModelCapabilities => ({ text: true, images, video })

describe('settings migration', () => {
  const s = migrateSettings(structuredClone(OLD_SETTINGS))

  it('turns every provider into an OpenAI-compatible one, keeping ids, endpoints, proxy, certificate and flags', () => {
    expect(isLegacySettings(OLD_SETTINGS)).toBe(true)
    expect(s.providers.map((p) => [p.id, p.kind])).toEqual([
      ['gemini', 'openai-compatible'],
      ['ollama', 'openai-compatible'],
      ['custom-1700000000000', 'openai-compatible'],
    ])
    const [gemini, ollama, corp] = s.providers as [ProviderConfig, ProviderConfig, ProviderConfig]
    expect(gemini).toMatchObject({ label: 'Google Gemini', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/', requiresApiKey: true, enabled: true, model: 'gemini-2.5-pro' })
    expect(ollama).toMatchObject({ baseURL: 'http://localhost:11434/v1', requiresApiKey: false, enabled: false, model: 'qwen3:32b' })
    expect(corp).toMatchObject({ proxy: 'http://user:pass@proxy:3128', caCertificate: 'C:\\certs\\corp.pem', requiresApiKey: true })
    // The key flag comes from keys.json (main process), never from the file.
    expect(s.providers.every((p) => p.hasApiKey === false)).toBe(true)
    expect(s.activeProviderId).toBe('custom-1700000000000')
    expect(s.ai).toMatchObject({ effort: 'medium', maxRepairAttempts: 2, showThinking: false })
    expect(s.viewer.showEdges).toBe(false)
    expect(s.viewer.showGrid).toBe(DEFAULT_SETTINGS.viewer.showGrid)
  })

  it('model names become model objects: text always, images only for known multimodal families, video never', () => {
    const [gemini, ollama, corp] = s.providers as [ProviderConfig, ProviderConfig, ProviderConfig]
    expect(gemini.models).toEqual([
      { id: 'gemini-flash-latest', capabilities: caps(true, false) },
      { id: 'gemini-2.5-flash', capabilities: caps(true, false) },
      { id: 'gemini-2.5-pro', capabilities: caps(true, false) },
    ])
    expect(ollama.models.map((m) => [m.id, m.capabilities.images])).toEqual([
      ['qwen3:32b', false],
      ['llava:13b', true],
      ['gpt-oss:20b', false],
    ])
    // A default model typed by hand (not in the old list) is kept as a model, first.
    expect(corp.models.map((m) => m.id)).toEqual(['typed-by-hand', 'gpt-4o', 'my-text-model'])
    expect(corp.model).toBe('typed-by-hand')
    expect(corp.models.find((m) => m.id === 'gpt-4o')!.capabilities).toEqual(caps(true, false))
    expect(corp.models.find((m) => m.id === 'my-text-model')!.capabilities).toEqual(caps(false, false))
    expect(s.providers.flatMap((p) => p.models).every((m) => m.capabilities.video === false && m.capabilities.text === true)).toBe(true)
  })

  it('old built-in providers without a base URL get their former endpoint', () => {
    const m = migrateSettings({ providers: [{ id: 'gemini', kind: 'gemini', model: 'gemini-flash-latest', models: [] }, { id: 'ollama', kind: 'ollama', models: ['qwen3:32b'] }] })
    expect(m.providers[0]).toMatchObject({ label: 'Google Gemini', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/', requiresApiKey: true })
    expect(m.providers[0]!.models).toEqual([{ id: 'gemini-flash-latest', capabilities: caps(true, false) }])
    expect(m.providers[1]).toMatchObject({ label: 'Ollama (local)', baseURL: 'http://localhost:11434/v1', requiresApiKey: false, model: 'qwen3:32b' })
    expect(m.activeProviderId).toBe('gemini')
  })

  it('is idempotent on the new format and drops invalid entries', () => {
    const again = migrateSettings(JSON.parse(JSON.stringify(s)))
    expect(again).toEqual(s)
    expect(isLegacySettings(JSON.parse(JSON.stringify(s)))).toBe(false)
    const messy = migrateSettings({
      activeProviderId: 'gone',
      providers: [
        { id: 'bad id!', kind: 'openai-compatible', models: [] },
        { id: 'p1', kind: 'openai-compatible', model: 'b', models: [{ id: 'a', capabilities: { images: 1, video: true } }, { id: 'a' }, { id: '  ' }, 'b', null] },
        { id: 'p1', kind: 'openai-compatible', models: [] },
      ],
    })
    expect(messy.providers).toHaveLength(1)
    // Loose values are not taken as true; duplicates and empty ids are dropped.
    expect(messy.providers[0]!.models).toEqual([
      { id: 'a', capabilities: caps(false, true) },
      { id: 'b', capabilities: caps(false, false) },
    ])
    expect(messy.activeProviderId).toBe('p1')
  })

  it('a fresh installation has no provider', () => {
    const fresh = migrateSettings(null)
    expect(fresh.providers).toEqual([])
    expect(fresh.activeProviderId).toBe('')
    expect(isLegacySettings(null)).toBe(false)
  })
})

describe('settings patches', () => {
  const base = (): AppSettings => migrateSettings(structuredClone(OLD_SETTINGS))

  it('replaces the model list (normalised) and keeps the default model valid', () => {
    const { settings } = applySettingsPatch(base(), {
      providers: [
        {
          id: 'gemini',
          models: [
            { id: ' gemini-2.5-flash ', label: 'Flash', capabilities: { text: true, images: true, video: true }, reasoning: true, notes: ' rápido ' },
            { id: 'gemini-2.5-flash', capabilities: caps(false, false) },
          ],
        },
      ],
    })
    const g = settings.providers.find((p) => p.id === 'gemini')!
    expect(g.models).toEqual([{ id: 'gemini-2.5-flash', label: 'Flash', capabilities: caps(true, true), reasoning: true, notes: 'rápido' }])
    // The previous default (gemini-2.5-pro) is gone: the first model becomes the default.
    expect(g.model).toBe('gemini-2.5-flash')
    expect(applySettingsPatch(settings, { providers: [{ id: 'gemini', models: [] }] }).settings.providers[0]!.model).toBe('')
  })

  it('selects a model (active provider + default), ignores unknown ones and never takes hasApiKey from the renderer', () => {
    const { settings } = applySettingsPatch(base(), { activeProviderId: 'ollama', providers: [{ id: 'ollama', model: 'llava:13b', hasApiKey: true }] })
    expect(settings.activeProviderId).toBe('ollama')
    expect(settings.providers[1]!.model).toBe('llava:13b')
    expect(settings.providers[1]!.hasApiKey).toBe(false)
    const unknown = applySettingsPatch(settings, { providers: [{ id: 'ollama', model: 'not-configured' }] }).settings
    expect(unknown.providers[1]!.model).toBe('qwen3:32b')
  })

  it('adds OpenAI-compatible providers and removes any provider (the caller deletes its key)', () => {
    const added = applySettingsPatch(base(), {
      providers: [{ id: 'custom-new', label: 'Nuevo', baseURL: 'https://api.openai.com/v1', models: [{ id: 'gpt-4.1-mini', capabilities: caps(true, false) }] }],
    }).settings
    expect(added.providers.at(-1)).toMatchObject({ id: 'custom-new', kind: 'openai-compatible', model: 'gpt-4.1-mini', requiresApiKey: true, hasApiKey: false })
    const { settings, removed } = applySettingsPatch(added, { removeProviders: ['custom-1700000000000', 'gemini', 'missing'] })
    expect(removed).toEqual(['custom-1700000000000', 'gemini'])
    expect(settings.providers.map((p) => p.id)).toEqual(['ollama', 'custom-new'])
    // The active provider was removed: the first enabled one takes over.
    expect(settings.activeProviderId).toBe('custom-new')
  })
})

describe('capabilities', () => {
  const providers = migrateSettings(structuredClone(OLD_SETTINGS)).providers

  it('finds what a message needs and what a model lacks', () => {
    const parts: ChatContentPart[] = [
      { type: 'image', mediaType: 'image/png', data: 'x' },
      { type: 'video', mediaType: 'video/mp4', data: 'y' },
      { type: 'text', text: 'z' },
    ]
    expect(mediaNeeds(parts)).toEqual(['images', 'video'])
    expect(mediaNeeds(parts.slice(2))).toEqual([])
    expect(missingInputs(caps(true, false), ['images', 'video'])).toEqual(['video'])
    expect(missingInputs(caps(false, false), ['images'])).toEqual(['images'])
    expect(mediaList(['images', 'video'])).toBe('imágenes ni vídeo')
    // Unknown model -> text only.
    expect(capabilitiesOf(providers[0], 'nope')).toEqual(caps(false, false))
    expect(capabilitiesOf(providers[0], 'gemini-2.5-pro')).toEqual(caps(true, false))
  })

  it('lists capable models of enabled providers, preferred provider first', () => {
    const list = capableModels(providers, ['images'], 'custom-1700000000000')
    expect(list.map((x) => `${x.provider.id}/${x.model.id}`)).toEqual([
      'custom-1700000000000/gpt-4o',
      'gemini/gemini-flash-latest',
      'gemini/gemini-2.5-flash',
      'gemini/gemini-2.5-pro',
    ]) // ollama (llava) is disabled
    expect(capableModels(providers, ['video'])).toEqual([])
  })

  it('legacy image inference and model-name comparison', () => {
    expect(['gemini-2.5-flash', 'openai/gpt-4o-mini', 'gpt-4.1', 'gpt-5', 'qwen2.5-vl:7b', 'llama3.2-vision', 'gemma3:27b'].every(inferLegacyImages)).toBe(true)
    expect(['qwen3:32b', 'gpt-oss:20b', 'llama3.3:70b', 'deepseek-r1', 'mistral-large'].some(inferLegacyImages)).toBe(false)
    expect(normalizeModels(['gpt-4o'], true)[0]!.capabilities.images).toBe(true)
    expect(normalizeModels(['gpt-4o'])[0]!.capabilities.images).toBe(false)

    expect(sameModel('gpt-4o', 'gpt-4o')).toBe(true)
    expect(sameModel('gpt-4o', 'gpt-4o-2024-08-06')).toBe(true)
    expect(sameModel('gemini-2.0-flash', 'models/gemini-2.0-flash-001')).toBe(true)
    expect(sameModel('qwen3:32b', 'qwen3:32b')).toBe(true)
    expect(sameModel('llama3', 'llama3:latest')).toBe(true)
    expect(sameModel('openai/gpt-4o', 'gpt-4o')).toBe(true)
    expect(sameModel('gpt-4o', undefined)).toBe(true)
    expect(sameModel('gpt-5', 'gpt-5.1')).toBe(false)
    expect(sameModel('gpt-4o', 'gpt-4o-mini')).toBe(false)
    expect(sameModel('vision-model', 'text-model')).toBe(false)
  })
})

describe('request content parts follow the model capabilities', () => {
  const message: ChatMessage = {
    role: 'user',
    content: [
      { type: 'image', mediaType: 'image/png', data: 'SU1H' },
      { type: 'video', mediaType: 'video/mp4', data: 'VklE' },
      { type: 'text', text: 'Pieza del vídeo' },
    ],
  }

  it('images as image_url and video as video_url when the model accepts them', () => {
    const out = toOpenAIMessages([message], { model: 'm', tools: true, capabilities: caps(true, true) })
    expect(out[1]).toEqual({
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: 'data:image/png;base64,SU1H' } },
        { type: 'video_url', video_url: { url: 'data:video/mp4;base64,VklE' } },
        { type: 'text', text: 'Pieza del vídeo' },
      ],
    })
  })

  it('media a model does not accept are replaced by a note, never sent', () => {
    const imagesOnly = toOpenAIMessages([message], { model: 'm', tools: true, capabilities: caps(true, false) })
    expect(imagesOnly[1]).toEqual({
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: 'data:image/png;base64,SU1H' } },
        { type: 'text', text: VIDEO_OMITTED_NOTE },
        { type: 'text', text: 'Pieza del vídeo' },
      ],
    })
    const textOnly = toOpenAIMessages([message], { model: 'm', tools: true, capabilities: caps(false, false) })
    expect(textOnly[1]).toEqual({ role: 'user', content: `${IMAGE_OMITTED_NOTE}\n\n${VIDEO_OMITTED_NOTE}\n\nPieza del vídeo` })
    expect(JSON.stringify(textOnly)).not.toMatch(/base64/)
  })
})

// ---------------------------------------------------------------------------
// Service: per-model capabilities, reasoning option, fallback notice and model tests
// ---------------------------------------------------------------------------

const PROVIDER: ProviderConfig = {
  id: 'corp',
  kind: 'openai-compatible',
  label: 'Pasarela',
  baseURL: 'https://llm.example.internal/v1',
  model: 'vision-model',
  models: [
    { id: 'vision-model', capabilities: caps(true, false) },
    { id: 'text-model', capabilities: caps(false, false), reasoning: true },
  ],
  hasApiKey: true,
  requiresApiKey: true,
  enabled: true,
}

function settings(): AppSettings {
  return { ...DEFAULT_SETTINGS, activeProviderId: 'corp', ai: { ...DEFAULT_SETTINGS.ai, templates: false, audit: false }, providers: [structuredClone(PROVIDER)] }
}

function chunk(content: string, model: string, finish: ChatCompletionChunk.Choice['finish_reason'] = null): ChatCompletionChunk {
  return { id: 'c', object: 'chat.completion.chunk', created: 0, model, choices: [{ index: 0, delta: { content }, finish_reason: finish }] }
}

function transports(opts: {
  calls?: ChatCompletionCreateParamsStreaming[]
  servedBy?: string
  reply?: string
  throwFirst?: unknown
  createCalls?: unknown[]
}): AiTransports {
  return {
    openai: (): OpenAITransport => ({
      async stream(params) {
        opts.calls?.push(structuredClone(params))
        if (opts.throwFirst) throw opts.throwFirst
        const model = opts.servedBy ?? params.model
        return (async function* () {
          yield chunk('Hola', model)
          yield chunk('', model, 'stop')
        })()
      },
      async create(params) {
        opts.createCalls?.push(structuredClone(params))
        return {
          id: 'x',
          object: 'chat.completion',
          created: 0,
          model: opts.servedBy ?? params.model,
          choices: [{ index: 0, finish_reason: 'stop', logprobs: null, message: { role: 'assistant', content: opts.reply ?? 'OK', refusal: null } }],
        }
      },
      async listModels() {
        return ['text-model', 'b-model', 'vision-model', 'b-model']
      },
    }),
  }
}

async function chat(t: AiTransports, model: string, messages: ChatMessage[]): Promise<ChatStreamEvent[]> {
  const events: ChatStreamEvent[] = []
  const service = createAiServiceWithTransports({ getSettings: settings, getApiKey: () => 'sk-test' }, t)
  await service.chat({ requestId: 'r', providerId: 'corp', model, messages }, (e) => events.push(e))
  return events
}

const withImage: ChatMessage[] = [
  { role: 'user', content: [{ type: 'image', mediaType: 'image/png', data: 'SU1H' }, { type: 'text', text: 'Mira la imagen' }] },
]

describe('AI service with configured models', () => {
  it('sends images to an image-capable model and replaces them for a text-only one; reasoning only where configured', async () => {
    const calls: ChatCompletionCreateParamsStreaming[] = []
    await chat(transports({ calls }), 'vision-model', withImage)
    await chat(transports({ calls }), 'text-model', withImage)
    expect(JSON.stringify(calls[0]!.messages)).toContain('data:image/png;base64,SU1H')
    expect(calls[0]!.reasoning_effort).toBeUndefined()
    expect(JSON.stringify(calls[1]!.messages)).not.toContain('base64')
    expect(JSON.stringify(calls[1]!.messages)).toContain('the selected model does not accept images')
    expect(calls[1]!.reasoning_effort).toBe('high')
    expect(calls.map((c) => c.model)).toEqual(['vision-model', 'text-model'])
  })

  it('marks the answer when the server replies with another model', async () => {
    const served = await chat(transports({ servedBy: 'text-model' }), 'vision-model', withImage)
    const done = served.find((e) => e.type === 'done') as Extract<ChatStreamEvent, { type: 'done' }>
    expect(done.message).toMatchObject({ text: 'Hola', requestedModel: 'vision-model', servedModel: 'text-model' })
    const same = await chat(transports({ servedBy: 'vision-model-2025-01-01' }), 'vision-model', withImage)
    const done2 = same.find((e) => e.type === 'done') as Extract<ChatStreamEvent, { type: 'done' }>
    expect(done2.message.servedModel).toBeUndefined()
    expect(done2.message.requestedModel).toBe('vision-model')
  })

  it('explains a server rejection of the attached media', async () => {
    const err = APIError.generate(400, { error: { message: 'Invalid content type. image_url is only supported by certain models.' } }, undefined, new Headers())
    const events = await chat(transports({ throwFirst: err }), 'vision-model', withImage)
    const e = events.find((x) => x.type === 'error') as Extract<ChatStreamEvent, { type: 'error' }>
    expect(e.error.code).toBe('media_rejected')
    expect(e.error.message).toMatch(/Modelos de IA/)
  })

  it('tests a model with text or with a small image', async () => {
    const createCalls: unknown[] = []
    const svc = (reply: string, servedBy?: string) =>
      createAiServiceWithTransports({ getSettings: settings, getApiKey: () => 'k' }, transports({ reply, servedBy, createCalls }))
    const ok = await svc('Red').testModel('corp', 'vision-model', 'image')
    expect(ok.ok).toBe(true)
    expect(JSON.stringify(createCalls[0])).toContain(TEST_IMAGE_PNG)
    const blind = await svc('I cannot see any image').testModel('corp', 'vision-model', 'image')
    expect(blind.ok).toBe(false)
    expect(blind.message).toMatch(/no admita imágenes/)
    // An image test of a model not marked for images is refused before any request.
    const before = createCalls.length
    expect((await svc('Red').testModel('corp', 'text-model', 'image')).ok).toBe(false)
    expect(createCalls.length).toBe(before)
    expect((await svc('OK').testModel('corp', 'nope', 'text')).message).toMatch(/no está configurado/)
    const fallback = await svc('OK', 'other-model').testModel('corp', 'text-model', 'text')
    expect(fallback).toMatchObject({ ok: true, servedModel: 'other-model' })
    expect(fallback.message).toMatch(/respondió «other-model» en lugar de «text-model»/)
  })

  it('lists the models of the server (sorted, unique)', async () => {
    const svc = createAiServiceWithTransports({ getSettings: settings, getApiKey: () => 'k' }, transports({}))
    const r = await svc.listModels('corp')
    expect(r).toMatchObject({ ok: true, models: ['b-model', 'text-model', 'vision-model'] })
    // A provider without models tests the connection through the model list.
    const empty = { ...settings(), providers: [{ ...structuredClone(PROVIDER), model: '', models: [] }] }
    const svc2 = createAiServiceWithTransports({ getSettings: () => empty, getApiKey: () => 'k' }, transports({}))
    expect((await svc2.testProvider('corp')).message).toMatch(/ofrece 3 modelos/)
    const noModel = await (async () => {
      const events: ChatStreamEvent[] = []
      await svc2.chat({ requestId: 'z', providerId: 'corp', messages: withImage }, (e) => events.push(e))
      return events
    })()
    expect((noModel[0] as Extract<ChatStreamEvent, { type: 'error' }>).error.code).toBe('config')
  })
})
