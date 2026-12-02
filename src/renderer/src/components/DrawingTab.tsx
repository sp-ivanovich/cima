/**
 * "Plano" tab: the automatic 2D drawing of the current model (views, dimensions, callouts, notes, title block),
 * PDF/SVG export and, on the open CATIA session, the native drawing (CATDrawing) and the 3D annotations (FTA).
 * Everything works with the defaults; the options are a few simple choices and the assistant can change the rest.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type WheelEvent } from 'react'
import { MAIN_VIEWS, SHEET_FORMATS, STANDARD_SCALES, scaleText, type DrawingOptions, type MainView, type ViewId } from '@shared/drawing/types'
import { useModel } from '../store/model'
import { catiaDocKind, useDrawing } from '../store/drawing'
import '../styles/drawing.css'
import { useCatia } from '../store/catia'
import { toast, useUi } from '../store/ui'
import { cima } from '../lib/bridge'
import { errorText } from '../lib/labels'
import { Icon } from './Icon'
import { Section } from './Section'

const VIEW_LABEL: Record<ViewId, string> = { front: 'Alzado', top: 'Planta', side: 'Perfil', iso: 'Isométrica' }
const SECTION_LABEL: Record<'front' | 'top' | 'side', string> = { front: 'Alzado', top: 'Planta', side: 'Perfil' }
/** Side of the part shown by the main view (alzado). */
const MAIN_VIEW_LABEL: Record<MainView, string> = {
  front: 'Frente',
  back: 'Detrás',
  left: 'Izquierda',
  right: 'Derecha',
  top: 'Superior',
  bottom: 'Inferior',
}

function useSheetUrl(svg: string | undefined): string | null {
  const url = useMemo(() => (svg ? URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })) : null), [svg])
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url])
  return url
}

/** Full-window view of the sheet with zoom (wheel / buttons) and pan (drag). */
function SheetViewer({ url, title, onClose }: { url: string; title: string; onClose: () => void }) {
  const [zoom, setZoom] = useState(1)
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; sl: number; st: number } | null>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) < 1) return
    e.preventDefault()
    setZoom((z) => Math.min(8, Math.max(0.5, z * (e.deltaY < 0 ? 1.15 : 1 / 1.15))))
  }
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = box.current
    if (!el) return
    drag.current = { x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop }
    el.setPointerCapture(e.pointerId)
  }
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = box.current
    const d = drag.current
    if (!el || !d) return
    el.scrollLeft = d.sl - (e.clientX - d.x)
    el.scrollTop = d.st - (e.clientY - d.y)
  }
  return (
    <div className="sheet-viewer" role="dialog" aria-label={title}>
      <div className="sheet-viewer-bar">
        <span className="ellipsis">{title}</span>
        <div className="spacer" />
        <button className="icon-btn ghost" onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))} data-tip="Alejar" aria-label="Alejar">
          −
        </button>
        <span className="small muted mono">{Math.round(zoom * 100)} %</span>
        <button className="icon-btn ghost" onClick={() => setZoom((z) => Math.min(8, z * 1.25))} data-tip="Acercar" aria-label="Acercar">
          +
        </button>
        <button className="btn btn-xs pill" onClick={() => setZoom(1)}>
          Ajustar
        </button>
        <button className="icon-btn ghost" onClick={onClose} data-tip="Cerrar (Esc)" aria-label="Cerrar">
          <Icon name="close" />
        </button>
      </div>
      <div
        ref={box}
        className="sheet-viewer-body"
        onWheel={onWheel}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={() => (drag.current = null)}
      >
        <img src={url} alt={title} style={{ width: `${zoom * 100}%` }} draggable={false} />
      </div>
    </div>
  )
}

/** Notes, one per line; kept as typed and committed when the field loses focus. */
function NotesField() {
  const notes = useDrawing((s) => s.options.notes)
  const setOptions = useDrawing((s) => s.setOptions)
  const [text, setText] = useState(notes.join('\n'))
  useEffect(() => setText(notes.join('\n')), [notes])
  return (
    <textarea
      rows={3}
      value={text}
      placeholder="Una nota por línea (p. ej. Anodizado negro)"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => setOptions({ notes: text.split('\n') })}
    />
  )
}

