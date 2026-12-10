/**
 * Provider-neutral chat types shared by the renderer (conversation / agent loop) and the
 * main process (provider adapters). API keys never leave the main process.
 */

/**
 * The only provider kind: any server exposing the OpenAI Chat Completions API (OpenAI, corporate gateways,
 * Gemini's OpenAI endpoint, Ollama, LM Studio, vLLM...). Older settings with 'gemini' / 'ollama' providers are
 * migrated to this kind (see migrateSettings in ../settings).
 */
export type ProviderKind = 'openai-compatible'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** Inputs a model accepts besides text. Configured by the user per model (never guessed at request time). */
export interface ModelCapabilities {
  /** Every chat model accepts text. */
  text: true
  /** Accepts images (sent as image_url parts). */
  images: boolean
  /** Accepts video (sent as video_url parts). */
  video: boolean
}

/** Optional inputs of a model. */
export type MediaInput = 'images' | 'video'

/** A model of a provider, as configured by the user. */
export interface ModelConfig {
  /** Model name sent to the API (the request's "model" field). Unique within its provider. */
  id: string
  /** Optional display name (falls back to the id). */
  label?: string
  capabilities: ModelCapabilities
  /** Send the reasoning effort of Ajustes (reasoning_effort) with every request to this model. */
  reasoning?: boolean
  /** Free notes (context window, cost, intended use...). Display only. */
  notes?: string
}

/** Public view of a provider configuration (no secrets). */
export interface ProviderConfig {
  /** Stable id ("custom-<n>"; migrated providers keep their old id, e.g. "gemini"). The API key is stored under it. */
  id: string
  kind: ProviderKind
  label: string
  /** Endpoint: OpenAI-compatible base URL, e.g. https://api.openai.com/v1. */
  baseURL?: string
  /** HTTP proxy for this provider: http(s)://[user:pass@]host:port. */
  proxy?: string
  /** CA certificate to trust this endpoint's TLS chain: PEM content or a path to a .pem/.crt file. */
  caCertificate?: string
  /** Default model: id of one of `models` ('' when there are none). The chat uses the active provider's default. */
  model: string
  /** Models configured for this provider, with their capabilities. */
  models: ModelConfig[]
  /** True when an API key is stored (encrypted) in the main process. */
  hasApiKey: boolean
  /** Whether the provider needs an API key at all (local servers usually do not). */
  requiresApiKey: boolean
  enabled: boolean
}

export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
export type VideoMediaType = 'video/mp4' | 'video/webm' | 'video/quicktime'

export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mediaType: ImageMediaType; /** base64 without data: prefix */ data: string; name?: string }
  /** Video clip; only sent to models whose capabilities include video. */
  | { type: 'video'; mediaType: VideoMediaType; /** base64 without data: prefix */ data: string; name?: string }
  /** Context for the assistant only (e.g. current drawing options); not shown in the chat. */
  | { type: 'context'; text: string }
  /** Reference geometry summary (existing part from CATIA), sent as text. */
  | { type: 'reference'; name: string; text: string }
  /** Requirement document (txt / Word / PDF) whose text was extracted locally. */
  | {
      type: 'document'
      name: string
      format: 'txt' | 'docx' | 'pdf'
      text: string
      /** Characters of the full extracted text (text may be truncated). */
      chars: number
      truncated?: boolean
      pages?: number
    }

export interface ToolCall {
  id: string
  name: string
  input: unknown
}

export interface ToolResult {
  toolCallId: string
  /** Text returned to the model (validation errors, build report...). */
  content: string
  isError: boolean
}

/**
 * Provider-native content of an assistant turn (a Chat Completions assistant message). Replayed verbatim when
 * the next request goes to the same model, so that provider-specific extras (e.g. Gemini thought signatures on
 * tool calls, which must be passed back unchanged) survive the round trip.
 */
export interface ProviderRaw {
  /** Provider kind that produced it; older conversations carry 'gemini' or 'ollama'. Informative only. */
  providerKind: string
  model: string
  content: unknown
}

export interface UserMessage {
  role: 'user'
  content: ChatContentPart[]
  /** Results for the tool calls of the previous assistant message (must come first when present). */
  toolResults?: ToolResult[]
}

export interface AssistantMessage {
  role: 'assistant'
  text: string
  /** Summarized reasoning, when the provider returns it. Display only. */
  thinking?: string
  toolCalls?: ToolCall[]
  raw?: ProviderRaw
  /**
   * Reasoning time in ms: from the request until the first visible output (text or tool call), measured
   * by the renderer. Display only (never sent to the provider); absent in older conversations.
   */
  reasoningMs?: number
  /** Model requested for this turn. Display only (never sent to the provider). */
  requestedModel?: string
  /**
   * Model the server says answered (the stream's "model" field) when it is not the requested one: a
   * server-side fallback or re-routing. Absent when they match. Display only.
   */
  servedModel?: string
}

export type ChatMessage = UserMessage | AssistantMessage

export interface ChatRequest {
  requestId: string
  providerId: string
  /** Model override; defaults to the provider's configured model. */
  model?: string
  messages: ChatMessage[]
}

export interface TokenUsage {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
}

export type StopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'cancelled' | 'other'

export type ChatStreamEvent =
  | { requestId: string; type: 'start'; model: string }
  | { requestId: string; type: 'text_delta'; text: string }
  | { requestId: string; type: 'thinking_delta'; text: string }
  /** Emitted while a tool call's JSON input streams in (bytes received so far). */
  | { requestId: string; type: 'tool_progress'; name?: string; bytes: number }
  | { requestId: string; type: 'done'; message: AssistantMessage; stopReason: StopReason; usage?: TokenUsage }
  | { requestId: string; type: 'error'; error: { message: string; code?: string; retryable?: boolean } }

/** Name of the single tool through which the LLM emits a CIMA model. */
export const CAD_TOOL_NAME = 'emit_cad_model'

/**
 * Automatic follow-up sent by the renderer when the model described a design but did not call the
 * tool. Providers that support it force the tool call on the request whose last user message is this text.
 */
export const TOOL_NUDGE_TEXT =
  `You described the design but did not call ${CAD_TOOL_NAME}. Call ${CAD_TOOL_NAME} now with the COMPLETE model ` +
  '(all parameters, parts and features). Do not answer with text only.'
