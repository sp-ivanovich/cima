import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { AssistantMessage, ImageMediaType, ToolCall, ToolResult, UserMessage } from '@shared/ai/types'
import { DOC_ACCEPT, isDocumentName, type DocumentPart } from '@shared/ai/documents'
import { EXAMPLES } from '@shared/model/examples'
import { useChat, type Notice, type PendingImage } from '../store/chat'
import { useModel, type UiVersion } from '../store/model'
import { activeProvider, providerReady, useSettings } from '../store/settings'
import { toast, useUi } from '../store/ui'
import { isAuditRepair, isModelTool, isNudgeMessage, isRepairMessage, resultKind, splitUserText, userText } from '../lib/agent'
import { AuditBadge, AuditList, problemCount } from './Audit'
import { loadExample } from '../lib/actions'
import { fmtBytes } from '../lib/params'
import { uid } from '../lib/labels'
import { cima } from '../lib/bridge'
import { fmtReasoning, fmtReasoningLive } from '../lib/reasoning'
import { Markdown } from './Markdown'
import { SheetMetalToggle } from './SheetMetalToggle'
import { Icon } from './Icon'
import { CimaLogo } from './CimaLogo'
import '../styles/chat-panel.css'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const IMAGE_TYPES: ImageMediaType[] = ['image/png', 'image/jpeg', 'image/webp']
const IMAGE_ACCEPT = IMAGE_TYPES.join(',')

/** Quick edit suggestions shown above the composer once a model exists. */
const EDIT_SUGGESTIONS = ['Aumenta el espesor un 20 %', 'Redondea las aristas exteriores', 'Añade un taladro pasante centrado']

type PendingDocument = DocumentPart & { id: string }

const DOC_FORMAT_LABEL: Record<DocumentPart['format'], string> = { txt: 'Texto', docx: 'Word', pdf: 'PDF' }

function docMeta(d: DocumentPart): string {
  const parts = [DOC_FORMAT_LABEL[d.format]]
  if (d.pages) parts.push(`${d.pages} pág.`)
  parts.push(`${Math.round(d.chars / 100) / 10}k car.`)
  if (d.truncated) parts.push('recortado')
  return parts.join(' · ')
}

function DocChip({ d, onRemove }: { d: DocumentPart; onRemove?: () => void }) {
  return (
    <div
      className={`doc-chip${d.truncated ? ' truncated' : ''}`}
      title={
        d.truncated
          ? `${d.name}: solo se envían los primeros ${d.text.length} caracteres de ${d.chars}`
          : `${d.name}: el texto se envía al asistente como requisitos de diseño`
      }
    >
      <Icon name="file" size={13} />
      <span className="doc-chip-name">{d.name}</span>
      <span className="doc-chip-meta">{docMeta(d)}</span>
      {onRemove && (
        <button className="doc-chip-remove" onClick={onRemove} aria-label={`Quitar ${d.name}`}>
          <Icon name="close" size={10} />
        </button>
      )}
    </div>
  )
}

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
              <button className="btn btn-sm pill" disabled={busy} onClick={() => void retry()}>
                <Icon name="refresh" size={13} /> Reintentar
              </button>
            )}
            {n.openSettings && (
              <button className="btn btn-sm pill" onClick={() => openSettings(true)}>
                <Icon name="gear" size={13} /> Abrir ajustes
              </button>
            )}
          </div>
        )}
      </div>
      <button className="icon-btn ghost xs" data-tip="Descartar" aria-label="Descartar" onClick={() => dismiss(n.id)}>
        <Icon name="close" size={12} />
      </button>
    </div>
  )
}

