import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { CatiaParameterInfo, CatiaScriptOptions } from '@shared/catia/types'
import { useReference } from '../store/reference'
import type { CatiaStartModel } from '@shared/catia/types'
import { resolveModelParameters } from '@shared/model/evaluate'
import { allowedStartModels, isSheetMetalModel, sheetMetalStartModelProblem } from '@shared/catia/sheet-metal'
import { isCimaInternalParam, useCatia } from '../store/catia'
import { useModel } from '../store/model'
import { useSettings } from '../store/settings'
import { toast, useUi } from '../store/ui'
import { cima } from '../lib/bridge'
import { catiaOptions, exportAs } from '../lib/actions'
import { errorText } from '../lib/labels'
import { fmt } from '../lib/params'
import { Icon } from './Icon'
import { Modal } from './Modal'
import { Section } from './Section'

const NOT_RUNNING = 'CATIA no está activo: abre CATIA y pulsa Actualizar'

function StatusCard() {
  const status = useCatia((s) => s.status)
  const checking = useCatia((s) => s.checking)
  const statusError = useCatia((s) => s.statusError)
  const refresh = useCatia((s) => s.refresh)

  let tone = 'muted'
  let title = 'Comprobando CATIA…'
  let hint: string | null = null
  if (statusError) {
    tone = 'error'
    title = 'No se pudo comprobar CATIA'
    hint = statusError
  } else if (status) {
    if (!status.platformSupported) {
      tone = 'warn'
      title = 'Plataforma no compatible'
      hint = 'La conexión con CATIA solo funciona en Windows. Puedes exportar la macro y ejecutarla en un equipo con CATIA.'
    } else if (status.running) {
      tone = 'ok'
      title = `Conectado a ${status.target === '3dx' ? '3DEXPERIENCE' : 'CATIA V5'}`
      hint = status.version ?? null
    } else {
      tone = 'warn'
      title = 'CATIA no detectado'
      hint = 'Abre CATIA V5 o 3DEXPERIENCE y pulsa Actualizar. CIMA trabaja siempre sobre la sesión abierta.'
    }
    if (status.platformSupported && !status.cscriptAvailable) hint = `${hint ? `${hint} · ` : ''}cscript.exe no disponible.`
    if (status.error && !status.running) hint = `${hint ? `${hint} · ` : ''}${status.error}`
  }
  return (
    <div className={`status-card tone-${tone}`}>
      <span className={`dot dot-${tone}`} />
      <div className="status-main">
        <div className="status-title">{title}</div>
        {hint && <div className="muted small wrap-anywhere">{hint}</div>}
        {status?.activeDocument && (
          <div className="small wrap-anywhere">
            Documento activo: <strong>{status.activeDocument.name}</strong> <span className="muted">({status.activeDocument.type})</span>
          </div>
        )}
        {status?.running && (status.docPath || status.program || status.user || status.host) && (
          <div className="small muted catia-session-info">
            {status.docPath && (
              <div className="ellipsis" title={status.docPath}>
                {status.docPath}
              </div>
            )}
            {(status.program || status.department || status.user || status.host) && (
              <div className="wrap-anywhere">
                {status.program && (
                  <>
                    Programa: <strong>{status.program}</strong>
                  </>
                )}
                {status.department && <> · {status.department}</>}
                {(status.user || status.host) && (
                  <>
                    {' '}
                    · {status.user ?? '—'}@{status.host ?? '—'}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      <button className="icon-btn ghost" onClick={() => void refresh()} disabled={checking} data-tip="Actualizar estado" data-tip-pos="bottom-end" aria-label="Actualizar estado">
        <Icon name="refresh" className={checking ? 'spin' : ''} />
      </button>
    </div>
  )
}

function Options() {
  const c = useSettings((s) => s.settings.catia)
  const update = useSettings((s) => s.update)
  const set = (patch: Partial<typeof c>) => void update({ catia: patch })
  const chooseDir = async () => {
    try {
      const d = await cima.settings.chooseDirectory('Carpeta de guardado de CATIA')
      if (d) set({ saveDirectory: d })
    } catch (e) {
      toast('error', errorText(e))
    }
  }
  return (
    <div className="form-grid">
      <label>Destino</label>
      <select value={c.target} onChange={(e) => set({ target: e.target.value as typeof c.target })}>
        <option value="auto">Automático (detectar)</option>
        <option value="v5">CATIA V5</option>
        <option value="3dx">3DEXPERIENCE</option>
      </select>
      <div className="form-span checks">
        <label className="check">
          <input type="checkbox" checked={c.createParameters} onChange={(e) => set({ createParameters: e.target.checked })} />
          Crear parámetros de usuario
        </label>
        <label className={`check ${!c.createParameters ? 'disabled' : ''}`}>
          <input
            type="checkbox"
            disabled={!c.createParameters}
            checked={c.createFormulas && c.createParameters}
            onChange={(e) => set({ createFormulas: e.target.checked })}
          />
          Fórmulas (cotas ligadas a parámetros)
        </label>
        <label className="check">
          <input type="checkbox" checked={c.applyColors} onChange={(e) => set({ applyColors: e.target.checked })} />
          Aplicar colores
        </label>
      </div>
      <label>Guardar en</label>
      <div className="dir-picker">
        <span className={`dir-path ${c.saveDirectory ? 'rtl' : 'muted'}`} title={c.saveDirectory}>
          {c.saveDirectory || 'Sin guardar (solo crear en CATIA)'}
        </span>
        <button className="btn btn-sm" onClick={() => void chooseDir()} aria-label="Elegir carpeta">
          <Icon name="folder" size={14} />
        </button>
        {c.saveDirectory && (
          <button className="btn btn-sm ghost" onClick={() => set({ saveDirectory: '' })} title="No guardar">
            <Icon name="close" size={12} />
          </button>
        )}
      </div>
      <div className="form-span checks">
        <label className={`check ${!c.saveDirectory ? 'disabled' : ''}`}>
          <input type="checkbox" disabled={!c.saveDirectory} checked={c.exportStep} onChange={(e) => set({ exportStep: e.target.checked })} />
          Exportar también STEP (V5)
        </label>
      </div>
    </div>
  )
}

function StartModelSelect() {
  const model = useModel((s) => s.model)
  const kind = model?.kind ?? 'part'
  const program = useCatia((s) => s.status?.program ?? null)
  const status = useCatia((s) => s.status)
  const startModel = useCatia((s) => s.startModel)
  const setStartModel = useCatia((s) => s.setStartModel)
  const startModelName = useCatia((s) => s.startModelName)
  const setStartModelName = useCatia((s) => s.setStartModelName)
  const [catalog, setCatalog] = useState<{ models: CatiaStartModel[]; error?: string } | null>(null)

  useEffect(() => {
    if (!status?.running) return
    let alive = true
    const release = /R(\d+)/i.exec(status.version ?? '')?.[1] ?? null
    cima.catia
      .listStartModels(program, release)
      .then((c) => alive && setCatalog(c))
      .catch(() => alive && setCatalog({ models: [] }))
    return () => {
      alive = false
    }
  }, [status?.running, status?.version, program])

  const sheetMetal = !!model && isSheetMetalModel(model)
  const wanted = kind === 'assembly' ? 'product' : 'part'
  const models = useMemo(
    () => allowedStartModels(model, (catalog?.models ?? []).filter((m) => m.type === wanted)),
    [model, catalog, wanted],
  )
  const valid = startModel && models.some((m) => m.path === startModel) ? startModel : null
  const type = startModel && /\.catproduct$/i.test(startModel) ? 'product' : startModel ? 'part' : null

  // Sheet metal: only ASD start models are allowed; pick the first one (or none) automatically.
  useEffect(() => {
    if (!sheetMetal || !catalog) return
    if (startModel && models.some((m) => m.path === startModel)) return
    setStartModel(models[0]?.path ?? null)
  }, [sheetMetal, catalog, models, startModel, setStartModel])

  return (
    <Section title="Modelo de inicio" defaultOpen={sheetMetal}>
      <div className="form-grid">
        <label>{wanted === 'product' ? 'Plantilla CATProduct' : 'Plantilla CATPart'}</label>
        <select value={valid ?? ''} onChange={(e) => setStartModel(e.target.value || null)} disabled={models.length === 0} title={startModel ?? ''}>
          <option value="">{models.length === 0 ? 'Sin plantillas disponibles' : 'Ninguno (documento vacío)'}</option>
          {models.map((m) => (
            <option key={m.path} value={m.path}>
              {m.name}
            </option>
          ))}
        </select>
        {sheetMetal && (
          <p className="hint-chip form-span">
            <Icon name="layers" size={12} /> Pieza de chapa: solo modelos de inicio ASD (Aerospace Sheet Metal)
          </p>
        )}
        {catalog && models.length === 0 && (
          <p className="muted small form-span">
            {catalog.error ??
              (sheetMetal
                ? 'No hay modelos de inicio ASD en la carpeta de modelos de tu programa.'
                : `Sin plantillas en la carpeta de modelos de ${program ?? 'tu programa'} (o CATIA no está conectado).`)}
          </p>
        )}
        {startModel && (
          <>
            <label>Nombre del {kind === 'assembly' ? 'Product' : 'Part'}</label>
            <input
              type="text"
              value={startModelName}
              onChange={(e) => setStartModelName(e.target.value)}
              placeholder={`${type === 'product' ? 'Product' : 'Part'} (vacío = nombre del modelo CIMA)`}
              spellCheck={false}
            />
            <p className="muted small form-span">
              Se usa como PartNumber del {type === 'product' ? 'CATProduct' : 'CATPart'} en CATIA y como nombre de archivo al guardar.
            </p>
          </>
        )}
      </div>
    </Section>
  )
}

function ScriptModal({ onClose }: { onClose: () => void }) {
  const model = useModel((s) => s.model)
  const overrides = useModel((s) => s.overrides)
  const settings = useSettings((s) => s.settings)
  const status = useCatia((s) => s.status)
  const startModel = useCatia((s) => s.startModel)
  const startModelName = useCatia((s) => s.startModelName)
  const [flavor, setFlavor] = useState<CatiaScriptOptions['flavor']>('vbs')
  const [script, setScript] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!model) return
    let alive = true
    setError(null)
    cima.catia
      .generateScript({ model, overrides, options: catiaOptions(settings, status, flavor, startModel, startModelName) })
      .then((s) => alive && setScript(s))
      .catch((e) => alive && setError(errorText(e)))
    return () => {
      alive = false
    }
  }, [model, overrides, settings, status, flavor, startModel, startModelName])
  return (
    <Modal
      title="Script de CATIA"
      wide
      onClose={onClose}
      footer={
        <>
          <div className="seg">
            <button className={flavor === 'vbs' ? 'on' : ''} onClick={() => setFlavor('vbs')}>
              VBScript (.vbs)
            </button>
            <button className={flavor === 'catscript' ? 'on' : ''} onClick={() => setFlavor('catscript')}>
              Macro CATIA (.catvbs)
            </button>
          </div>
          <div className="spacer" />
          <span className="muted small">{script ? `${script.split('\n').length} líneas` : ''}</span>
          <button
            className="btn"
            disabled={!script}
            onClick={() =>
              void navigator.clipboard.writeText(script).then(
                () => toast('success', 'Script copiado.'),
                () => toast('error', 'No se pudo copiar.'),
              )
            }
          >
            <Icon name="copy" size={14} /> Copiar
          </button>
        </>
      }
    >
      {error ? <div className="inline-error">{error}</div> : <pre className="script-view mono">{script || 'Generando…'}</pre>}
    </Modal>
  )
}

/** Collapsible folder inside a section (closed by default). */
function Folder({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  if (!count) return null
  return (
    <div className={`folder ${open ? 'open' : ''}`}>
      <button className="folder-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon name={open ? 'chevronDown' : 'chevron'} size={11} />
        <Icon name="folder" size={12} />
        <span className="ellipsis">{title}</span>
        <span className="count">{count}</span>
      </button>
      {open && <div className="folder-body">{children}</div>}
    </div>
  )
}

function ParamTable({ params, matches }: { params: CatiaParameterInfo[]; matches?: Map<string, number> }) {
  return (
    <div className="param-table-wrap">
      <table className="param-table">
        <thead>
          <tr>
            <th>Parámetro</th>
            <th>CATIA</th>
            {matches && <th>CIMA</th>}
          </tr>
        </thead>
        <tbody>
          {params.map((p) => {
            const v = matches?.get(p.name)
            const differs = v !== undefined && (p.numeric === undefined || Math.abs(p.numeric - v) > 1e-9)
            const short = p.name.split(/[\\/]/).pop() ?? p.name
            return (
              <tr key={p.name} className={v !== undefined ? (differs ? 'differs' : 'match') : ''}>
                <td className="mono ellipsis" title={p.name}>
                  {short}
                </td>
                <td className="mono ellipsis" title={p.value}>
                  {p.value}
                </td>
                {matches && <td className="mono">{v !== undefined ? fmt(v) : ''}</td>}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function splitParams(params: CatiaParameterInfo[]) {
  const user: CatiaParameterInfo[] = []
  const internal: CatiaParameterInfo[] = []
  const cimaData: CatiaParameterInfo[] = []
  for (const p of params) {
    if (isCimaInternalParam(p.name)) cimaData.push(p)
    else if (p.userParameter) user.push(p)
    else internal.push(p)
  }
  return { user, internal, cimaData }
}

function Inspector({ running }: { running: boolean }) {
  const model = useModel((s) => s.model)
  const overrides = useModel((s) => s.overrides)
  const inspection = useCatia((s) => s.inspection)
  const inspecting = useCatia((s) => s.inspecting)
  const inspect = useCatia((s) => s.inspect)
  const sendValues = useCatia((s) => s.sendValues)

  const matches = useMemo(() => {
    if (!inspection?.ok || !model) return new Map<string, number>()
    const res = resolveModelParameters(model, overrides)
    const byName = new Map<string, number>()
    for (const p of res.params) if (!p.derived && !byName.has(p.name)) byName.set(p.name, p.value)
    const out = new Map<string, number>()
    for (const cp of inspection.parameters) {
      if (isCimaInternalParam(cp.name)) continue
      const short = cp.name.split(/[\\/]/).pop() ?? cp.name
      const v = byName.get(short)
      if (v !== undefined && cp.numeric !== undefined) out.set(cp.name, v)
    }
    return out
  }, [inspection, model, overrides])

  const groups = useMemo(() => splitParams(inspection?.ok ? inspection.parameters : []), [inspection])
  const diffs = [...matches].filter(([name, v]) => {
    const cp = inspection?.parameters.find((p) => p.name === name)
    return cp?.numeric === undefined || Math.abs(cp.numeric - v) > 1e-9
  })

  return (
    <Section title="Documento activo" count={inspection?.ok ? groups.user.length : undefined} defaultOpen={false}>
      <div className="btn-row">
        <button className="btn btn-sm" onClick={() => void inspect()} disabled={inspecting || !running} title={running ? '' : NOT_RUNNING}>
          <Icon name="refresh" size={13} className={inspecting ? 'spin' : ''} /> Leer documento activo
        </button>
      </div>
      {inspection && !inspection.ok && <div className="inline-error">{inspection.error ?? 'No se pudo leer el documento.'}</div>}
      {inspection?.ok && (
        <>
          <div className="small wrap-anywhere">
            <strong>{inspection.documentName}</strong> <span className="muted">{inspection.documentType}</span> · {groups.user.length} parámetros de
            usuario
          </div>
          {groups.user.length ? (
            <ParamTable params={groups.user} matches={matches} />
          ) : (
            <div className="muted small">El documento no tiene parámetros de usuario.</div>
          )}
          <Folder title="Parámetros internos" count={groups.internal.length}>
            <ParamTable params={groups.internal} matches={matches} />
          </Folder>
          <Folder title="Datos CIMA" count={groups.cimaData.length}>
            <ParamTable params={groups.cimaData} />
          </Folder>
          <div className="btn-row">
            <button
              className="btn btn-sm btn-primary"
              disabled={!diffs.length || !running}
              onClick={() => void sendValues(diffs.map(([name, value]) => ({ name, value })))}
              title="Envía a CATIA los valores de los parámetros con el mismo nombre"
            >
              <Icon name="send" size={14} /> Enviar valores ({diffs.length})
            </button>
          </div>
        </>
      )}
    </Section>
  )
}

function ImportResultView() {
  const r = useCatia((s) => s.importResult)
  if (!r) return null
  if (!r.ok) return <div className="inline-error">{r.error ?? 'No se pudo importar el documento.'}</div>
  const user = r.parameters.filter((p) => !isCimaInternalParam(p.name))
  return (
    <div className={`import-result ${r.cimaOrigin ? 'ok' : 'warn'}`}>
      <div className="small wrap-anywhere">
        <Icon name={r.cimaOrigin ? 'check' : 'warn'} size={13} /> <strong>{r.documentName ?? 'Documento'}</strong>{' '}
        <span className="muted">{r.documentType}</span>
      </div>
      {!r.cimaOrigin && (
        <div className="small muted">
          Este documento no fue creado por CIMA: no se puede importar su geometría. Estos son sus parámetros de usuario.
        </div>
      )}
      {r.changedInCatia.length > 0 && (
        <div className="small wrap-anywhere">
          Cambiados a mano en CATIA: <span className="mono">{r.changedInCatia.join(', ')}</span>
        </div>
      )}
      {r.warnings.map((w, i) => (
        <div key={i} className="small warn-text wrap-anywhere">
          {w}
        </div>
      ))}
      {!r.cimaOrigin && user.length > 0 && <ParamTable params={user} />}
    </div>
  )
}

/** Reference geometry: existing part from CATIA (or a STEP file) to design new parts against it. */
function ReferenceSection({ running }: { running: boolean }) {
  const status = useCatia((s) => s.status)
  const ref = useReference((s) => s.ref)
  const visible = useReference((s) => s.visible)
  const loading = useReference((s) => s.loading)
  const load = useReference((s) => s.load)
  const clear = useReference((s) => s.clear)
  const setVisible = useReference((s) => s.setVisible)
  const is3dx = status?.target === '3dx'
  const catiaTip = !running
    ? NOT_RUNNING
    : is3dx
      ? '3DEXPERIENCE no permite exportar STEP por automatización: expórtalo desde CATIA y usa «Abrir STEP»'
      : 'Exporta el documento activo a %TEMP%\\cima\\<documento>.stp y lo muestra como referencia para diseñar piezas que encajen'
  const s = ref?.summary
  const fmt = (n: number) => String(Math.round(n * 10) / 10)
  return (
    <Section title="Geometría de referencia" count={ref ? 1 : undefined} defaultOpen={!!ref}>
      <p className="small muted">
        Trae una pieza existente para diseñar contra ella: se ve en el visor, el asistente conoce sus medidas, taladros y caras, y
        la auditoría avisa si lo nuevo choca con ella. No se modifica ni se envía a CATIA.
      </p>
      <div className="btn-row">
        <button className="btn btn-sm pill" disabled={!running || is3dx || !!loading} onClick={() => void load('catia')} data-tip={catiaTip}>
          {loading === 'catia' ? <span className="spinner sm" /> : <Icon name="download" size={13} />} Traer de CATIA
        </button>
        <button className="btn btn-sm pill" disabled={!!loading} onClick={() => void load('file')} data-tip="Abre un fichero STEP (.stp / .step) como referencia">
          {loading === 'file' ? <span className="spinner sm" /> : <Icon name="open" size={13} />} Abrir STEP…
        </button>
      </div>
      {ref && s && (
        <div className="ref-card">
          <div className="ref-head">
            <Icon name="layers" size={14} />
            <strong className="ellipsis" title={ref.name}>
              {ref.name}
            </strong>
            <span className="ref-source">{ref.source === 'catia' ? 'CATIA' : 'STEP'}</span>
          </div>
          <div className="small muted">
            {s.size.map(fmt).join(' × ')} mm · {s.holes.length} taladro{s.holes.length === 1 ? '' : 's'}
            {s.bosses.length > 0 ? ` · ${s.bosses.length} cilindro${s.bosses.length === 1 ? '' : 's'}` : ''} · {s.faces} caras
          </div>
          {ref.path && (
            <button className="link-btn small wrap-anywhere" onClick={() => void cima.app.showItemInFolder(ref.path!)} title="Mostrar en la carpeta">
              <Icon name="folder" size={12} /> {ref.path}
            </button>
          )}
          {s.holes.length > 0 && (
            <div className="ref-holes small">
              {Object.entries(
                s.holes.reduce<Record<string, number>>((acc, h) => {
                  const k = `Ø${fmt(h.diameter)}`
                  acc[k] = (acc[k] ?? 0) + 1
                  return acc
                }, {}),
              ).map(([d, n]) => (
                <span key={d} className="chip">
                  {n} × {d}
                </span>
              ))}
            </div>
          )}
          <div className="btn-row">
            <button className="btn btn-xs pill" onClick={() => setVisible(!visible)}>
              <Icon name={visible ? 'eyeOff' : 'eye'} size={12} /> {visible ? 'Ocultar' : 'Mostrar'}
            </button>
            <button className="btn btn-xs pill" onClick={() => void clear()}>
              <Icon name="trash" size={12} /> Quitar
            </button>
          </div>
        </div>
      )}
    </Section>
  )
}

export function CatiaTab() {
  const model = useModel((s) => s.model)
  const status = useCatia((s) => s.status)
  const jobId = useCatia((s) => s.jobId)
  const log = useCatia((s) => s.log)
  const result = useCatia((s) => s.result)
  const push = useCatia((s) => s.push)
  const cancel = useCatia((s) => s.cancel)
  const clearLog = useCatia((s) => s.clearLog)
  const refresh = useCatia((s) => s.refresh)
  const origin = useCatia((s) => s.origin)
  const importing = useCatia((s) => s.importing)
  const updating = useCatia((s) => s.updating)
  const importModel = useCatia((s) => s.importModel)
  const updateInCatia = useCatia((s) => s.updateInCatia)
  const startModel = useCatia((s) => s.startModel)
  const startModelName = useCatia((s) => s.startModelName)
  const settings = useSettings((s) => s.settings)
  const [showScript, setShowScript] = useState(false)

  useEffect(() => {
    if (!status) void refresh()
  }, [status, refresh])

  const running = !!status?.running
  const sheetProblem = useMemo(
    () => (model ? sheetMetalStartModelProblem(model, catiaOptions(settings, status, 'vbs', startModel, startModelName)) : null),
    [model, settings, status, startModel, startModelName],
  )
  const canPush = !!model && !jobId && running && !sheetProblem
  const isAssembly = model?.kind === 'assembly'
  const canUpdate = !!origin && !!model && !jobId && !updating && running && !isAssembly
  const failed = result?.features.filter((f) => f.status === 'error') ?? []

  return (
    <div className="catia-tab">
      <StatusCard />
      {!running && status && status.platformSupported && (
        <div className="catia-blocked">
          <Icon name="warn" size={13} /> {NOT_RUNNING}
        </div>
      )}
      <Section title="Opciones de envío">
        <Options />
      </Section>
      <StartModelSelect />

      {sheetProblem && (
        <div className="catia-blocked">
          <Icon name="warn" size={13} /> <span className="wrap-anywhere">{sheetProblem}</span>
        </div>
      )}
      <div className="push-row">
        {jobId ? (
          <>
            <button className="btn btn-big" disabled>
              <span className="spinner sm" /> Enviando a CATIA…
            </button>
            <button className="btn btn-danger" onClick={cancel}>
              <Icon name="stop" size={14} /> Cancelar
            </button>
          </>
        ) : (
          <button className="btn btn-big btn-primary" disabled={!canPush} onClick={() => void push()} title={!running ? NOT_RUNNING : (sheetProblem ?? '')}>
            <Icon name="bolt" /> Enviar a CATIA
          </button>
        )}
      </div>

      <div className="roundtrip">
        <div className="btn-row">
          <button
            className="btn btn-sm pill"
            disabled={!running || importing || !!jobId}
            onClick={() => void importModel()}
            data-tip={running ? 'Lee el documento activo de CATIA y lo carga como nueva versión' : NOT_RUNNING}
          >
            {importing ? <span className="spinner sm" /> : <Icon name="download" size={13} />} Importar a CIMA
          </button>
          {origin && (
            <button
              className="btn btn-sm pill btn-accent-outline"
              disabled={!canUpdate}
              onClick={() => void updateInCatia()}
              data-tip={
                isAssembly
                  ? 'Solo para piezas: en ensamblajes usa «Enviar a CATIA»'
                  : running
                    ? `Aplica los cambios en «${origin.documentName}»`
                    : NOT_RUNNING
              }
              data-tip-pos="bottom-end"
            >
              {updating ? <span className="spinner sm" /> : <Icon name="refresh" size={13} />} Actualizar en CATIA
            </button>
          )}
        </div>
        {origin && (
          <div className="small muted wrap-anywhere">
            Modelo importado de <strong>{origin.documentName}</strong>. Pide los cambios en el chat y pulsa «Actualizar en CATIA».
          </div>
        )}
        <ImportResultView />
      </div>

      <ReferenceSection running={running} />

      <div className="btn-row export-row">
        <button className="btn btn-sm pill" disabled={!model} onClick={() => setShowScript(true)}>
          <Icon name="code" size={13} /> Ver script
        </button>
        <button className="btn btn-sm pill" disabled={!model} onClick={() => void exportAs('catscript', settings, status)} data-tip="Macro para ejecutar dentro de CATIA">
          <Icon name="download" size={13} /> .catvbs
        </button>
        <button className="btn btn-sm pill" disabled={!model} onClick={() => void exportAs('vbs', settings, status)} data-tip="Script externo (cscript)">
          <Icon name="download" size={13} /> .vbs
        </button>
      </div>

      {(log.length > 0 || result) && (
        <Section
          title="Registro"
          count={log.length}
          actions={
            !jobId && (
              <button className="icon-btn ghost xs" onClick={clearLog} data-tip="Limpiar registro" data-tip-pos="bottom-end" aria-label="Limpiar registro">
                <Icon name="trash" size={12} />
              </button>
            )
          }
        >
          {result && (
            <div className={`result-summary ${result.ok ? 'ok' : 'error'}`}>
              <Icon name={result.ok ? 'check' : 'error'} />
              <div className="result-body">
                <strong>{result.ok ? 'Modelo creado en CATIA' : result.cancelled ? 'Cancelado' : 'Terminado con errores'}</strong>
                <div className="small muted">
                  {result.features.filter((f) => f.status === 'ok').length} operaciones correctas · {failed.length} con error ·{' '}
                  {(result.durationMs / 1000).toFixed(1)} s
                </div>
                {failed.map((f) => (
                  <div key={`${f.part}/${f.feature}`} className="small feat-error">
                    {f.part}/{f.feature}: {f.msg ?? 'error'}
                  </div>
                ))}
                {result.errors.map((e, i) => (
                  <div key={i} className="small feat-error">
                    {e}
                  </div>
                ))}
                {result.savedFiles.map((p) => (
                  <button key={p} className="link-btn small wrap-anywhere" onClick={() => void cima.app.showItemInFolder(p)}>
                    <Icon name="folder" size={12} /> {p}
                  </button>
                ))}
                {result.ok && model && (
                  <button className="link-btn small" onClick={() => useUi.getState().setRightTab('drawing')}>
                    <Icon name="sheet" size={12} /> Siguiente: plano 2D y anotaciones 3D →
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="log mono">
            {log.map((l) => (
              <div key={l.id} className={`log-line log-${l.level}`}>
                {l.text}
              </div>
            ))}
          </div>
        </Section>
      )}

      <Inspector running={running} />
      {showScript && <ScriptModal onClose={() => setShowScript(false)} />}
    </div>
  )
}
