/**
 * DFM stage (design for manufacturing). The automatic manufacturability checks against the company's
 * manufacturing documents will come with the document search service; until then the user validates the
 * design for manufacturing by hand. The validation belongs to the exact model state: any change makes it stale.
 */
import { useState } from 'react'
import { useModel } from '../../store/model'
import { stageStatus, useWorkflow } from '../../store/workflow'
import { Icon } from '../Icon'

export function DfmPanel() {
  const model = useModel((s) => s.model)
  useModel((s) => s.overrides)
  useModel((s) => s.build.result)
  const dfm = useWorkflow((s) => s.dfm)
  const { validateDfm, clearDfm, setStage } = useWorkflow.getState()
  const [note, setNote] = useState('')
  const st = stageStatus()

  if (!model) {
    return (
      <div className="stage-panel">
        <h3>DFM · Fabricabilidad</h3>
        <p className="small muted">No hay modelo. Diséñalo primero en la etapa Diseño.</p>
      </div>
    )
  }

  return (
    <div className="stage-panel">
      <h3>DFM · Fabricabilidad</h3>
      <p className="small muted">
        Comprueba que <strong>{model.name}</strong> se puede fabricar antes de calcularlo. La validación vale para esta versión exacta del modelo:
        si cambias algo, hay que volver a validarla.
      </p>

      <div className={`stage-card ${st.dfm}`}>
        {st.dfm === 'valid' && (
          <>
            <div className="stage-card-head">
              <Icon name="check" size={14} /> Validado para fabricación{dfm?.version ? ` (${dfm.version})` : ''}
            </div>
            <div className="small muted">
              {dfm && new Date(dfm.at).toLocaleString('es-ES')}
              {dfm?.note ? ` · ${dfm.note}` : ''}
            </div>
          </>
        )}
        {st.dfm === 'stale' && (
          <>
            <div className="stage-card-head">
              <Icon name="warn" size={14} /> El modelo ha cambiado desde la validación{dfm?.version ? ` (${dfm.version})` : ''}
            </div>
            <div className="small muted">Revisa los cambios y vuelve a validarlo.</div>
          </>
        )}
        {st.dfm === 'pending' && (
          <div className="stage-card-head">
            <Icon name="info" size={14} /> Sin validar
          </div>
        )}
      </div>

      {st.dfm !== 'valid' ? (
        <div className="stage-actions">
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Nota (opcional): proceso, revisado con fabricación…"
            spellCheck={false}
          />
          <button className="btn btn-primary" onClick={() => validateDfm(note)} disabled={st.design !== 'ok'}>
            <Icon name="check" size={14} /> Validar para fabricación
          </button>
          {st.design !== 'ok' && <p className="small warn-text">El modelo tiene errores de construcción: corrígelos en Diseño.</p>}
        </div>
      ) : (
        <div className="stage-actions row">
          <button className="btn btn-primary" onClick={() => setStage('fem')}>
            Ir a FEM <Icon name="chevron" size={12} />
          </button>
          <button className="btn ghost" onClick={clearDfm}>
            Retirar validación
          </button>
        </div>
      )}

      <div className="stage-soon">
        <Icon name="shield" size={14} />
        <div className="small">
          <strong>Comprobaciones automáticas (próximamente)</strong>
          <div className="muted">
            Espesores mínimos, distancias de taladros a bordes, radios de doblado, accesibilidad de herramienta y las reglas de vuestros
            documentos de fabricación.
          </div>
        </div>
      </div>
    </div>
  )
}
