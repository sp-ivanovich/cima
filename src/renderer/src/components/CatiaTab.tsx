/**
 * CATIA tab, top to bottom: the connection (session + active document and what it is), what is sent to
 * CATIA (a CIMA model as a new document, or changes to an existing part), what can be brought from CATIA
 * (a CIMA model to keep editing, or an existing part as STEP geometry) and the log of the last job.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { CatiaScriptOptions, CatiaStartModel, CatiaStatus } from '@shared/catia/types'
import { allowedStartModels, isSheetMetalModel, sheetMetalRoutes, sheetMetalStartModelProblem } from '@shared/catia/sheet-metal'
import { useReference } from '../store/reference'
import { useCatia } from '../store/catia'
import { useModel } from '../store/model'
import { useSettings } from '../store/settings'
import { toast, useUi } from '../store/ui'
import { cima } from '../lib/bridge'
import { catiaOptions, exportAs } from '../lib/actions'
import { errorText } from '../lib/labels'
import { Icon } from './Icon'
import { Modal } from './Modal'
import { Section } from './Section'
import '../styles/catia-tab.css'

const NOT_RUNNING = 'CATIA no está activo: abre CATIA y pulsa Actualizar'

type DocKind = 'cima' | 'edited' | 'part' | 'product' | 'cima-product' | 'drawing' | 'other'

/** What the active CATIA document is, for the user and for the actions offered. */
function docKind(doc: CatiaStatus['activeDocument']): DocKind {
  if (!doc) return 'other'
  const t = doc.type.toLowerCase()
  if (t.includes('drawing')) return 'drawing'
  if (t.includes('product')) return doc.cima === 'model' ? 'cima-product' : 'product'
  if (t.includes('part') || t.includes('shape')) return doc.cima === 'model' ? 'cima' : doc.cima === 'edit' ? 'edited' : 'part'
  return 'other'
}

const KIND_LABEL: Record<DocKind, string> = {
  cima: 'Modelo CIMA',
  'cima-product': 'Ensamblaje CIMA',
  edited: 'Pieza con cambios de CIMA',
  part: 'Pieza nativa',
  product: 'Producto',
  drawing: 'Plano',
  other: 'Documento',
}

// --------------------------------------------------------------------------- connection

