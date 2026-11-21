import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { AssistantMessage, ImageMediaType, ToolCall, ToolResult, UserMessage } from '@shared/ai/types'
import { CAD_TOOL_NAME } from '@shared/ai/types'
import { EXAMPLES } from '@shared/model/examples'
import { useChat, type Notice, type PendingImage } from '../store/chat'
import { useModel, type UiVersion } from '../store/model'
import { activeProvider, providerReady, useSettings } from '../store/settings'
import { toast, useUi } from '../store/ui'
import { isRepairMessage, resultKind, splitUserText, userText } from '../lib/agent'
import { loadExample } from '../lib/actions'
import { fmtBytes } from '../lib/params'
import { uid } from '../lib/labels'
import { Markdown } from './Markdown'
import { Icon } from './Icon'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const IMAGE_TYPES: ImageMediaType[] = ['image/png', 'image/jpeg', 'image/webp']

function readImage(file: File): Promise<PendingImage> {
  return new Promise((resolve, reject) => {
    if (!IMAGE_TYPES.includes(file.type as ImageMediaType)) return reject(new Error(`Formato no admitido (${file.type || 'desconocido'}). Usa PNG, JPEG o WebP.`))
    if (file.size > MAX_IMAGE_BYTES) return reject(new Error(`La imagen supera 5 MB (${fmtBytes(file.size)}).`))
    const r = new FileReader()
    r.onerror = () => reject(new Error('No se pudo leer la imagen.'))
    r.onload = () => {
      const url = String(r.result)
      const comma = url.indexOf(',')
      resolve({ id: uid('img'), mediaType: file.type as ImageMediaType, data: url.slice(comma + 1), name: file.name || 'imagen', size: file.size })
    }
    r.readAsDataURL(file)
  })
}

// ---------------------------------------------------------------------------

function NoticeRow({ n }: { n: Notice }) {
  const retry = useChat((s) => s.retry)
  const busy = useChat((s) => s.busy)
  const dismiss = useChat((s) => s.dismissNotice)
  const openSettings = useUi((s) => s.setSettingsOpen)
  const icon = n.kind === 'error' ? 'error' : n.kind === 'info' ? 'info' : 'warn'
  return (
    <div className={`notice notice-${n.kind}`}>
      <Icon name={icon} />
      <div className="notice-body">
        <div className="notice-text">{n.text}</div>
        {(n.retry || n.openSettings) && (
          <div className="notice-actions">
            {n.retry && (
              <button className="btn btn-sm" disabled={busy} onClick={() => void retry()}>
                <Icon name="refresh" size={14} /> Reintentar
              </button>
            )}
            {n.openSettings && (
              <button className="btn btn-sm" onClick={() => openSettings(true)}>
                <Icon name="gear" size={14} /> Abrir ajustes
              </button>
            )}
          </div>
        )}
      </div>
      <button className="icon-btn ghost" title="Descartar" onClick={() => dismiss(n.id)}>
        <Icon name="close" size={14} />
      </button>
    </div>
  )
}

function UserBubble({ msg }: { msg: UserMessage }) {
  const { text, hasModel } = splitUserText(userText(msg))
  const images = msg.content.filter((p) => p.type === 'image')
  return (
    <div className="msg msg-user">
      <div className="bubble">
        {images.length > 0 && (
          <div className="thumbs">
            {images.map((im, i) =>
              im.type === 'image' ? <img key={i} src={`data:${im.mediaType};base64,${im.data}`} alt={im.name ?? 'imagen'} title={im.name} /> : null,
            )}
          </div>
        )}
        {text && <div className="user-text">{text}</div>}
        {hasModel && (
          <div className="attach-chip" title="Se adjuntó el modelo actual (con los valores de los deslizadores) para que la IA lo modifique">
            <Icon name="cube" size={12} /> modelo actual adjunto
          </div>
        )}
      </div>
    </div>
  )
}