function UserBubble({ msg }: { msg: UserMessage }) {
  const { text, hasModel } = splitUserText(userText(msg))
  const images = msg.content.filter((p) => p.type === 'image')
  const docs = msg.content.filter((p): p is DocumentPart => p.type === 'document')
  const refs = msg.content.filter((p): p is Extract<UserMessage['content'][number], { type: 'reference' }> => p.type === 'reference' && !!p.name)
  return (
    <div className="msg msg-user">
      <div className="bubble">
        {docs.length > 0 && (
          <div className="doc-chips">
            {docs.map((d, i) => (
              <DocChip key={i} d={d} />
            ))}
          </div>
        )}
        {images.length > 0 && (
          <div className="thumbs">
            {images.map((im, i) =>
              im.type === 'image' ? <img key={i} src={`data:${im.mediaType};base64,${im.data}`} alt={im.name ?? 'imagen'} title={im.name} /> : null,
            )}
          </div>
        )}
        {text && <div className="user-text">{text}</div>}
        {refs.map((r, i) => (
          <div key={i} className="attach-chip" title="Se envió al asistente un resumen de la geometría de referencia (medidas, taladros, caras)">
            <Icon name="layers" size={11} /> referencia «{r.name}» adjunta
          </div>
        ))}
        {hasModel && (
          <div className="attach-chip" title="Se adjuntó el modelo actual (con los valores de los deslizadores) para que la IA lo modifique">
            <Icon name="cube" size={11} /> modelo actual adjunto
          </div>
        )}
      </div>
    </div>
  )
}

const KIND_LABEL: Record<ReturnType<typeof resultKind>, string> = {
  ok: 'Construido',
  invalid: 'Inválido',
  build_errors: 'Con errores',
  audit: 'Revisión',
  cancelled: 'Cancelado',
  other: 'Aviso',
  pending: 'Procesando…',
}

function ModelCard({ call, result, version, index }: { call: ToolCall; result?: ToolResult; version?: UiVersion; index: number }) {
  const currentId = useModel((s) => s.currentVersionId)
  const restore = useModel((s) => s.restoreVersion)
  const thumb = useModel((s) => (version ? s.thumbs[version.id] : undefined))
  const [open, setOpen] = useState(false)
  const [auditOpen, setAuditOpen] = useState(false)
  const kind = resultKind(result)
  if (!isModelTool(call.name)) {
    return (
      <div className="model-card card-other">
        <div className="model-card-row">
          <Icon name="warn" size={14} /> Herramienta desconocida: <code>{call.name}</code>
        </div>
      </div>
    )
  }
  const m = version?.model
  const nFeat = m?.parts.reduce((n, p) => n + p.features.length, 0) ?? 0
  const nParams = m ? m.parameters.length + m.parts.reduce((n, p) => n + p.parameters.length, 0) : 0
  const details = result && result.isError ? result.content.split('\n').slice(1).join('\n') : ''
  const active = !!version && currentId === version.id
  return (
    <div className={`model-card card-${kind} ${active ? 'active' : ''}`}>
      <div className="model-card-row">
        <div className="model-thumb">{thumb ? <img src={thumb} alt="" /> : <Icon name="cube" size={20} />}</div>
        <div className="model-card-main">
          <div className="model-card-title">
            <span className="ellipsis">{version ? m?.name : 'Modelo no válido'}</span>
            {version && <span className="v-badge">v{index}</span>}
          </div>
          {m ? (
            <div className="model-card-meta">
              {version?.note && <span className="card-note">{version.note} · </span>}
              {m.kind === 'assembly' ? `Ensamblaje · ${m.parts.length} piezas` : 'Pieza'} · {nFeat} operaciones · {nParams} parámetros
            </div>
          ) : (
            <div className="model-card-meta">La IA está corrigiendo el modelo</div>
          )}
          <div className="model-card-actions">
            {!(kind === 'audit' && version?.audit?.length) && <span className={`badge badge-${kind}`}>{KIND_LABEL[kind]}</span>}
            {version?.audit && <AuditBadge findings={version.audit} open={auditOpen} onToggle={() => setAuditOpen(!auditOpen)} />}
            <div className="spacer" />
            {details && (
              <button className="btn btn-xs ghost" onClick={() => setOpen(!open)}>
                Detalles <Icon name={open ? 'chevronDown' : 'chevron'} size={11} />
              </button>
            )}
            {version && (
              <button className="btn btn-xs pill" disabled={active} onClick={() => restore(version.id)}>
                {active ? 'Actual' : 'Restaurar'}
              </button>
            )}
          </div>
        </div>
      </div>
      {auditOpen && version?.audit && version.audit.length > 0 && (
        <div className="card-audit-list">
          <AuditList findings={version.audit} />
        </div>
      )}
      {open && details && <pre className="card-details">{details}</pre>}
    </div>
  )
}

