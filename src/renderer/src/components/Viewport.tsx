import { useEffect, useMemo, useRef, useState } from 'react'
import { Viewer, type ViewName } from '../viewer/Viewer'
import { useModel } from '../store/model'
import { useSettings } from '../store/settings'
import { useChat } from '../store/chat'
import { PALETTE, featureLabel } from '../lib/labels'
import { Icon } from './Icon'

const VIEWS: Array<{ id: ViewName; label: string }> = [
  { id: 'iso', label: 'Iso' },
  { id: 'front', label: 'Frente' },
  { id: 'top', label: 'Superior' },
  { id: 'right', label: 'Derecha' },
]

export function Viewport() {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<Viewer | null>(null)
  const lastModelName = useRef<string | null>(null)
  const model = useModel((s) => s.model)
  const build = useModel((s) => s.build)
  const kernelState = useModel((s) => s.kernelState)
  const kernelError = useModel((s) => s.kernelError)
  const selected = useModel((s) => s.selectedInstance)
  const select = useModel((s) => s.select)
  const viewerSettings = useSettings((s) => s.settings.viewer)
  const updateSettings = useSettings((s) => s.update)
  const busy = useChat((s) => s.busy)
  const [errorsOpen, setErrorsOpen] = useState(true)

  // Create / dispose the three.js viewer.
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const v = new Viewer(host)
    viewerRef.current = v
    v.onSelect = (id) => useModel.getState().select(id)
    return () => {
      v.dispose()
      viewerRef.current = null
      lastModelName.current = null
    }
  }, [])

  // Push the build result to the viewer (fit on first load or when another model is loaded).
  const result = build.result
  const forModel = build.forModel
  useEffect(() => {
    const v = viewerRef.current
    if (!v) return
    if (!model) {
      v.setBuild(null, new Map(), false)
      lastModelName.current = null
      return
    }
    if (!result || !forModel) return
    const colors = new Map<string, string>()
    forModel.parts.forEach((p, i) => colors.set(p.id, p.color ?? PALETTE[i % PALETTE.length]!))
    const key = `${forModel.name}|${forModel.parts.map((p) => p.id).join(',')}`
    const fit = lastModelName.current !== key
    lastModelName.current = key
    v.setBuild(result, colors, fit)
    setErrorsOpen(true)
  }, [result, forModel, !model])

  useEffect(() => {
    viewerRef.current?.setOptions({ edges: viewerSettings.showEdges, grid: viewerSettings.showGrid, axes: viewerSettings.showAxes })
  }, [viewerSettings.showEdges, viewerSettings.showGrid, viewerSettings.showAxes])

  useEffect(() => {
    viewerRef.current?.setSelected(selected)
  }, [selected, result])

  const failures = useMemo(() => {
    if (!result) return []
    const out: Array<{ key: string; text: string; detail?: string }> = []
    for (const p of result.parts) {
      for (const f of p.features) {
        if (f.status === 'error') out.push({ key: `${p.partId}/${f.id}`, text: `${p.partId} / ${f.name ?? f.id} (${featureLabel(f.type)})`, detail: f.message })
      }
      if (p.error && !p.features.some((f) => f.status === 'error')) out.push({ key: p.partId, text: p.partId, detail: p.error })
    }
    result.errors.forEach((e, i) => out.push({ key: `e${i}`, text: e }))
    return out
  }, [result])

  const selectedPlacement = result?.placements.find((p) => p.instanceId === selected)
  const selectedPart = selectedPlacement ? model?.parts.find((p) => p.id === selectedPlacement.partId) : undefined
  const isAssembly = model?.kind === 'assembly'

  const toggle = (k: 'showEdges' | 'showGrid' | 'showAxes') => void updateSettings({ viewer: { [k]: !viewerSettings[k] } })

  const firstBuild = !!model && !result && (build.status === 'building' || build.status === 'idle') && kernelState !== 'error'

  return (
    <div className="viewport">
      <div className="viewport-host" ref={hostRef} />

      <div className="viewport-toolbar">
        <div className="btn-group">
          {VIEWS.map((v) => (
            <button key={v.id} className="tb-btn" onClick={() => viewerRef.current?.view(v.id)} title={`Vista ${v.label}`}>
              {v.label}
            </button>
          ))}
        </div>
        <button className="tb-btn icon" onClick={() => viewerRef.current?.fit()} title="Encuadrar (ajustar a la vista)">
          <Icon name="fit" />
        </button>
        <div className="btn-group">
          <button className={`tb-btn icon ${viewerSettings.showEdges ? 'on' : ''}`} onClick={() => toggle('showEdges')} title="Mostrar aristas">
            <Icon name="edges" />
          </button>
          <button className={`tb-btn icon ${viewerSettings.showGrid ? 'on' : ''}`} onClick={() => toggle('showGrid')} title="Mostrar rejilla">
            <Icon name="grid" />
          </button>
          <button className={`tb-btn icon ${viewerSettings.showAxes ? 'on' : ''}`} onClick={() => toggle('showAxes')} title="Mostrar ejes">
            <Icon name="axes" />
          </button>
        </div>
      </div>

      {model && (
        <div className="viewport-title">
          <div className="vt-name">{model.name}</div>
          <div className="vt-meta">
            {isAssembly ? 'Ensamblaje' : 'Pieza'}
            {build.status === 'building' && result && <span className="vt-building"> · actualizando…</span>}
          </div>
        </div>
      )}

      {selectedPlacement && (
        <div className="selection-chip">
          <span className="swatch" style={{ background: selectedPlacement.color ?? selectedPart?.color ?? '#8fa3b8' }} />
          <span>
            <strong>{selectedPlacement.name || selectedPlacement.instanceId}</strong>
            {isAssembly && selectedPart && <span className="muted"> · {selectedPart.name}</span>}
          </span>
          <button className="icon-btn ghost" onClick={() => select(null)} title="Quitar selección">
            <Icon name="close" size={12} />
          </button>
        </div>
      )}

      {!model && (
        <div className="viewport-empty">
          <Icon name="cube" size={40} />
          <div>Describe una pieza en el chat o carga un ejemplo</div>
          {busy && <div className="muted small">La IA está generando el modelo…</div>}
        </div>
      )}

      {(firstBuild || (kernelState === 'starting' && !!model && !result)) && (
        <div className="viewport-overlay">
          <div className="spinner" />
          <div>{kernelState === 'starting' ? 'Iniciando motor geométrico…' : 'Construyendo modelo…'}</div>
        </div>
      )}

      {(kernelState === 'error' || build.status === 'error') && (
        <div className="viewport-overlay error">
          <Icon name="error" size={28} />
          <div>{kernelState === 'error' ? 'El motor geométrico no se pudo iniciar' : 'Error al construir el modelo'}</div>
          <div className="muted small mono">{kernelError ?? build.error}</div>
        </div>
      )}

      {failures.length > 0 && (
        <div className="build-errors">
          <button className="build-errors-head" onClick={() => setErrorsOpen(!errorsOpen)}>
            <Icon name="warn" size={14} /> {failures.length} operación{failures.length === 1 ? '' : 'es'} con errores
            <Icon name={errorsOpen ? 'chevronDown' : 'chevron'} size={12} />
          </button>
          {errorsOpen && (
            <ul>
              {failures.map((f) => (
                <li key={f.key}>
                  <strong>{f.text}</strong>
                  {f.detail && <div className="muted">{f.detail}</div>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
