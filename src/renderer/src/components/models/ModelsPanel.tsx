/**
 * Ajustes › Modelos de IA: OpenAI-compatible providers (endpoint, key, proxy, certificate, connection test) and,
 * per provider, its models with their capabilities (Texto · Imágenes · Vídeo), options and tests.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { MediaInput, ModelConfig, ProviderConfig } from '@shared/ai/types'
import type { ModelTestKind, ProviderTestResult } from '@shared/ipc'
import { modelLabel } from '@shared/ai/models'
import { DEFAULT_BASE_URL } from '@shared/settings'
import { activeModel, useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { cima } from '../../lib/bridge'
import { errorText } from '../../lib/labels'
import { Icon } from '../Icon'
import { CapBadges, CapIcons } from './Capabilities'
import '../../styles/models.css'

/** Text input that commits on blur / Enter. */
function LazyInput({
  value,
  onCommit,
  placeholder,
  type = 'text',
  invalid,
  ariaLabel,
}: {
  value: string
  onCommit: (v: string) => void
  placeholder?: string
  type?: string
  invalid?: boolean
  ariaLabel?: string
}) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return (
    <input
      type={type}
      value={v}
      placeholder={placeholder}
      spellCheck={false}
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      className={invalid ? 'invalid' : undefined}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && onCommit(v.trim())}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  )
}

function hostOf(url: string | undefined): string {
  try {
    return url ? new URL(url).host : ''
  } catch {
    return url ?? ''
  }
}

function validUrl(url: string | undefined): boolean {
  try {
    return !!url && /^https?:$/.test(new URL(url).protocol)
  } catch {
    return false
  }
}