const KIND_LABEL: Record<ReturnType<typeof resultKind>, string> = {
  ok: 'Construido',
  invalid: 'Inválido',
  build_errors: 'Errores de construcción',
  cancelled: 'Cancelado',
  other: 'Aviso',
  pending: 'Procesando…',
}

function ModelCard({ call, result, version, index }: { call: ToolCall; result?: ToolResult; version?: UiVersion; index: number }) {
  const currentId = useModel((s) => s.currentVersionId)
  const restore = useModel((s) => s.restoreVersion)
  const [open, setOpen] = useState(false)
  const kind = resultKind(result)
  if (call.name !== CAD_TOOL_NAME) {
    return (
      <div className="model-card card-other">
        <Icon name="warn" size={14} /> Herramienta desconocida: <code>{call.name}</code>
      </div>
    )
  }
  const m = version?.model
  const nFeat = m?.parts.reduce((n, p) => n + p.features.length, 0) ?? 0
  const details = result && result.isError ? result.content.split('\n').slice(1).join('\n') : ''
  return (
    <div className={`model-card card-${kind}`}>
      <div className="model-card-head">
        <Icon name="cube" />
        <div className="model-card-title">
          {version ? (
            <>
              <strong>Versión {index}</strong> <span className="muted">— {m?.name}</span>
            </>
          ) : (
            <strong>Modelo no válido</strong>
          )}
        </div>
        <span className={`badge badge-${kind}`}>{KIND_LABEL[kind]}</span>
      </div>
      {m && (
        <div className="model-card-meta">
          {m.kind === 'assembly' ? `Ensamblaje · ${m.parts.length} piezas · ${m.instances?.length ?? 0} instancias` : 'Pieza'} · {nFeat} operaciones ·{' '}
          {m.parameters.length + m.parts.reduce((n, p) => n + p.parameters.length, 0)} parámetros
        </div>
      )}
      <div className="model-card-actions">
        {version && (
          <button className="btn btn-sm" disabled={currentId === version.id} onClick={() => restore(version.id)}>
            <Icon name="undo" size={14} /> {currentId === version.id ? 'Versión actual' : 'Restaurar'}
          </button>
        )}
        {details && (
          <button className="btn btn-sm ghost" onClick={() => setOpen(!open)}>
            <Icon name={open ? 'chevronDown' : 'chevron'} size={14} /> Detalles
          </button>
        )}
      </div>
      {open && details && <pre className="card-details">{details}</pre>}
    </div>
  )
}

function Thinking({ text, live }: { text: string; live?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`thinking ${open ? 'open' : ''}`}>
      <button className="thinking-head" onClick={() => setOpen(!open)}>
        <Icon name={open ? 'chevronDown' : 'chevron'} size={12} />
        <Icon name="brain" size={14} /> {live ? 'Razonando…' : 'Razonamiento'}
      </button>
      {open && <div className="thinking-body">{text}</div>}
    </div>
  )
}

function AssistantBlock({
  msg,
  results,
  versionFor,
}: {
  msg: AssistantMessage
  results: ToolResult[]
  versionFor: (tc: ToolCall) => { v?: UiVersion; index: number }
}) {
  const showThinking = useSettings((s) => s.settings.ai.showThinking)
  return (
    <div className="msg msg-assistant">
      {showThinking && msg.thinking && <Thinking text={msg.thinking} />}
      {msg.text.trim() && <Markdown text={msg.text} />}
      {msg.toolCalls?.map((tc) => {
        const { v, index } = versionFor(tc)
        return <ModelCard key={tc.id} call={tc} result={results.find((r) => r.toolCallId === tc.id)} version={v} index={index} />
      })}
    </div>
  )
}

