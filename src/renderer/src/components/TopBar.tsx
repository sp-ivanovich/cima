import { useEffect, useRef, useState } from 'react'
import { useModel } from '../store/model'
import { activeProvider, useSettings } from '../store/settings'
import { useCatia } from '../store/catia'
import { useUi } from '../store/ui'
import { exportAs, newProject, openProject, saveProject, type ExportKind } from '../lib/actions'
import { Icon } from './Icon'

const EXPORTS: Array<{ kind: ExportKind; label: string; ext: string }> = [
  { kind: 'step', label: 'STEP', ext: '.step' },
  { kind: 'stl', label: 'STL', ext: '.stl' },
  { kind: 'catscript', label: 'Macro CATScript', ext: '.CATScript' },
  { kind: 'vbs', label: 'Script VBS', ext: '.vbs' },
  { kind: 'json', label: 'Modelo JSON', ext: '.json' },
]

function ExportMenu() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const hasModel = useModel((s) => !!s.model)
  const settings = useSettings((s) => s.settings)
  const status = useCatia((s) => s.status)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open])
  return (
    <div className="menu-wrap" ref={ref}>
      <button className="tb-btn" disabled={!hasModel} onClick={() => setOpen(!open)} title="Exportar el modelo actual">
        <Icon name="export" /> Exportar <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <div className="menu">
          {EXPORTS.map((x) => (
            <button
              key={x.kind}
              onClick={() => {
                setOpen(false)
                void exportAs(x.kind, settings, status)
              }}
            >
              <span>{x.label}</span>
              <span className="muted small">{x.ext}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function ProviderPicker() {
  const settings = useSettings((s) => s.settings)
  const update = useSettings((s) => s.update)
  const provider = activeProvider(settings)
  const [model, setModel] = useState(provider?.model ?? '')
  useEffect(() => setModel(provider?.model ?? ''), [provider?.model, provider?.id])
  const enabled = settings.providers.filter((p) => p.enabled)
  return (
    <div className="provider-picker" title="Proveedor y modelo de IA">
      <select value={provider?.id ?? ''} onChange={(e) => void update({ activeProviderId: e.target.value })}>
        {enabled.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
            {p.requiresApiKey && !p.hasApiKey ? ' (sin clave)' : ''}
          </option>
        ))}
      </select>
      <input
        value={model}
        list="topbar-models"
        spellCheck={false}
        onChange={(e) => setModel(e.target.value)}
        onBlur={() => provider && model.trim() && model.trim() !== provider.model && void update({ providers: [{ id: provider.id, model: model.trim() }] })}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <datalist id="topbar-models">
        {provider?.models.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
    </div>
  )
}

export function TopBar() {
  const name = useModel((s) => s.projectName)
  const dirty = useModel((s) => s.dirty)
  const setName = useModel((s) => s.setProjectName)
  const openSettings = useUi((s) => s.setSettingsOpen)
  return (
    <header className="topbar">
      <div className="logo">
        <span className="logo-mark">
          <Icon name="cube" size={15} />
        </span>
        CIMA
      </div>
      <div className="project-name">
        <input value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} title="Nombre del proyecto" />
        {dirty && <span className="dirty-dot" title="Cambios sin guardar" />}
      </div>
      <div className="tb-group">
        <button className="tb-btn" onClick={() => void newProject()} title="Nuevo proyecto (Ctrl+N)">
          <Icon name="plus" /> Nuevo
        </button>
        <button className="tb-btn" onClick={() => void openProject()} title="Abrir proyecto (Ctrl+O)">
          <Icon name="open" /> Abrir
        </button>
        <button className="tb-btn" onClick={() => void saveProject(false)} title="Guardar (Ctrl+S)">
          <Icon name="save" /> Guardar
        </button>
        <button className="tb-btn" onClick={() => void saveProject(true)} title="Guardar como (Ctrl+Mayús+S)">
          <Icon name="saveAs" /> Guardar como
        </button>
        <ExportMenu />
      </div>
      <div className="spacer" />
      <ProviderPicker />
      <button className="tb-btn icon" onClick={() => openSettings(true)} title="Ajustes">
        <Icon name="gear" />
      </button>
    </header>
  )
}