/** Which CATIA document the drawing and the 3D annotations will be made from (the active one, or a fallback). */
function SourceDocument() {
  const status = useCatia((s) => s.status)
  const checking = useCatia((s) => s.checking)
  const refresh = useCatia((s) => s.refresh)
  const isAssembly = useDrawing((s) => !!s.geometry?.isAssembly)
  const doc = status?.activeDocument
  const kind = catiaDocKind(doc)
  const is3dx = status?.target === '3dx'
  // Read the active document again when the section opens (it is not polled).
  useEffect(() => {
    if (status?.running) void refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!status?.running) return null
  let tone: 'ok' | 'warn' = 'ok'
  let text: ReactNode
  if (is3dx) text = <>Se usa el objeto abierto en el editor activo de 3DEXPERIENCE.</>
  else if (kind === 'part' || kind === 'product') {
    text = (
      <>
        Desde <strong className="wrap-anywhere">{doc!.name}</strong> ({kind === 'part' ? 'pieza activa' : 'producto activo'})
        {kind === 'product' && !isAssembly ? '. Las anotaciones 3D se crean en la pieza: CIMA la busca entre los documentos abiertos.' : '.'}
      </>
    )
  } else if (kind === 'drawing') {
    tone = 'warn'
    text = (
      <>
        El documento activo es un plano (<strong className="wrap-anywhere">{doc!.name}</strong>): se usará la pieza que muestran sus vistas o la
        última pieza de CIMA abierta. Mejor activa la pieza.
      </>
    )
  } else {
    tone = 'warn'
    text = <>No hay pieza ni producto activo en CATIA: se buscará la última pieza de CIMA abierta. Mejor activa la pieza.</>
  }
  return (
    <div className={`drawing-source ${tone}`}>
      <Icon name={tone === 'ok' ? 'cube' : 'warn'} size={13} />
      <span className="small">{text}</span>
      <button className="icon-btn ghost" onClick={() => void refresh()} disabled={checking} data-tip="Volver a leer el documento activo" aria-label="Volver a leer el documento activo">
        <Icon name="refresh" size={12} className={checking ? 'spin' : ''} />
      </button>
    </div>
  )
}

function CatiaDrawingActions() {
  const status = useCatia((s) => s.status)
  const jobId = useCatia((s) => s.jobId)
  const templates = useDrawing((s) => s.templates)
  const setTemplates = useDrawing((s) => s.setTemplates)
  const useTemplate = useDrawing((s) => s.useTemplate)
  const setUseTemplate = useDrawing((s) => s.setUseTemplate)
  const template = useDrawing((s) => s.template)
  const setTemplate = useDrawing((s) => s.setTemplate)
  const dims = useDrawing((s) => s.catiaDimensions)
  const setDims = useDrawing((s) => s.setCatiaDimensions)
  const createInCatia = useDrawing((s) => s.createInCatia)
  const annotateInCatia = useDrawing((s) => s.annotateInCatia)
  const isAssembly = useDrawing((s) => !!s.geometry?.isAssembly)
  const setTab = useUi((s) => s.setRightTab)
  const running = !!status?.running
  const is3dx = status?.target === '3dx'

  useEffect(() => {
    if (!running || is3dx) {
      setTemplates([])
      return
    }
    let alive = true
    const release = /R(\d+)/i.exec(status?.version ?? '')?.[1] ?? null
    cima.catia
      .listStartModels(status?.program ?? null, release)
      .then((c) => alive && setTemplates(c.models.filter((m) => m.type === 'drawing')))
      .catch(() => alive && setTemplates([]))
    return () => {
      alive = false
    }
  }, [running, is3dx, status?.version, status?.program, setTemplates])

  const notRunning = 'CATIA no está activo: abre CATIA con la pieza y pulsa Actualizar en la pestaña CATIA.'
  const chosen = templates.find((t) => t.path === template) ?? templates[0]
  return (
    <div className="drawing-catia">
      {!running && (
        <div className="catia-blocked">
          <Icon name="warn" size={13} /> {notRunning}
        </div>
      )}
      <SourceDocument />
      {is3dx && <p className="small muted">En 3DEXPERIENCE el plano se crea como un Drawing nuevo (función en validación).</p>}
      {!is3dx && running && templates.length > 0 && (
        <>
          <label className="check">
            <input type="checkbox" checked={useTemplate} onChange={(e) => setUseTemplate(e.target.checked)} />
            Usar modelo de inicio (plantilla de plano)
          </label>
          {useTemplate && templates.length > 1 && (
            <div className="form-grid">
              <label>Plantilla</label>
              <select value={chosen?.path ?? ''} onChange={(e) => setTemplate(e.target.value)} title={chosen?.path}>
                {templates.map((t) => (
                  <option key={t.path} value={t.path}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <p className="small muted">
            {useTemplate
              ? `Marco, cajetín y notas los pone la plantilla${templates.length === 1 && chosen ? ` «${chosen.name}»` : ''}.`
              : 'CIMA dibuja su propio marco, cajetín y notas.'}
          </p>
        </>
      )}
      <label className="check">
        <input type="checkbox" checked={dims} onChange={(e) => setDims(e.target.checked)} />
        Cotas asociativas de CATIA («Generar cotas»)
      </label>
      <div className="btn-row">
        <button
          className="btn btn-sm btn-primary"
          disabled={!running || !!jobId}
          onClick={() => void createInCatia().then(() => setTab('catia'))}
          data-tip={running ? 'Crea el CATDrawing con las vistas, secciones, detalles y llamadas de este plano' : notRunning}
        >
          {jobId ? <span className="spinner sm" /> : <Icon name="bolt" size={13} />} Crear plano en CATIA
        </button>
        <button
          className="btn btn-sm pill"
          disabled={!running || !!jobId || isAssembly}
          onClick={() => void annotateInCatia().then(() => setTab('catia'))}
          data-tip={
            isAssembly
              ? 'Las anotaciones 3D se crean pieza a pieza: elige una pieza en «Dibujar»'
              : running
                ? 'Añade a la pieza las cotas y llamadas de taladros del visor como anotaciones 3D (FTA)'
                : notRunning
          }
          data-tip-pos="bottom-end"
        >
          <Icon name="tag" size={13} /> Anotaciones 3D (FTA)
        </button>
      </div>
    </div>
  )
}

export function DrawingTab() {
  const model = useModel((s) => s.model)
  const overrides = useModel((s) => s.overrides)
  const projectName = useModel((s) => s.projectName)
  const options = useDrawing((s) => s.options)
  const sheet = useDrawing((s) => s.sheet)
  const status = useDrawing((s) => s.status)
  const error = useDrawing((s) => s.error)
  const refresh = useDrawing((s) => s.refresh)
  const setOptions = useDrawing((s) => s.setOptions)
  const resetOptions = useDrawing((s) => s.resetOptions)
  const orientation = useDrawing((s) => s.geometry?.orientation)
  // With a drawing start model in CATIA, frame, title block and notes come from it: their section is not shown.
  const templateInCatia = useDrawing((s) => s.useTemplate && s.templates.length > 0)
  const [big, setBig] = useState(false)
  const url = useSheetUrl(sheet?.svg)

  useEffect(() => {
    const t = window.setTimeout(() => void refresh(), 250)
    return () => window.clearTimeout(t)
  }, [model, overrides, options, refresh])

  if (!model) {
    return (
      <div className="tab-empty">
        <Icon name="sheet" size={22} />
        <p>Aquí aparece el plano 2D del modelo: vistas, cotas, llamadas de taladros, notas y cajetín, todo automático.</p>
        <p className="small muted">Pide una pieza en el chat o carga un ejemplo.</p>
      </div>
    )
  }

  const layout = sheet?.layout
  const name = layout?.title.number || model.name
  const exportPdf = async () => {
    if (!sheet) return
    try {
      const r = await cima.files.exportDrawingPdf({ svg: sheet.svg, width: sheet.layout.width, height: sheet.layout.height, defaultName: name })
      if (r.ok && r.path) toast('success', `Plano guardado: ${r.path}`)
      else if (!r.canceled && r.error) toast('error', r.error)
    } catch (e) {
      toast('error', errorText(e))
    }
  }
  const exportSvg = async () => {
    if (!sheet) return
    try {
      const r = await cima.files.saveFile({ title: 'Exportar plano (SVG)', defaultName: `${name}.svg`, filters: [{ name: 'SVG', extensions: ['svg'] }], data: sheet.svg })
      if (r.ok && r.path) toast('success', `Plano guardado: ${r.path}`)
    } catch (e) {
      toast('error', errorText(e))
    }
  }
  const setView = (id: ViewId, on: boolean) => setOptions({ views: { [id]: on } as Partial<DrawingOptions['views']> })
  const section = options.sections[0]?.view ?? ''
  const autoMain = orientation?.auto ? MAIN_VIEW_LABEL[orientation.main] : null
  const tb = options.titleBlock
  const field = (key: keyof typeof tb, label: string, placeholder?: string) => (
    <>
      <label>{label}</label>
      <input value={tb[key] ?? ''} placeholder={placeholder} onChange={(e) => setOptions({ titleBlock: { [key]: e.target.value } })} />
    </>
  )

  return (
    <div className="drawing-tab">
      <button
        className={`drawing-preview ${status === 'working' ? 'working' : ''}`}
        onClick={() => url && setBig(true)}
        disabled={!url}
        data-tour="drawing-preview"
        aria-label="Ampliar el plano"
        data-tip="Ampliar"
      >
        {url ? <img src={url} alt={`Plano de ${model.name}`} draggable={false} /> : <div className="drawing-placeholder">Preparando el plano…</div>}
        {status === 'working' && (
          <span className="drawing-busy">
            <span className="spinner sm" /> Actualizando
          </span>
        )}
      </button>
      {layout && (
        <div className="drawing-meta small">
          <span className="chip-x">{layout.format}</span>
          <span className="chip-x">{layout.title.scaleText}</span>
          <span className="chip-x">{layout.projection === 'first' ? 'Proyección europea' : 'Proyección americana'}</span>
          <span className="muted">
            {layout.views.length} vista{layout.views.length === 1 ? '' : 's'} · {layout.callouts.length} llamada{layout.callouts.length === 1 ? '' : 's'}
          </span>
        </div>
      )}
      {status === 'error' && error && (
        <div className="catia-blocked">
          <Icon name="error" size={13} /> <span className="wrap-anywhere">No se pudo generar el plano: {error}</span>
        </div>
      )}
      {layout?.warnings.map((w, i) => (
        <div key={i} className="catia-blocked">
          <Icon name="warn" size={13} /> <span className="wrap-anywhere">{w}</span>
        </div>
      ))}
      <div className="btn-row">
        <button className="btn btn-sm pill" disabled={!url} onClick={() => setBig(true)}>
          <Icon name="fit" size={13} /> Ampliar
        </button>
        <button className="btn btn-sm pill" disabled={!sheet} onClick={() => void exportPdf()} data-tip="Plano en PDF a tamaño real del formato">
          <Icon name="download" size={13} /> PDF
        </button>
        <button className="btn btn-sm pill" disabled={!sheet} onClick={() => void exportSvg()} data-tip="Plano vectorial (SVG)">
          <Icon name="download" size={13} /> SVG
        </button>
      </div>

      <div className="hint-card small">
        <Icon name="sparkle" size={13} />
        <span>
          Todo es automático. Para cambiar algo pídeselo al asistente: <em>«añade una sección A-A por los taladros»</em>, <em>«tolerancia general ISO 2768-fH»</em>,{' '}
          <em>«el material es 7075-T6»</em>.
        </span>
      </div>

      <div data-tour="drawing-options">
      <Section title="Hoja y vistas">
        <div className="form-grid">
          {model.kind === 'assembly' && (
            <>
              <label>Dibujar</label>
              <select value={options.target} onChange={(e) => setOptions({ target: e.target.value })}>
                <option value="model">Conjunto completo</option>
                {model.parts.map((p) => (
                  <option key={p.id} value={p.id}>
                    Pieza: {p.name}
                  </option>
                ))}
              </select>
            </>
          )}
          <label>Formato</label>
          <select value={options.format} onChange={(e) => setOptions({ format: e.target.value as DrawingOptions['format'] })}>
            <option value="auto">Automático{layout && options.format === 'auto' ? ` (${layout.format})` : ''}</option>
            {SHEET_FORMATS.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
          <label>Escala</label>
          <select
            value={options.scale === 'auto' ? 'auto' : String(options.scale)}
            onChange={(e) => setOptions({ scale: e.target.value === 'auto' ? 'auto' : Number(e.target.value) })}
          >
            <option value="auto">Automática{layout && options.scale === 'auto' ? ` (${layout.title.scaleText})` : ''}</option>
            {STANDARD_SCALES.map((s) => (
              <option key={s} value={String(s)}>
                {scaleText(s)}
              </option>
            ))}
          </select>
          <label>Proyección</label>
          <select value={options.projection} onChange={(e) => setOptions({ projection: e.target.value as DrawingOptions['projection'] })}>
            <option value="first">Europea (1.er diedro, ISO E)</option>
            <option value="third">Americana (3.er diedro, ISO A)</option>
          </select>
          <label>Vista principal</label>
          <select
            value={options.orientation}
            onChange={(e) => setOptions({ orientation: e.target.value as DrawingOptions['orientation'] })}
            title={orientation?.auto && orientation.reason ? `Elegida por CIMA: ${orientation.reason}` : 'Lado de la pieza que muestra el alzado'}
          >
            <option value="auto">Automática{autoMain ? ` (${autoMain.toLowerCase()})` : ''}</option>
            {MAIN_VIEWS.map((m) => (
              <option key={m} value={m}>
                {MAIN_VIEW_LABEL[m]}
              </option>
            ))}
          </select>
          <label>Sección</label>
          <select
            value={section}
            onChange={(e) =>
              setOptions({ sections: e.target.value ? [{ view: e.target.value as 'front' | 'top' | 'side', label: 'A' }] : [] })
            }
            title="La sección pasa por los taladros y huecos de la vista; si no hay, por donde más material corta"
          >
            <option value="">{options.autoViews ? 'Automática (solo si aporta)' : 'Sin sección'}</option>
            {(['front', 'top', 'side'] as const).map((v) => (
              <option key={v} value={v}>
                {SECTION_LABEL[v]} en sección A-A
              </option>
            ))}
          </select>
        </div>
        <div className="view-toggles">
          {(['front', 'top', 'side', 'iso'] as ViewId[]).map((id) => (
            <button key={id} className={`toggle-chip ${options.views[id] ? 'on' : ''}`} onClick={() => setView(id, !options.views[id])} aria-pressed={options.views[id]}>
              {options.views[id] && <Icon name="check" size={11} />} {VIEW_LABEL[id]}
            </button>
          ))}
        </div>
        <div className="checks">
          <label className="check">
            <input type="checkbox" checked={options.dimensions} onChange={(e) => setOptions({ dimensions: e.target.checked })} />
            Cotas y llamadas automáticas
          </label>
          <label className="check">
            <input type="checkbox" checked={options.hiddenLines} onChange={(e) => setOptions({ hiddenLines: e.target.checked })} />
            Líneas ocultas
          </label>
          <label className="check">
            <input type="checkbox" checked={options.centerLines} onChange={(e) => setOptions({ centerLines: e.target.checked })} />
            Ejes y centros
          </label>
          <label className="check" title="Detalles ampliados de lo que no se lee a la escala de la hoja y, sin sección elegida, una sección cuando aporta información">
            <input type="checkbox" checked={options.autoViews} onChange={(e) => setOptions({ autoViews: e.target.checked })} />
            Detalles y secciones automáticos
          </label>
        </div>
      </Section>
      </div>

      {!templateInCatia && (
      <Section title="Cajetín y notas" defaultOpen={false}>
        <div className="form-grid">
          {field('title', 'Título', model.name)}
          {field('number', 'Nº de plano', projectName)}
          {field('material', 'Material', model.parts[0]?.material ?? '')}
          {field('author', 'Autor', useCatia.getState().status?.user ?? '')}
          {field('revision', 'Revisión', 'A')}
          {field('organization', 'Organización')}
          <label>Tolerancia general</label>
          <input value={options.generalTolerance} placeholder="ISO 2768-mK" onChange={(e) => setOptions({ generalTolerance: e.target.value })} />
          <label>Notas</label>
          <NotesField />
        </div>
        <button className="link-btn small" onClick={resetOptions}>
          Restablecer el plano automático
        </button>
      </Section>
      )}

      <div data-tour="drawing-catia">
        <Section title="En CATIA">
          <CatiaDrawingActions />
        </Section>
      </div>

      {big && url && <SheetViewer url={url} title={`Plano · ${name}`} onClose={() => setBig(false)} />}
    </div>
  )
}
