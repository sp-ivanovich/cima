/** "Ajustín" section of the settings: tips on/off, repeat the tour, show the tips again. */
import { useSettings } from '../../store/settings'
import { Icon } from '../Icon'
import { AjustinAvatar } from './AjustinAvatar'
import { useAjustin } from './store'

export function AjustinSettings() {
  const tips = useSettings((s) => s.settings.viewer.ajustinTips !== false)
  const update = useSettings((s) => s.update)
  const shown = useAjustin((s) => s.progress.tips.length)
  const startTour = useAjustin((s) => s.startTour)
  const resetTips = useAjustin((s) => s.resetTips)
  return (
    <div className="ajt-settings">
      <div className="ajt-settings-hero">
        <AjustinAvatar className="ajt-settings-avatar" />
        <div>
          <strong>Ajustín</strong>
          <p className="muted small">
            Tu guía por CIMA: un tutorial de 2 minutos y algún consejo breve la primera vez que haces algo nuevo.
          </p>
        </div>
      </div>
      <div className="form-grid">
        <label />
        <label className="check">
          <input type="checkbox" checked={tips} onChange={(e) => void update({ viewer: { ajustinTips: e.target.checked } })} />
          Consejos de Ajustín
        </label>
        <label />
        <p className="muted small settings-hint">
          Avisos pequeños que se cierran solos: tu primera pieza, la primera conexión con CATIA, el primer envío, una geometría de
          referencia… Cada consejo sale una sola vez.
        </p>
        <label>Tutorial</label>
        <div className="row">
          <button className="btn btn-sm" onClick={() => startTour(0)}>
            <Icon name="play" size={12} /> Repetir el tutorial
          </button>
          {shown > 0 && (
            <button className="btn btn-sm ghost" onClick={resetTips} disabled={!tips} title={tips ? undefined : 'Activa los consejos primero'}>
              <Icon name="reset" size={12} /> Volver a mostrar los consejos
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