function TestResult({ r }: { r: ProviderTestResult }) {
  return (
    <div className={`mp-test ${r.ok ? (r.servedModel ? 'warn' : 'ok') : 'err'}`} role="status">
      <Icon name={r.ok ? (r.servedModel ? 'warn' : 'check') : 'error'} size={12} />
      <span>
        {r.message}
        {r.latencyMs != null && <span className="muted"> · {Math.round(r.latencyMs)} ms</span>}
      </span>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Model editor (add / edit / duplicate)
// ---------------------------------------------------------------------------

type Editing = { mode: 'new' | 'edit'; originalId?: string; draft: ModelConfig }

const EMPTY_MODEL: ModelConfig = { id: '', capabilities: { text: true, images: false, video: false } }

function ModelEditor({
  p,
  editing,
  serverModels,
  onSave,
  onCancel,
}: {
  p: ProviderConfig
  editing: Editing
  serverModels: string[] | null
  onSave: (m: ModelConfig) => void
  onCancel: () => void
}) {
  const [d, setD] = useState<ModelConfig>(editing.draft)
  const [touched, setTouched] = useState(false)
  const idRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    idRef.current?.focus()
    idRef.current?.select()
  }, [])
  const id = d.id.trim()
  const duplicate = p.models.some((m) => m.id === id && m.id !== editing.originalId)
  const error = !id ? 'Escribe el nombre exacto del modelo en el servidor (el campo «model» de la API).' : duplicate ? 'Este proveedor ya tiene un modelo con ese nombre.' : ''
  const warnings: string[] = []
  if (id && /\s/.test(id)) warnings.push('Los nombres de modelo no suelen llevar espacios.')
  if (id && serverModels && serverModels.length && !serverModels.includes(id)) warnings.push('No aparece en la lista del servidor.')
  const listId = `server-models-${p.id}`
  const save = () => {
    setTouched(true)
    if (error) {
      idRef.current?.focus()
      return
    }
    const label = d.label?.trim()
    const notes = d.notes?.trim()
    onSave({
      id,
      ...(label && label !== id ? { label } : {}),
      capabilities: { text: true, images: d.capabilities.images, video: d.capabilities.video },
      ...(d.reasoning ? { reasoning: true } : {}),
      ...(notes ? { notes } : {}),
    })
  }
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation() // keep the settings dialog open
      onCancel()
    } else if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
      e.preventDefault()
      save()
    }
  }
  return (
    <div className="mp-editor" role="group" aria-label={editing.mode === 'new' ? 'Nuevo modelo' : `Editar ${editing.originalId}`} onKeyDown={onKey}>
      <div className="mp-editor-title">
        <Icon name={editing.mode === 'new' ? 'plus' : 'pencil'} size={13} />
        {editing.mode === 'new' ? 'Nuevo modelo' : `Editar ${editing.originalId}`}
      </div>
      <div className="mp-editor-grid">
        <label htmlFor={`${listId}-id`}>Modelo (API)</label>
        <div className="mp-field">
          <input
            id={`${listId}-id`}
            ref={idRef}
            className={`mono${touched && error ? ' invalid' : ''}`}
            value={d.id}
            list={serverModels?.length ? listId : undefined}
            placeholder="p. ej. gpt-4.1-mini"
            spellCheck={false}
            aria-invalid={(touched && !!error) || undefined}
            onChange={(e) => setD({ ...d, id: e.target.value })}
          />
          {serverModels && (
            <datalist id={listId}>
              {serverModels
                .filter((s) => !p.models.some((m) => m.id === s) || s === editing.originalId)
                .map((s) => (
                  <option key={s} value={s} />
                ))}
            </datalist>
          )}
          {touched && error ? (
            <span className="mp-field-msg err">{error}</span>
          ) : warnings.length ? (
            <span className="mp-field-msg warn">{warnings.join(' ')}</span>
          ) : (
            <span className="mp-field-msg">Nombre exacto que se envía al servidor.</span>
          )}
        </div>
        <label htmlFor={`${listId}-label`}>Nombre visible</label>
        <div className="mp-field">
          <input
            id={`${listId}-label`}
            value={d.label ?? ''}
            placeholder={id || 'Opcional'}
            onChange={(e) => setD({ ...d, label: e.target.value })}
          />
        </div>
        <label>Entradas</label>
        <div className="mp-field">
          <CapBadges caps={d.capabilities} onToggle={(k, v) => setD({ ...d, capabilities: { ...d.capabilities, [k]: v } })} />
          <span className="mp-field-msg">Marca solo lo que el modelo acepta: CIMA no le enviará imágenes ni vídeo si no están marcados.</span>
        </div>
        <label>Opciones</label>
        <div className="mp-field">
          <label className="check">
            <input type="checkbox" checked={!!d.reasoning} onChange={(e) => setD({ ...d, reasoning: e.target.checked })} />
            <span>
              Enviar el esfuerzo de razonamiento de Opciones de IA (<code>reasoning_effort</code>)
            </span>
          </label>
        </div>
        <label htmlFor={`${listId}-notes`}>Notas</label>
        <div className="mp-field">
          <input
            id={`${listId}-notes`}
            value={d.notes ?? ''}
            placeholder="Opcional: contexto, coste, para qué usarlo…"
            maxLength={500}
            onChange={(e) => setD({ ...d, notes: e.target.value })}
          />
        </div>
      </div>
      <div className="mp-editor-actions">
        <button className="btn btn-sm" onClick={onCancel}>
          Cancelar
        </button>
        <button className="btn btn-sm btn-primary" onClick={save}>
          <Icon name="check" size={13} /> {editing.mode === 'new' ? 'Añadir modelo' : 'Guardar'}
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Model list of a provider
// ---------------------------------------------------------------------------

type TestState = { kind: ModelTestKind; running: boolean; result?: ProviderTestResult }

function uniqueId(p: ProviderConfig, base: string): string {
  let id = base
  for (let n = 2; p.models.some((m) => m.id === id); n++) id = `${base}-${n}`
  return id
}

function ModelTable({ p, chatModelId }: { p: ProviderConfig; chatModelId: string | null }) {
  const update = useSettings((s) => s.update)
  const selectModel = useSettings((s) => s.selectModel)
  const ask = useUi((s) => s.ask)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [tests, setTests] = useState<Record<string, TestState>>({})
  const [serverModels, setServerModels] = useState<string[] | null>(null)
  const [listing, setListing] = useState<{ running: boolean; message?: string; ok?: boolean }>({ running: false })

  const saveModels = (models: ModelConfig[]) => update({ providers: [{ id: p.id, models }] })

  const toggleCap = (m: ModelConfig, key: MediaInput, value: boolean) =>
    void saveModels(p.models.map((x) => (x.id === m.id ? { ...x, capabilities: { ...x.capabilities, [key]: value } } : x)))

  const onSave = async (m: ModelConfig) => {
    if (!editing) return
    let next: ModelConfig[]
    if (editing.mode === 'edit') next = p.models.map((x) => (x.id === editing.originalId ? m : x))
    else next = [...p.models, m]
    const renamedDefault = editing.mode === 'edit' && p.model === editing.originalId && m.id !== editing.originalId
    const ok = await update({ providers: [{ id: p.id, models: next, ...(renamedDefault ? { model: m.id } : {}) }] })
    if (ok) {
      const old = editing.originalId
      setEditing(null)
      if (old && old !== m.id) {
        setTests((t) => {
          const rest = { ...t }
          delete rest[old]
          return rest
        })
      }
    }
  }

  const remove = async (m: ModelConfig) => {
    const inUse = chatModelId === m.id
    const ok = await ask({
      title: 'Quitar modelo',
      message: `¿Quitar «${modelLabel(m)}» de ${p.label}?${inUse ? ' Es el modelo que usa el chat: pasará a usarse el siguiente de la lista.' : ''}`,
      okLabel: 'Quitar',
      danger: true,
    })
    if (ok) void saveModels(p.models.filter((x) => x.id !== m.id))
  }

  const runTest = async (m: ModelConfig, kind: ModelTestKind) => {
    setTests((t) => ({ ...t, [m.id]: { kind, running: true } }))
    let result: ProviderTestResult
    try {
      result = await cima.ai.testModel(p.id, m.id, kind)
    } catch (e) {
      result = { ok: false, message: errorText(e) }
    }
    setTests((t) => ({ ...t, [m.id]: { kind, running: false, result } }))
  }

  const listServer = async () => {
    setListing({ running: true })
    try {
      const r = await cima.ai.listModels(p.id)
      setServerModels(r.ok ? r.models : null)
      const missing = r.models.filter((s) => !p.models.some((m) => m.id === s)).length
      setListing({ running: false, ok: r.ok, message: r.ok && r.models.length ? `${r.message} ${missing} sin añadir: elígelos en el campo «Modelo (API)».` : r.message })
      if (r.ok && r.models.length && !editing) setEditing({ mode: 'new', draft: EMPTY_MODEL })
    } catch (e) {
      setListing({ running: false, ok: false, message: errorText(e) })
    }
  }

  return (
    <div className="mp-models">
      {p.models.length === 0 && !editing ? (
        <div className="mp-models-empty">
          <Icon name="brain" size={18} />
          <div>
            <strong>Este proveedor aún no tiene modelos.</strong>
            <p className="muted small">
              Añade el nombre exacto de cada modelo que quieras usar (p. ej. <code>gpt-4.1-mini</code>) o consulta la lista del servidor, e indica
              si acepta imágenes o vídeo.
            </p>
          </div>
        </div>
      ) : (
        p.models.length > 0 && (
          <div className="mp-table" role="table" aria-label={`Modelos de ${p.label}`}>
            <div className="mp-row mp-row-head" role="row">
              <span role="columnheader" aria-label="En uso" />
              <span role="columnheader">Modelo</span>
              <span role="columnheader">Entradas</span>
              <span role="columnheader" className="mp-actions-head">
                Acciones
              </span>
            </div>
            {p.models.map((m) => {
              const inUse = chatModelId === m.id
              const t = tests[m.id]
              return (
                <div key={m.id} className={`mp-row-wrap${inUse ? ' in-use' : ''}`} role="rowgroup">
                  <div className="mp-row" role="row">
                    <span role="cell">
                      <button
                        className={`mp-star${inUse ? ' on' : ''}`}
                        aria-pressed={inUse}
                        aria-label={inUse ? `${modelLabel(m)}: en uso en el chat` : `Usar ${modelLabel(m)} en el chat`}
                        data-tip={inUse ? 'Modelo en uso en el chat (predeterminado)' : 'Usar este modelo en el chat (predeterminado)'}
                        onClick={() => !inUse && void selectModel(p.id, m.id)}
                      >
                        <Icon name="star" size={14} />
                      </button>
                    </span>
                    <span role="cell" className="mp-name">
                      <span className="mp-name-main">
                        <span className="ellipsis">{modelLabel(m)}</span>
                        {inUse && <span className="tag tag-accent">en uso</span>}
                        {m.reasoning && (
                          <span className="tag" data-tip="Se envía el esfuerzo de razonamiento (reasoning_effort)">
                            razonamiento
                          </span>
                        )}
                      </span>
                      {(m.label || m.notes) && (
                        <span className="mp-name-sub ellipsis">
                          {m.label && <span className="mono">{m.id}</span>}
                          {m.label && m.notes && ' · '}
                          {m.notes && <span title={m.notes}>{m.notes}</span>}
                        </span>
                      )}
                    </span>
                    <span role="cell">
                      <CapBadges caps={m.capabilities} onToggle={(k, v) => toggleCap(m, k, v)} />
                    </span>
                    <span role="cell" className="mp-actions">
                      <button
                        className="icon-btn ghost sm"
                        aria-label={`Probar ${modelLabel(m)}`}
                        data-tip="Probar el modelo (petición corta de texto)"
                        disabled={t?.running}
                        onClick={() => void runTest(m, 'text')}
                      >
                        {t?.running && t.kind === 'text' ? <span className="spinner sm" /> : <Icon name="plug" size={14} />}
                      </button>
                      <button
                        className="icon-btn ghost sm"
                        aria-label={`Probar ${modelLabel(m)} con una imagen`}
                        data-tip={m.capabilities.images ? 'Probar con una imagen pequeña (comprueba que la ve)' : 'Marca «Imágenes» para probarlo con una imagen'}
                        disabled={t?.running || !m.capabilities.images}
                        onClick={() => void runTest(m, 'image')}
                      >
                        {t?.running && t.kind === 'image' ? <span className="spinner sm" /> : <Icon name="image" size={14} />}
                      </button>
                      <button
                        className="icon-btn ghost sm"
                        aria-label={`Editar ${modelLabel(m)}`}
                        data-tip="Editar"
                        onClick={() => setEditing({ mode: 'edit', originalId: m.id, draft: structuredClone(m) })}
                      >
                        <Icon name="pencil" size={14} />
                      </button>
                      <button
                        className="icon-btn ghost sm"
                        aria-label={`Duplicar ${modelLabel(m)}`}
                        data-tip="Duplicar (mismas entradas y opciones)"
                        onClick={() =>
                          setEditing({
                            mode: 'new',
                            draft: { ...structuredClone(m), id: uniqueId(p, `${m.id}-copia`), ...(m.label ? { label: `${m.label} (copia)` } : {}) },
                          })
                        }
                      >
                        <Icon name="copy" size={14} />
                      </button>
                      <button className="icon-btn ghost sm danger" aria-label={`Quitar ${modelLabel(m)}`} data-tip="Quitar" onClick={() => void remove(m)}>
                        <Icon name="trash" size={14} />
                      </button>
                    </span>
                  </div>
                  {t?.result && !t.running && <TestResult r={t.result} />}
                  {editing?.mode === 'edit' && editing.originalId === m.id && (
                    <ModelEditor p={p} editing={editing} serverModels={serverModels} onSave={(x) => void onSave(x)} onCancel={() => setEditing(null)} />
                  )}
                </div>
              )
            })}
          </div>
        )
      )}
      {editing?.mode === 'new' && (
        <ModelEditor
          key={editing.draft.id || 'new'}
          p={p}
          editing={editing}
          serverModels={serverModels}
          onSave={(x) => void onSave(x)}
          onCancel={() => setEditing(null)}
        />
      )}
      <div className="mp-models-foot">
        <button className="btn btn-sm" disabled={editing?.mode === 'new'} onClick={() => setEditing({ mode: 'new', draft: EMPTY_MODEL })}>
          <Icon name="plus" size={13} /> Añadir modelo
        </button>
        <button className="btn btn-sm ghost" disabled={listing.running} onClick={() => void listServer()}>
          {listing.running ? <span className="spinner sm" /> : <Icon name="list" size={13} />} Consultar modelos del servidor
        </button>
        {listing.message && <span className={`small ${listing.ok ? 'muted' : 'text-error'}`}>{listing.message}</span>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Connection settings of a provider
// ---------------------------------------------------------------------------

function ConnectionForm({ p }: { p: ProviderConfig }) {
  const update = useSettings((s) => s.update)
  const setApiKey = useSettings((s) => s.setApiKey)
  const ask = useUi((s) => s.ask)
  const [key, setKey] = useState('')
  const [test, setTest] = useState<ProviderTestResult | null>(null)
  const [testing, setTesting] = useState(false)
  const patch = (x: Partial<ProviderConfig>) => void update({ providers: [{ id: p.id, ...x }] })
  const urlOk = validUrl(p.baseURL)

  const saveKey = async () => {
    if (!key.trim()) return
    if (await setApiKey(p.id, key.trim())) setKey('')
  }
  const runTest = async () => {
    setTesting(true)
    setTest(null)
    try {
      setTest(await cima.ai.testProvider(p.id))
    } catch (e) {
      setTest({ ok: false, message: errorText(e) })
    } finally {
      setTesting(false)
    }
  }
  const remove = async () => {
    const n = p.models.length
    if (
      await ask({
        title: 'Eliminar proveedor',
        message: `¿Eliminar «${p.label}»${n ? ` y sus ${n} modelo${n === 1 ? '' : 's'}` : ''}? También se borra su clave API guardada.`,
        okLabel: 'Eliminar',
        danger: true,
      })
    )
      void update({ removeProviders: [p.id] })
  }

  return (
    <div className="mp-conn form-grid">
      <label>Nombre</label>
      <LazyInput value={p.label} ariaLabel="Nombre del proveedor" onCommit={(v) => v && patch({ label: v })} />
      <label>URL base</label>
      <div className="mp-field">
        <LazyInput
          value={p.baseURL ?? ''}
          placeholder={DEFAULT_BASE_URL}
          ariaLabel="URL base"
          invalid={!urlOk}
          onCommit={(v) => patch({ baseURL: v || undefined })}
        />
        <span className={`mp-field-msg${urlOk ? '' : ' err'}`}>
          {urlOk
            ? 'Endpoint compatible con OpenAI (termina normalmente en /v1).'
            : 'Escribe una URL http(s) válida, p. ej. https://api.openai.com/v1 o http://localhost:11434/v1.'}
        </span>
      </div>
      <label>Clave API</label>
      <div className="mp-field">
        <div className="row">
          <input
            type="password"
            value={key}
            autoComplete="off"
            aria-label="Clave API"
            placeholder={p.hasApiKey ? 'guardada ✓ — escribe para reemplazarla' : p.requiresApiKey ? 'Pega aquí la clave API' : 'Opcional'}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void saveKey()}
          />
          <button className="btn btn-sm btn-primary" disabled={!key.trim()} onClick={() => void saveKey()}>
            Guardar
          </button>
          {p.hasApiKey && (
            <button className="btn btn-sm ghost" data-tip="Borrar la clave guardada" aria-label="Borrar clave" onClick={() => void setApiKey(p.id, null)}>
              <Icon name="trash" size={13} />
            </button>
          )}
        </div>
        <label className="check">
          <input type="checkbox" checked={p.requiresApiKey} onChange={(e) => patch({ requiresApiKey: e.target.checked })} /> Requiere clave API
          <span className="muted small">(desmárcalo para servidores locales sin clave)</span>
        </label>
      </div>
      <label>Proxy</label>
      <LazyInput value={p.proxy ?? ''} ariaLabel="Proxy" placeholder="http://usuario:clave@proxy:3128 (opcional)" onCommit={(v) => patch({ proxy: v || undefined })} />
      <label>Certificado CA</label>
      <LazyInput
        value={p.caCertificate ?? ''}
        ariaLabel="Certificado CA"
        placeholder="Ruta a un .pem/.crt para validar el TLS (opcional)"
        onCommit={(v) => patch({ caCertificate: v || undefined })}
      />
      <label>Estado</label>
      <label className="check">
        <input type="checkbox" checked={p.enabled} onChange={(e) => patch({ enabled: e.target.checked })} /> Habilitado
        <span className="muted small">(sus modelos aparecen en el selector del chat)</span>
      </label>
      <label />
      <div className="mp-field">
        <div className="row">
          <button className="btn btn-sm" disabled={testing} onClick={() => void runTest()}>
            {testing ? <span className="spinner sm" /> : <Icon name="plug" size={14} />} Probar conexión
          </button>
          <span className="muted small">{p.model ? `con ${p.model}` : 'lista los modelos del servidor'}</span>
          <div className="spacer" />
          <button className="btn btn-sm ghost danger" onClick={() => void remove()}>
            <Icon name="trash" size={13} /> Eliminar proveedor
          </button>
        </div>
        {test && <TestResult r={test} />}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Provider card and panel
// ---------------------------------------------------------------------------

function ProviderCard({ p, active, expanded, onToggle }: { p: ProviderConfig; active: boolean; expanded: boolean; onToggle: () => void }) {
  const [tab, setTab] = useState<'models' | 'connection'>(p.models.length || p.hasApiKey ? 'models' : 'connection')
  const issues: string[] = []
  if (!validUrl(p.baseURL)) issues.push('URL no válida')
  if (p.requiresApiKey && !p.hasApiKey) issues.push('sin clave')
  if (!p.models.length) issues.push('sin modelos')
  const n = p.models.length
  return (
    <section className={`mp-card${active ? ' active' : ''}${p.enabled ? '' : ' disabled'}${expanded ? ' open' : ''}`} aria-label={p.label}>
      <div
        className="mp-card-head"
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onToggle()
          }
        }}
      >
        <Icon name={expanded ? 'chevronDown' : 'chevron'} size={12} />
        <Icon name="server" size={15} className="mp-card-icon" />
        <div className="mp-card-title">
          <strong className="ellipsis">{p.label}</strong>
          <span className="mono muted ellipsis">{hostOf(p.baseURL) || 'sin URL'}</span>
        </div>
        <div className="spacer" />
        {active && <span className="tag tag-accent">en uso</span>}
        {!p.enabled && <span className="tag">desactivado</span>}
        <span className="tag">
          {n} modelo{n === 1 ? '' : 's'}
        </span>
        {issues.length > 0 ? (
          <span className="key-missing">{issues.join(' · ')}</span>
        ) : p.hasApiKey ? (
          <span className="key-ok">
            <Icon name="check" size={12} /> clave guardada
          </span>
        ) : (
          <span className="muted small">sin clave necesaria</span>
        )}
      </div>
      {expanded && (
        <div className="mp-card-body">
          <div className="seg mp-tabs" role="tablist" aria-label={`Secciones de ${p.label}`}>
            <button role="tab" aria-selected={tab === 'models'} className={tab === 'models' ? 'on' : ''} onClick={() => setTab('models')}>
              <Icon name="brain" size={13} /> Modelos ({n})
            </button>
            <button role="tab" aria-selected={tab === 'connection'} className={tab === 'connection' ? 'on' : ''} onClick={() => setTab('connection')}>
              <Icon name="plug" size={13} /> Conexión
            </button>
          </div>
          {tab === 'models' ? <ModelTable p={p} chatModelId={active ? p.model : null} /> : <ConnectionForm p={p} />}
        </div>
      )}
    </section>
  )
}

export function ModelsPanel() {
  const settings = useSettings((s) => s.settings)
  const update = useSettings((s) => s.update)
  const [expanded, setExpanded] = useState<string | null>(() => settings.activeProviderId || settings.providers[0]?.id || null)
  const { provider, model, capabilities } = activeModel(settings)

  const addProvider = async () => {
    const id = `custom-${Date.now().toString(36)}`
    const n = settings.providers.length + 1
    const ok = await update({
      providers: [{ id, label: n > 1 ? `Proveedor OpenAI ${n}` : 'Proveedor OpenAI', baseURL: DEFAULT_BASE_URL, requiresApiKey: true, enabled: true, models: [], model: '' }],
    })
    if (ok) setExpanded(id)
  }

  return (
    <div className="mp">
      <div className="mp-top">
        <p className="muted small">
          Cada proveedor es un servidor compatible con la API de OpenAI (OpenAI, una pasarela corporativa, un servidor local…). Añade sus modelos e
          indica qué aceptan además de texto: CIMA solo les envía imágenes o vídeo si están marcados. Las claves API se guardan cifradas en este equipo
          y nunca se muestran.
        </p>
        <button className="btn btn-sm btn-primary" onClick={() => void addProvider()}>
          <Icon name="plus" size={13} /> Añadir proveedor
        </button>
      </div>
      {provider && model && (
        <div className="mp-current">
          <Icon name="star" size={13} />
          <span>
            En uso en el chat: <strong>{modelLabel(model)}</strong> <span className="muted">· {provider.label}</span>
          </span>
          <CapIcons caps={capabilities} />
        </div>
      )}
      {settings.providers.length === 0 ? (
        <div className="mp-empty">
          <Icon name="server" size={28} />
          <strong>Aún no hay ningún proveedor de IA</strong>
          <p className="muted small">
            Añade un proveedor compatible con OpenAI con su URL base y su clave API, y después los modelos que quieras usar en el chat.
          </p>
          <button className="btn btn-sm btn-primary" onClick={() => void addProvider()}>
            <Icon name="plus" size={13} /> Añadir proveedor
          </button>
        </div>
      ) : (
        settings.providers.map((p) => (
          <ProviderCard
            key={p.id}
            p={p}
            active={p.id === settings.activeProviderId}
            expanded={expanded === p.id}
            onToggle={() => setExpanded(expanded === p.id ? null : p.id)}
          />
        ))
      )}
    </div>
  )
}
