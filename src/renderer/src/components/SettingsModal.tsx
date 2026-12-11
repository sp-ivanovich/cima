import { useEffect, useState } from 'react'
import type { Effort } from '@shared/ai/types'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import { cima, isMock } from '../lib/bridge'
import { Icon } from './Icon'
import { Modal } from './Modal'
import { AjustinIcon, AjustinSettings } from './ajustin'
import { ModelsPanel } from './models/ModelsPanel'
import { PowerCopySettings } from './PowerCopySettings'

const EFFORTS: Array<{ id: Effort; label: string }> = [
  { id: 'low', label: 'Bajo' },
  { id: 'medium', label: 'Medio' },
  { id: 'high', label: 'Alto' },
  { id: 'xhigh', label: 'Muy alto' },
  { id: 'max', label: 'Máximo' },
]

type Section = 'models' | 'ai' | 'catia' | 'viewer' | 'ajustin'
const SECTIONS: Section[] = ['models', 'ai', 'catia', 'viewer', 'ajustin']

export function SettingsModal() {
  const open = useUi((s) => s.settingsOpen)
  const requested = useUi((s) => s.settingsSection)
  const setOpen = useUi((s) => s.setSettingsOpen)
  const settings = useSettings((s) => s.settings)
  const update = useSettings((s) => s.update)
  const [section, setSection] = useState<Section>('models')
  const [version, setVersion] = useState('')
  useEffect(() => {
    if (open) void cima.app.info().then((i) => setVersion(`${i.name} ${i.version}${isMock ? ' · modo navegador' : ''}`), () => {})
  }, [open])
  useEffect(() => {
    if (open && requested && (SECTIONS as string[]).includes(requested)) setSection(requested as Section)
  }, [open, requested])
  if (!open) return null

  return (
    <Modal title="Ajustes" wide onClose={() => setOpen(false)} footer={<span className="muted small">{version}</span>}>
      <div className="settings">
        <nav className="settings-nav">
          <button className={section === 'models' ? 'on' : ''} onClick={() => setSection('models')}>
            <Icon name="server" size={14} /> Modelos de IA
          </button>
          <button className={section === 'ai' ? 'on' : ''} onClick={() => setSection('ai')}>
            <Icon name="brain" size={14} /> Opciones de IA
          </button>
          <button className={section === 'catia' ? 'on' : ''} onClick={() => setSection('catia')}>
            <Icon name="layers" size={14} /> CATIA
          </button>
          <button className={section === 'viewer' ? 'on' : ''} onClick={() => setSection('viewer')}>
            <Icon name="cube" size={14} /> Visor
          </button>
          <button className={section === 'ajustin' ? 'on' : ''} onClick={() => setSection('ajustin')}>
            <AjustinIcon size={15} /> Ajustín
          </button>
        </nav>
        <div className="settings-content">
          {section === 'models' && <ModelsPanel />}
          {section === 'ai' && (
            <div className="form-grid">
              <label>Esfuerzo de razonamiento</label>
              <select value={settings.ai.effort} onChange={(e) => void update({ ai: { effort: e.target.value as Effort } })}>
                {EFFORTS.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
              <label>Intentos de reparación</label>
              <input
                type="number"
                min={0}
                max={10}
                value={settings.ai.maxRepairAttempts}
                onChange={(e) => {
                  const n = Math.max(0, Math.min(10, Math.round(Number(e.target.value))))
                  if (Number.isFinite(n)) void update({ ai: { maxRepairAttempts: n } })
                }}
              />
              <label />
              <label className="check">
                <input type="checkbox" checked={settings.ai.showThinking} onChange={(e) => void update({ ai: { showThinking: e.target.checked } })} />
                Mostrar el razonamiento en el chat
              </label>
              <label />
              <label className="check">
                <input type="checkbox" checked={settings.ai.templates} onChange={(e) => void update({ ai: { templates: e.target.checked } })} />
                Usar plantillas paramétricas (recomendado para modelos pequeños)
              </label>
              <label />
              <label className="check">
                <input type="checkbox" checked={settings.ai.audit} onChange={(e) => void update({ ai: { audit: e.target.checked } })} />
                Auditar el modelo frente a la petición
              </label>
              <label />
              <p className="muted small settings-hint">
                Las plantillas permiten a la IA crear piezas habituales con unos pocos valores. La auditoría comprueba medidas, taladros y
                geometría tras cada generación y pide a la IA que corrija lo que no cumpla (cuenta como intento de reparación). El esfuerzo de
                razonamiento solo se envía a los modelos que tienen activada esa opción en Modelos de IA.
              </p>
            </div>
          )}
          {section === 'catia' && (
            <>
              <p className="muted small settings-hint">
                Las opciones de envío (destino, parámetros, fórmulas, carpeta de guardado) y el modelo de inicio están en la pestaña <strong>CATIA</strong>.
                Aquí, las <strong>PowerCopies de chapa</strong>.
              </p>
              <PowerCopySettings />
            </>
          )}
          {section === 'viewer' && (
            <div className="form-grid">
              <label />
              <label className="check">
                <input type="checkbox" checked={settings.viewer.showEdges} onChange={(e) => void update({ viewer: { showEdges: e.target.checked } })} />
                Mostrar aristas
              </label>
              <label />
              <label className="check">
                <input type="checkbox" checked={settings.viewer.showGrid} onChange={(e) => void update({ viewer: { showGrid: e.target.checked } })} />
                Mostrar rejilla
              </label>
              <label />
              <label className="check">
                <input type="checkbox" checked={settings.viewer.showAxes} onChange={(e) => void update({ viewer: { showAxes: e.target.checked } })} />
                Mostrar triedro de ejes
              </label>
              <label />
              <label className="check">
                <input type="checkbox" checked={settings.viewer.clipView} onChange={(e) => void update({ viewer: { clipView: e.target.checked } })} />
                Vista de corte (alámbrico a la izquierda de la línea, sólido a la derecha)
              </label>
              <label>Fondo de la vista 3D</label>
              <div className="seg">
                <button className={settings.viewer.background !== 'light' ? 'on' : ''} onClick={() => void update({ viewer: { background: 'dark' } })}>
                  <Icon name="moon" size={13} /> Oscuro
                </button>
                <button className={settings.viewer.background === 'light' ? 'on' : ''} onClick={() => void update({ viewer: { background: 'light' } })}>
                  <Icon name="sun" size={13} /> Claro
                </button>
              </div>
            </div>
          )}
          {section === 'ajustin' && <AjustinSettings />}
        </div>
      </div>
    </Modal>
  )
}