function RepairRow({ msg }: { msg: UserMessage }) {
  const [open, setOpen] = useState(false)
  const r = msg.toolResults ?? []
  const n = r.reduce((acc, x) => acc + Math.max(0, x.content.split('\n').length - 1), 0)
  return (
    <div className="repair-row">
      <button className="repair-head" onClick={() => setOpen(!open)}>
        <Icon name="refresh" size={13} /> Reparación automática: {n} problema{n === 1 ? '' : 's'} enviado{n === 1 ? '' : 's'} a la IA
        <Icon name={open ? 'chevronDown' : 'chevron'} size={12} />
      </button>
      {open && <pre className="card-details">{r.map((x) => x.content).join('\n\n')}</pre>}
    </div>
  )
}

function StreamingBlock() {
  const stream = useChat((s) => s.stream)
  const repairing = useChat((s) => s.repairing)
  const showThinking = useSettings((s) => s.settings.ai.showThinking)
  if (!stream) return null
  return (
    <div className="msg msg-assistant streaming">
      {repairing > 0 && <div className="repair-tag">Reparación automática {repairing}</div>}
      {showThinking && stream.thinking && <Thinking text={stream.thinking} live={!stream.text && !stream.toolActive} />}
      {stream.text && <Markdown text={stream.text} />}
      {stream.toolActive ? (
        <div className="tool-progress">
          <div className="tool-progress-label">
            <Icon name="cube" size={14} /> Generando modelo CAD… <span className="muted">{fmtBytes(stream.toolBytes)}</span>
          </div>
          <div className="progress indeterminate">
            <div />
          </div>
        </div>
      ) : (
        !stream.text && (
          <div className="typing">
            <span />
            <span />
            <span />
          </div>
        )
      )}
    </div>
  )
}