/** Current time, refreshed every `ms` while `active` (live counters). */
function useTicker(active: boolean, ms = 250): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), ms)
    return () => window.clearInterval(id)
  }, [active, ms])
  return now
}

/** "Razonando… 12 s" until the first visible output of the streaming response, then "Razonó 12 s". */
function ReasonClock({ startedAt, firstOutputAt }: { startedAt: number; firstOutputAt?: number }) {
  const live = firstOutputAt === undefined
  const now = useTicker(live)
  if (!live) return <>Razonó {fmtReasoning(firstOutputAt - startedAt)}</>
  const secs = fmtReasoningLive(now - startedAt)
  return (
    <>
      Razonando…{secs && <span className="reason-secs"> {secs}</span>}
    </>
  )
}

/** Reasoning time without reasoning text: a small, non-interactive line above the response. */
function ReasonLine({ children, live }: { children: ReactNode; live?: boolean }) {
  return (
    <div className={`reason-time${live ? ' live' : ''}`}>
      <Icon name="brain" size={12} />
      <span className="reason-text">{children}</span>
    </div>
  )
}

function Thinking({ text, label, live }: { text: string; label: ReactNode; live?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`thinking ${open ? 'open' : ''}`}>
      <button className={`thinking-head${live ? ' live' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon name="brain" size={13} /> <span className="reason-text">{label}</span>
        <Icon name={open ? 'chevronDown' : 'chevron'} size={11} />
      </button>
      {open && <div className="thinking-body">{text}</div>}
    </div>
  )
}

function AssistantShell({ children, live }: { children: ReactNode; live?: boolean }) {
  return (
    <div className={`msg msg-assistant ${live ? 'streaming' : ''}`}>
      <CimaLogo size={22} hover={false} className="avatar" />
      <div className="assistant-body">{children}</div>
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
  const time = msg.reasoningMs !== undefined ? `Razonó ${fmtReasoning(msg.reasoningMs)}` : null
  return (
    <AssistantShell>
      {showThinking && msg.thinking ? <Thinking text={msg.thinking} label={time ?? 'Razonamiento'} /> : time && <ReasonLine>{time}</ReasonLine>}
      {msg.text.trim() && <Markdown text={msg.text} />}
      {msg.toolCalls?.map((tc) => {
        const { v, index } = versionFor(tc)
        return <ModelCard key={tc.id} call={tc} result={results.find((r) => r.toolCallId === tc.id)} version={v} index={index} />
      })}
    </AssistantShell>
  )
}

function RepairRow({ msg }: { msg: UserMessage }) {
  const [open, setOpen] = useState(false)
  const r = msg.toolResults ?? []
  const n = r.reduce((acc, x) => acc + problemCount(x.content), 0)
  const audit = isAuditRepair(msg)
  const what = `${n} problema${n === 1 ? '' : 's'} enviado${n === 1 ? '' : 's'} a la IA`
  return (
    <div className="repair-row">
      <button className={`repair-head ${audit ? 'audit' : ''}`} onClick={() => setOpen(!open)}>
        <Icon name={audit ? 'shield' : 'refresh'} size={12} /> {audit ? `Auditoría: ${what}` : `Reparación automática · ${what}`}
        <Icon name={open ? 'chevronDown' : 'chevron'} size={11} />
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
  const reasoning = stream.firstOutputAt === undefined
  const clock = <ReasonClock startedAt={stream.startedAt} firstOutputAt={stream.firstOutputAt} />
  return (
    <AssistantShell live>
      {repairing > 0 && <div className="repair-tag">Reparación automática {repairing}</div>}
      {showThinking && stream.thinking ? (
        <Thinking text={stream.thinking} label={clock} live={reasoning} />
      ) : (
        <ReasonLine live={reasoning}>{clock}</ReasonLine>
      )}
      {stream.text && <Markdown text={stream.text} />}
      {stream.toolActive && (
        <div className="model-card active tool-progress">
          <div className="model-card-row">
            <div className="model-thumb building">
              <Icon name="cube" size={20} />
            </div>
            <div className="model-card-main">
              <div className="model-card-title">Construyendo CAD…</div>
              <div className="model-card-meta">{fmtBytes(stream.toolBytes)} recibidos</div>
              <div className="progress indeterminate">
                <div />
              </div>
            </div>
          </div>
        </div>
      )}
    </AssistantShell>
  )
}

function EmptyState() {
  const provider = useSettings((s) => activeProvider(s.settings))
  const ready = providerReady(provider)
  const openSettings = useUi((s) => s.setSettingsOpen)
  const insertPrompt = useUi((s) => s.insertPrompt)
  const openTemplates = useUi((s) => s.setTemplatesOpen)
  return (
    <div className="chat-empty">
      <CimaLogo size={64} className="empty-logo" />
      <h1>¿Qué diseñamos hoy?</h1>
      <p className="muted">Describe una pieza o un ensamblaje. CIMA genera un modelo paramétrico, lo previsualiza y lo envía a CATIA.</p>
      {!ready && (
        <div className="demo-banner">
          <Icon name="info" size={14} />
          <span>
            Sin clave API para <strong>{provider?.label ?? 'el proveedor'}</strong>. Carga un ejemplo para probar el visor y CATIA.
          </span>
          <button className="btn btn-xs pill" onClick={() => openSettings(true)}>
            Configurar
          </button>
        </div>
      )}
      {ready && (
        <div className="pills">
          {EXAMPLES.map((ex) => (
            <button key={ex.id} className="pill-btn" onClick={() => insertPrompt(ex.prompt)} title={ex.prompt}>
              {ex.prompt}
            </button>
          ))}
        </div>
      )}
      <div className="section-label">{ready ? 'O empieza desde un ejemplo o una plantilla' : 'Ejemplos y plantillas'}</div>
      <div className="pills">
        <button className="pill-btn template-pill" onClick={() => openTemplates(true)}>
          <Icon name="layers" size={12} />
          Plantillas paramétricas
        </button>
        {EXAMPLES.map((ex) => (
          <button key={ex.id} className="pill-btn example" onClick={() => loadExample(ex.id)} title={ex.prompt}>
            <Icon name="cube" size={12} />
            {ex.title}
          </button>
        ))}
      </div>
    </div>
  )
}

function ModelSelect() {
  const settings = useSettings((s) => s.settings)
  const update = useSettings((s) => s.update)
  const provider = activeProvider(settings)
  const value = provider ? `${provider.id}::${provider.model}` : ''
  return (
    <label
      className="model-select"
      data-tip={provider ? `${provider.label} · ${provider.model}` : 'Proveedor de IA'}
      data-tip-pos="top"
      data-tour="model-picker"
    >
      <Icon name="brain" size={13} />
      <span className="model-select-text">{provider?.model || 'Elegir modelo'}</span>
      <Icon name="chevronDown" size={11} />
      <select
        value={value}
        onChange={(e) => {
          const [id, model] = e.target.value.split('::')
          if (!id) return
          void update({ activeProviderId: id, providers: model ? [{ id, model }] : undefined })
        }}
      >
        {settings.providers
          .filter((p) => p.enabled)
          .map((p) => (
            <optgroup key={p.id} label={`${p.label}${p.requiresApiKey && !p.hasApiKey ? ' (sin clave)' : ''}`}>
              {[...new Set([p.model, ...p.models].filter(Boolean))].map((m) => (
                <option key={m} value={`${p.id}::${m}`}>
                  {m}
                </option>
              ))}
            </optgroup>
          ))}
      </select>
    </label>
  )
}

function Composer() {
  const busy = useChat((s) => s.busy)
  const send = useChat((s) => s.send)
  const stop = useChat((s) => s.stop)
  const draft = useUi((s) => s.draft)
  const setDraft = useUi((s) => s.setDraft)
  const focusTick = useUi((s) => s.focusTick)
  const [images, setImages] = useState<PendingImage[]>([])
  const [docs, setDocs] = useState<PendingDocument[]>([])
  const [reading, setReading] = useState(0)
  const [dragOver, setDragOver] = useState(false)
  const docInputRef = useRef<HTMLInputElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const ta = taRef.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = `${Math.min(ta.scrollHeight, 220)}px`
  }, [draft])

  useEffect(() => {
    if (!focusTick) return
    const ta = taRef.current
    if (!ta) return
    ta.focus()
    ta.setSelectionRange(ta.value.length, ta.value.length)
  }, [focusTick])

  const addDocument = async (f: File) => {
    setReading((n) => n + 1)
    try {
      const r = await cima.files.extractDocument(f.name, new Uint8Array(await f.arrayBuffer()))
      if (!r.ok) {
        toast('error', r.error)
        return
      }
      setDocs((cur) => (cur.length >= 5 ? cur : [...cur.filter((d) => d.name !== f.name), { ...r.document, id: uid('doc') }]))
      if (r.document.truncated) {
        toast(
          'warning',
          `${f.name}: documento largo, se envían los primeros ${r.document.text.length} caracteres. Si los requisitos están más adelante, copia esa parte en el chat.`,
        )
      }
    } catch (e) {
      toast('error', `${f.name}: ${(e as Error).message}`)
    } finally {
      setReading((n) => n - 1)
    }
  }

  const addFiles = async (files: Iterable<File>) => {
    for (const f of files) {
      if (isDocumentName(f.name)) {
        await addDocument(f)
        continue
      }
      try {
        const img = await readImage(f)
        setImages((cur) => (cur.length >= 6 ? cur : [...cur, img]))
      } catch (e) {
        toast('error', /[.]doc$/i.test(f.name) ? `${f.name}: formato Word antiguo (.doc). Guárdalo como .docx o PDF.` : (e as Error).message)
      }
    }
  }

  const submit = async () => {
    if (busy || reading > 0 || (!draft.trim() && !images.length && !docs.length)) return
    const text = draft
    const imgs = images
    const ds = docs
    setDraft('')
    setImages([])
    setDocs([])
    const ok = await send(
      text,
      imgs,
      ds.map(({ id: _id, ...d }) => d),
    )
    if (!ok) {
      setDraft(text)
      setImages(imgs)
      setDocs(ds)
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
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/') || isDocumentName(f.name))
    if (files.length) {
      e.preventDefault()
      void addFiles(files)
    }
  }

  const pickFiles = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) void addFiles([...e.target.files])
    e.target.value = ''
  }

  return (
    <div
      className={`composer${dragOver ? ' drag-over' : ''}`}
      data-tour="composer"
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes('Files')) return
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        if (e.dataTransfer.files.length) void addFiles([...e.dataTransfer.files])
      }}
    >
      {(docs.length > 0 || reading > 0) && (
        <div className="doc-chips composer-docs">
          {docs.map((d) => (
            <DocChip key={d.id} d={d} onRemove={() => setDocs(docs.filter((x) => x.id !== d.id))} />
          ))}
          {reading > 0 && <div className="doc-chip reading">Leyendo documento…</div>}
        </div>
      )}
      {images.length > 0 && (
        <div className="composer-images">
          {images.map((im) => (
            <div key={im.id} className="composer-thumb" title={`${im.name} · ${fmtBytes(im.size)}`}>
              <img src={`data:${im.mediaType};base64,${im.data}`} alt={im.name} />
              <button className="thumb-remove" onClick={() => setImages(images.filter((x) => x.id !== im.id))} aria-label="Quitar">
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
        placeholder="Describe la pieza o el cambio…"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKey}
        onPaste={onPaste}
      />
      <div className="composer-bar">
        <div className="attach-group" data-tour="attach">
          <button
            className="icon-btn ghost"
            data-tip="Adjuntar documento de requisitos (txt, Word .docx o PDF). También puedes arrastrarlo aquí."
            data-tip-pos="top"
            aria-label="Adjuntar documento"
            onClick={() => docInputRef.current?.click()}
          >
            <Icon name="paperclip" />
          </button>
          <button
            className="icon-btn ghost"
            data-tip="Adjuntar imagen: croquis, plano o foto (PNG, JPEG o WebP, hasta 5 MB). También puedes arrastrarla o pegarla aquí."
            data-tip-pos="top"
            aria-label="Adjuntar imagen"
            onClick={() => imageInputRef.current?.click()}
          >
            <Icon name="image" />
          </button>
        </div>
        <SheetMetalToggle />
        <input ref={docInputRef} type="file" accept={DOC_ACCEPT} multiple hidden onChange={pickFiles} />
        <input ref={imageInputRef} type="file" accept={IMAGE_ACCEPT} multiple hidden onChange={pickFiles} />
        <span className="composer-hint">Intro envía · Mayús+Intro nueva línea</span>
        <div className="spacer" />
        <ModelSelect />
        {busy ? (
          <button className="send-btn stop" onClick={stop} data-tip="Detener" data-tip-pos="top" aria-label="Detener">
            <Icon name="stop" size={13} />
          </button>
        ) : (
          <button
            className="send-btn"
            disabled={reading > 0 || (!draft.trim() && !images.length && !docs.length)}
            onClick={() => void submit()}
            data-tip="Enviar (Intro)"
            data-tip-pos="top"
            aria-label="Enviar"
          >
            <Icon name="arrowUp" size={15} />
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
  const busy = useChat((s) => s.busy)
  const versions = useModel((s) => s.versions)
  const hasModel = useModel((s) => !!s.model)
  const insertPrompt = useUi((s) => s.insertPrompt)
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
        out.push(
          isRepairMessage(m) ? (
            <RepairRow key={i} msg={m} />
          ) : isNudgeMessage(m) ? (
            <div key={i} className="repair-row">
              <span className="repair-head">
                <Icon name="refresh" size={12} /> La IA no entregó el modelo: CIMA se lo ha pedido automáticamente
              </span>
            </div>
          ) : (
            <UserBubble key={i} msg={m} />
          ),
        )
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

  const empty = messages.length === 0 && !stream
  return (
    <div className="chat-panel" data-tour="chat">
      <div className="panel-header">
        <span className="panel-title">Asistente</span>
        <span className="muted small">
          {countLabel(messages.filter((m) => m.role === 'user' && !isRepairMessage(m) && !isNudgeMessage(m)).length)}
        </span>
      </div>
      <div
        className={`chat-list ${empty ? 'is-empty' : ''}`}
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
        }}
      >
        {empty && <EmptyState />}
        {items}
        <StreamingBlock />
      </div>
      {hasModel && !busy && messages.length > 0 && (
        <div className="suggestions">
          {EDIT_SUGGESTIONS.map((s) => (
            <button key={s} className="pill-btn sm" onClick={() => insertPrompt(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
      <Composer />
    </div>
  )
}