function ConnectionCard() {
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
      title = status.target === '3dx' ? '3DEXPERIENCE conectado' : 'CATIA V5 conectado'
    } else {
      tone = 'warn'
      title = 'CATIA no detectado'
      hint = 'Abre CATIA V5 o 3DEXPERIENCE y pulsa Actualizar. CIMA trabaja siempre sobre la sesión abierta.'
    }
    if (status.platformSupported && !status.cscriptAvailable) hint = `${hint ? `${hint} · ` : ''}cscript.exe no disponible.`
    if (status.error && !status.running) hint = `${hint ? `${hint} · ` : ''}${status.error}`
  }
  const doc = status?.running ? status.activeDocument : undefined
  const kind = docKind(doc)
  const folder = status?.docPath
  const session: Array<[string, string]> = []
  if (status?.running) {
    if (status.program) session.push(['Programa', status.department ? `${status.program} · ${status.department}` : status.program])
    if (status.user || status.host) session.push(['Usuario', [status.user, status.host].filter(Boolean).join(' @ ')])
  }

  return (
    <div className={`conn-card tone-${tone}`} data-tour="catia-connection">
      <div className="conn-head">
        <span className={`dot dot-${tone}`} />
        <div className="conn-title">
          <strong>{title}</strong>
          {status?.running && status.version && <span className="conn-version">{status.version}</span>}
        </div>
        <button className="icon-btn ghost" onClick={() => void refresh()} disabled={checking} data-tip="Actualizar estado" data-tip-pos="bottom-end" aria-label="Actualizar estado">
          <Icon name="refresh" className={checking ? 'spin' : ''} />
        </button>
      </div>
      {hint && <div className="conn-hint small muted wrap-anywhere">{hint}</div>}
      {status?.running && (
        <div className="conn-doc">
          <div className="conn-label">Documento activo</div>
          {doc ? (
            <div className="conn-doc-row">
              <Icon name={kind === 'drawing' ? 'sheet' : kind === 'product' || kind === 'cima-product' ? 'layers' : 'cube'} size={14} />
              <span className="conn-doc-name ellipsis" title={folder ? `${folder}\\${doc.name}` : doc.name}>
                {doc.name}
              </span>
              <span className={`kind-chip kind-${kind}`}>{KIND_LABEL[kind]}</span>
            </div>
          ) : (
            <div className="small muted">Ningún documento abierto</div>
          )}
          {folder && (
            <div className="conn-path small muted ellipsis" title={folder}>
              {folder}
            </div>
          )}
        </div>
      )}
      {session.length > 0 && (
        <dl className="conn-session">
          {session.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd className="ellipsis" title={v}>
                {v}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

// --------------------------------------------------------------------------- sending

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
  const models = useMemo(() => allowedStartModels(model, (catalog?.models ?? []).filter((m) => m.type === wanted)), [model, catalog, wanted])
  const valid = startModel && models.some((m) => m.path === startModel) ? startModel : null
  const type = startModel && /\.catproduct$/i.test(startModel) ? 'product' : startModel ? 'part' : null

  // Sheet metal: only ASD start models are allowed; pick the first one (or none) automatically.
  useEffect(() => {
    if (!sheetMetal || !catalog) return
    if (startModel && models.some((m) => m.path === startModel)) return
    setStartModel(models[0]?.path ?? null)
  }, [sheetMetal, catalog, models, startModel, setStartModel])

  return (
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
          <p className="muted small form-span">Se usa como PartNumber del {type === 'product' ? 'CATProduct' : 'CATPart'} en CATIA y como nombre de archivo al guardar.</p>
        </>
      )}
    </div>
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

/**
 * How each sheet-metal part will be built in CATIA: Aerospace Sheet Metal features through the PowerCopy, or a Part
 * Design solid (and why), with a shortcut to the PowerCopy settings.
 */
function SheetMetalRouteInfo() {
  const model = useModel((s) => s.model)
  const settings = useSettings((s) => s.settings)
  const status = useCatia((s) => s.status)
  const startModel = useCatia((s) => s.startModel)
  const startModelName = useCatia((s) => s.startModelName)
  const routes = useMemo(
    () => (model ? sheetMetalRoutes(model, catiaOptions(settings, status, 'vbs', startModel, startModelName)) : []),
    [model, settings, status, startModel, startModelName],
  )
  if (!model || routes.length === 0) return null
  const configure = routes.some((r) => !r.route.native && r.route.reason.includes('Ajustes › CATIA'))
  return (
    <div className="sm-route">
      {routes.map(({ part, route }) => (
        <div key={part.id} className={`sm-route-row ${route.native ? 'native' : 'solid'}`}>
          <Icon name={route.native ? 'check' : 'layers'} size={12} />
          <span className="wrap-anywhere">
            {model.parts.length > 1 ? <strong>{part.name}: </strong> : null}
            {route.reason}
          </span>
        </div>
      ))}
      {configure && (
        <button className="link-btn small" onClick={() => useUi.getState().setSettingsOpen(true, 'catia')}>
          <Icon name="gear" size={12} /> Configurar las PowerCopies de chapa
        </button>
      )}
    </div>
  )
}

/** Banner that says what kind of work is going to CATIA. */
function ModeBanner({ icon, title, children, tone }: { icon: Parameters<typeof Icon>[0]['name']; title: string; children: ReactNode; tone: 'cima' | 'native' }) {
  return (
    <div className={`mode-banner mode-${tone}`}>
      <Icon name={icon} size={15} />
      <div className="mode-body">
        <strong>{title}</strong>
        <div className="small">{children}</div>
      </div>
    </div>
  )
}

function SendSection({ running, onScript }: { running: boolean; onScript: () => void }) {
  const model = useModel((s) => s.model)
  const status = useCatia((s) => s.status)
  const jobId = useCatia((s) => s.jobId)
  const push = useCatia((s) => s.push)
  const cancel = useCatia((s) => s.cancel)
  const origin = useCatia((s) => s.origin)
  const updating = useCatia((s) => s.updating)
  const updateInCatia = useCatia((s) => s.updateInCatia)
  const startModel = useCatia((s) => s.startModel)
  const startModelName = useCatia((s) => s.startModelName)
  const settings = useSettings((s) => s.settings)
  const ref = useReference((s) => s.ref)

  const editsPart = !!model?.parts.some((p) => p.base === 'reference')
  const sheetProblem = useMemo(
    () => (model && !editsPart ? sheetMetalStartModelProblem(model, catiaOptions(settings, status, 'vbs', startModel, startModelName)) : null),
    [model, editsPart, settings, status, startModel, startModelName],
  )
  const target = ref?.documentName ?? null
  const blocked = editsPart && !ref ? 'Trae primero la pieza desde CATIA (sección «Traer desde CATIA»): los cambios se aplican sobre ella.' : null
  const canPush = !!model && !jobId && running && !sheetProblem && !blocked
  const isAssembly = model?.kind === 'assembly'
  const canUpdate = !!origin && !!model && !jobId && !updating && running && !isAssembly

  return (
    <section className="send-section" data-tour="catia-send">
      <div className="block-title">Enviar a CATIA</div>
      {!model ? (
        <p className="small muted">Genera o abre un modelo para enviarlo a CATIA.</p>
      ) : editsPart ? (
        <ModeBanner icon="cube" title="Cambios en una pieza existente" tone="native">
          Se añaden al final del árbol de <strong>{target ?? 'la pieza activa de CATIA'}</strong>
          {target ? ', que debe estar abierta en CATIA' : ''}. Si los vuelves a aplicar, se sustituyen los de esta sesión.
        </ModeBanner>
      ) : (
        <ModeBanner icon="sparkle" title={isAssembly ? 'Ensamblaje CIMA' : 'Modelo CIMA'} tone="cima">
          {origin ? (
            <>
              Vinculado a <strong>{origin.documentName}</strong>: «Actualizar» aplica tus cambios en ese documento; «Enviar» crea uno nuevo.
            </>
          ) : (
            <>Se crea como {isAssembly ? 'producto nuevo con sus piezas' : 'pieza nueva'}, con parámetros y fórmulas editables.</>
          )}
        </ModeBanner>
      )}

      {model && !editsPart && <SheetMetalRouteInfo />}

      {model && !editsPart && (
        <>
          <Section title="Modelo de inicio" defaultOpen={isSheetMetalModel(model)} className="sub">
            <StartModelSelect />
          </Section>
          <Section title="Opciones de envío" defaultOpen={false} className="sub">
            <Options />
          </Section>
        </>
      )}

      {(sheetProblem || blocked) && (
        <div className="catia-blocked">
          <Icon name="warn" size={13} /> <span className="wrap-anywhere">{sheetProblem ?? blocked}</span>
        </div>
      )}
      {!running && status?.platformSupported && model && (
        <div className="catia-blocked">
          <Icon name="warn" size={13} /> {NOT_RUNNING}
        </div>
      )}

      {model && <div className="push-row">
        {jobId ? (
          <>
            <button className="btn btn-big" disabled>
              <span className="spinner sm" /> {editsPart ? 'Aplicando cambios…' : 'Enviando a CATIA…'}
            </button>
            <button className="btn btn-danger" onClick={cancel}>
              <Icon name="stop" size={14} /> Cancelar
            </button>
          </>
        ) : (
          <>
            <button
              className="btn btn-big btn-primary"
              disabled={!canPush}
              onClick={() => void push()}
              title={!running ? NOT_RUNNING : (sheetProblem ?? blocked ?? '')}
            >
              <Icon name="bolt" /> {editsPart ? 'Aplicar cambios en CATIA' : 'Enviar a CATIA'}
            </button>
            {origin && !editsPart && (
              <button
                className="btn btn-accent-outline"
                disabled={!canUpdate}
                onClick={() => void updateInCatia()}
                data-tip={isAssembly ? 'Solo para piezas: en ensamblajes usa «Enviar a CATIA»' : running ? `Aplica los cambios en «${origin.documentName}»` : NOT_RUNNING}
                data-tip-pos="bottom-end"
              >
                {updating ? <span className="spinner sm" /> : <Icon name="refresh" size={14} />} Actualizar
              </button>
            )}
          </>
        )}
      </div>}

      {model && (
        <div className="script-row">
          <span className="muted small">Script:</span>
          <button className="link-btn small" onClick={onScript}>
            <Icon name="code" size={12} /> Ver
          </button>
          <button className="link-btn small" onClick={() => void exportAs('catscript', settings, status)} data-tip="Macro para ejecutar dentro de CATIA">
            <Icon name="download" size={12} /> .catvbs
          </button>
          <button className="link-btn small" onClick={() => void exportAs('vbs', settings, status)} data-tip="Script externo (cscript)">
            <Icon name="download" size={12} /> .vbs
          </button>
        </div>
      )}
    </section>
  )
}

// --------------------------------------------------------------------------- bringing from CATIA

function ReferenceCard() {
  const ref = useReference((s) => s.ref)
  const visible = useReference((s) => s.visible)
  const clear = useReference((s) => s.clear)
  const setVisible = useReference((s) => s.setVisible)
  const usedAsBase = useModel((s) => !!s.model?.parts.some((p) => p.base === 'reference'))
  if (!ref) return null
  const s = ref.summary
  const fmt = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',')
  const holes = Object.entries(
    s.holes.reduce<Record<string, number>>((acc, h) => {
      const k = `Ø${fmt(h.diameter)}`
      acc[k] = (acc[k] ?? 0) + 1
      return acc
    }, {}),
  )
  const openings = s.openings ?? []
  return (
    <div className="ref-card">
      <div className="ref-head">
        <Icon name="cube" size={14} />
        <strong className="ellipsis" title={ref.documentName ?? ref.name}>
          {ref.name}
        </strong>
        <span className="ref-source">{ref.source === 'catia' ? 'CATIA' : 'STEP'}</span>
      </div>
      <div className="small muted">
        {s.size.map(fmt).join(' × ')} mm{s.wallThickness ? ` · espesor ${fmt(s.wallThickness)} mm` : ''} · {s.faces} caras
      </div>
      {(holes.length > 0 || openings.length > 0) && (
        <div className="ref-holes small">
          {holes.map(([d, n]) => (
            <span key={d} className="chip">
              {n} × {d}
            </span>
          ))}
          {openings.map((o, i) => (
            <span key={i} className="chip">
              {o.kind === 'slot' ? 'colisa' : o.kind === 'rect' ? 'ventana' : 'recorte'} {fmt(o.length)}×{fmt(o.width)}
            </span>
          ))}
        </div>
      )}
      {usedAsBase ? (
        <div className="hint-chip">
          <Icon name="check" size={12} /> Es la base del modelo actual: el visor la muestra con tus cambios.
        </div>
      ) : (
        <div className="small">
          Pide cambios sobre ella en el chat (<em>«añade un taladro Ø6,5 en el centro»</em>) o diseña piezas que encajen con ella.
        </div>
      )}
      {ref.path && (
        <button className="link-btn small wrap-anywhere" onClick={() => void cima.app.showItemInFolder(ref.path!)} title="Mostrar en la carpeta">
          <Icon name="folder" size={12} /> {ref.path}
        </button>
      )}
      <div className="btn-row">
        {!usedAsBase && (
          <button className="btn btn-xs pill" onClick={() => setVisible(!visible)}>
            <Icon name={visible ? 'eyeOff' : 'eye'} size={12} /> {visible ? 'Ocultar' : 'Mostrar'}
          </button>
        )}
        <button className="btn btn-xs pill" onClick={() => void clear()}>
          <Icon name="trash" size={12} /> Quitar
        </button>
      </div>
    </div>
  )
}

function ImportResultView() {
  const r = useCatia((s) => s.importResult)
  if (!r) return null
  if (!r.ok) return <div className="inline-error">{r.error ?? 'No se pudo importar el documento.'}</div>
  if (!r.cimaOrigin) return null
  return (
    <div className="import-result ok">
      <div className="small wrap-anywhere">
        <Icon name="check" size={13} /> <strong>{r.documentName ?? 'Documento'}</strong> importado como modelo CIMA
      </div>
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
    </div>
  )
}

function BringSection({ running }: { running: boolean }) {
  const status = useCatia((s) => s.status)
  const jobId = useCatia((s) => s.jobId)
  const importing = useCatia((s) => s.importing)
  const importModel = useCatia((s) => s.importModel)
  const ref = useReference((s) => s.ref)
  const loading = useReference((s) => s.loading)
  const load = useReference((s) => s.load)
  const kind = docKind(status?.activeDocument)
  const is3dx = status?.target === '3dx'
  const isCimaDoc = kind === 'cima' || kind === 'cima-product'
  const isGeometry = kind === 'part' || kind === 'edited' || kind === 'product' || isCimaDoc
  const stepTip = !running
    ? NOT_RUNNING
    : is3dx
      ? '3DEXPERIENCE no permite exportar STEP por automatización: expórtalo desde CATIA y usa «Abrir STEP»'
      : !isGeometry
        ? 'Activa en CATIA la pieza o el producto que quieres traer'
        : 'Exporta el documento activo a %TEMP%\\cima\\<documento>.stp: CIMA lo muestra tal cual y puedes pedir cambios sobre él o diseñar piezas que encajen'

  const intro = !running
    ? 'Con CATIA abierto puedes traer el documento activo.'
    : isCimaDoc
      ? 'El documento activo lo creó CIMA: impórtalo para seguir editando su modelo paramétrico.'
      : kind === 'edited'
        ? 'Pieza nativa con cambios aplicados desde CIMA: al traerla vuelven también esos cambios para seguir editándolos.'
        : kind === 'part' || kind === 'product'
          ? 'Pieza nativa de CATIA: tráela para pedir cambios sobre ella o para diseñar piezas que encajen.'
          : 'Activa en CATIA la pieza o el producto que quieres traer.'

  return (
    <div data-tour="catia-bring">
      <Section title="Traer desde CATIA" count={ref ? 1 : undefined} defaultOpen>
        <p className="small muted">{intro}</p>
        <div className="btn-row">
          {isCimaDoc && (
            <button
              className="btn btn-sm btn-primary pill"
              disabled={!running || importing || !!jobId}
              onClick={() => void importModel()}
              data-tip="Carga el modelo CIMA guardado en el documento (con los valores cambiados en CATIA)"
            >
              {importing ? <span className="spinner sm" /> : <Icon name="download" size={13} />} Importar modelo CIMA
            </button>
          )}
          <button
            className={`btn btn-sm pill ${isCimaDoc ? '' : 'btn-primary'}`}
            disabled={!running || is3dx || !isGeometry || !!loading}
            onClick={() => void load('catia')}
            data-tip={stepTip}
          >
            {loading === 'catia' ? <span className="spinner sm" /> : <Icon name="download" size={13} />} {isCimaDoc ? 'Traer como geometría' : 'Traer pieza'}
          </button>
          <button className="btn btn-sm pill" disabled={!!loading} onClick={() => void load('file')} data-tip="Abre un fichero STEP (.stp / .step)">
            {loading === 'file' ? <span className="spinner sm" /> : <Icon name="open" size={13} />} Abrir STEP…
          </button>
        </div>
        <ImportResultView />
        <ReferenceCard />
      </Section>
    </div>
  )
}

// --------------------------------------------------------------------------- log

function LogSection() {
  const model = useModel((s) => s.model)
  const jobId = useCatia((s) => s.jobId)
  const log = useCatia((s) => s.log)
  const result = useCatia((s) => s.result)
  const clearLog = useCatia((s) => s.clearLog)
  if (!log.length && !result) return null
  const failed = result?.features.filter((f) => f.status === 'error') ?? []
  return (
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
            <strong>{result.ok ? 'Hecho en CATIA' : result.cancelled ? 'Cancelado' : 'Terminado con errores'}</strong>
            <div className="small muted">
              {result.features.filter((f) => f.status === 'ok').length} operaciones correctas · {failed.length} con error · {(result.durationMs / 1000).toFixed(1)} s
            </div>
            {failed.map((f) => (
              <div key={`${f.part}/${f.feature}`} className="small feat-error">
                {f.part}/{f.feature}: {f.msg ?? 'error'}
              </div>
            ))}
            {result.errors
              .filter((e) => !failed.some((f) => e.startsWith(`${f.part}/${f.feature}:`)))
              .map((e, i) => (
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
  )
}

export function CatiaTab() {
  const status = useCatia((s) => s.status)
  const refresh = useCatia((s) => s.refresh)
  const [showScript, setShowScript] = useState(false)

  useEffect(() => {
    if (!status) void refresh()
  }, [status, refresh])

  const running = !!status?.running
  return (
    <div className="catia-tab">
      <ConnectionCard />
      <SendSection running={running} onScript={() => setShowScript(true)} />
      <BringSection running={running} />
      <LogSection />
      {showScript && <ScriptModal onClose={() => setShowScript(false)} />}
    </div>
  )
}