function EmptyState({ onPrompt }: { onPrompt: (t: string) => void }) {
  const provider = useSettings((s) => activeProvider(s.settings))
  const ready = providerReady(provider)
  const openSettings = useUi((s) => s.setSettingsOpen)
  return (
    <div className="chat-empty">
      <div className="empty-logo">
        <Icon name="cube" size={30} />
      </div>
      <h2>¿Qué quieres diseñar?</h2>
      <p className="muted">
        Describe una pieza o un ensamblaje. CIMA genera un modelo paramétrico, lo previsualiza en 3D y lo envía a CATIA V5 o 3DEXPERIENCE.
      </p>
      {!ready && (
        <div className="demo-banner">
          <Icon name="info" size={14} />
          <span>
            Sin clave API para <strong>{provider?.label ?? 'el proveedor'}</strong>. Puedes cargar un ejemplo para probar el visor y CATIA.
          </span>
          <button className="btn btn-sm" onClick={() => openSettings(true)}>
            Configurar
          </button>
        </div>
      )}
      {ready && (
        <>
          <div className="section-label">Prueba a pedir</div>
          <div className="chips">
            {EXAMPLES.map((ex) => (
              <button key={ex.id} className="chip" onClick={() => onPrompt(ex.prompt)}>
                {ex.prompt}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="section-label">{ready ? 'O carga un ejemplo' : 'Ejemplos'}</div>
      <div className="example-grid">
        {EXAMPLES.map((ex) => (
          <button key={ex.id} className="example-card" onClick={() => loadExample(ex.id)} title={ex.prompt}>
            <Icon name="cube" size={14} />
            <span>{ex.title}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function Composer({ draft, setDraft }: { draft: string; setDraft: (t: string) => void }) {
  const busy = useChat((s) => s.busy)
  const send = useChat((s) => s.send)
  const stop = useChat((s) => s.stop)
  const [images, setImages] = useState<PendingImage[]>([])
  const fileRef = useRef<HTMLInputElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const ta = taRef.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = `${Math.min(ta.scrollHeight, 220)}px`
  }, [draft])

  const addFiles = async (files: Iterable<File>) => {
    for (const f of files) {
      try {
        const img = await readImage(f)
        setImages((cur) => (cur.length >= 6 ? cur : [...cur, img]))
      } catch (e) {
        toast('error', (e as Error).message)
      }
    }
  }

  const submit = async () => {
    if (busy || (!draft.trim() && !images.length)) return
    const text = draft
    const imgs = images
    setDraft('')
    setImages([])
    const ok = await send(text, imgs)
    if (!ok) {
      setDraft(text)
      setImages(imgs)
      taRef.current?.focus()
    }
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void submit()
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'))
    if (files.length) {
      e.preventDefault()
      void addFiles(files)
    }
  }

  return (
    <div className="composer">
      {images.length > 0 && (
        <div className="composer-images">
          {images.map((im) => (
            <div key={im.id} className="composer-thumb" title={`${im.name} · ${fmtBytes(im.size)}`}>
              <img src={`data:${im.mediaType};base64,${im.data}`} alt={im.name} />
              <button className="thumb-remove" onClick={() => setImages(images.filter((x) => x.id !== im.id))} title="Quitar">
                <Icon name="close" size={10} />
              </button>
            </div>
          ))}
        </div>
      )}
      <textarea
        ref={taRef}
        value={draft}
        rows={2}
        placeholder="Describe la pieza o el cambio… (Intro para enviar, Mayús+Intro para nueva línea)"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKey}
        onPaste={onPaste}
      />
      <div className="composer-bar">
        <button className="icon-btn" title="Adjuntar imagen (PNG, JPEG, WebP ≤ 5 MB)" onClick={() => fileRef.current?.click()}>
          <Icon name="image" />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) void addFiles([...e.target.files])
            e.target.value = ''
          }}
        />
        <div className="spacer" />
        {busy ? (
          <button className="btn btn-danger" onClick={stop} title="Detener">
            <Icon name="stop" size={14} /> Detener
          </button>
        ) : (
          <button className="btn btn-primary" disabled={!draft.trim() && !images.length} onClick={() => void submit()}>
            Enviar <Icon name="send" size={14} />
          </button>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------

function countLabel(n: number): string {
  return n === 0 ? '' : n === 1 ? '1 mensaje' : `${n} mensajes`
}

export function ChatPanel() {
  const messages = useChat((s) => s.messages)
  const pending = useChat((s) => s.pendingToolResults)
  const notices = useChat((s) => s.notices)
  const stream = useChat((s) => s.stream)
  const versions = useModel((s) => s.versions)
  const [draft, setDraft] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  const versionFor = useMemo(() => {
    const byCall = new Map<string, { v: UiVersion; index: number }>()
    versions.forEach((v, i) => {
      if (v.toolCallId) byCall.set(v.toolCallId, { v, index: i + 1 })
    })
    return (tc: ToolCall) => byCall.get(tc.id) ?? { index: 0 }
  }, [versions])

  const items = useMemo(() => {
    const out: ReactNode[] = []
    const noticesAt = (i: number) => notices.filter((n) => n.afterIndex === i).map((n) => <NoticeRow key={n.id} n={n} />)
    messages.forEach((m, i) => {
      out.push(...noticesAt(i))
      if (m.role === 'user') {
        out.push(isRepairMessage(m) ? <RepairRow key={i} msg={m} /> : <UserBubble key={i} msg={m} />)
      } else {
        const next = messages[i + 1]
        const results = next && next.role === 'user' ? (next.toolResults ?? []) : i === messages.length - 1 ? pending : []
        out.push(<AssistantBlock key={i} msg={m} results={results} versionFor={versionFor} />)
      }
    })
    out.push(...notices.filter((n) => n.afterIndex >= messages.length).map((n) => <NoticeRow key={n.id} n={n} />))
    return out
  }, [messages, notices, pending, versionFor])

  useEffect(() => {
    const el = listRef.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [items, stream])

  return (
    <div className="chat-panel">
      <div className="panel-header">
        <span className="panel-title">Asistente</span>
        <span className="muted small">{countLabel(messages.filter((m) => m.role === 'user' && !isRepairMessage(m)).length)}</span>
      </div>
      <div
        className="chat-list"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
        }}
      >
        {messages.length === 0 && !stream && <EmptyState onPrompt={setDraft} />}
        {items}
        <StreamingBlock />
      </div>
      <Composer draft={draft} setDraft={setDraft} />
    </div>
  )
}
