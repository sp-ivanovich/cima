/** FEM stage: gate (design validated in DFM, or the user goes on without validation), then the study. */
import { useModel } from '../../store/model'
import { stageStatus, useWorkflow } from '../../store/workflow'
import { Icon } from '../Icon'
import { FemStudy } from './FemStudy'

export function FemPanel() {
  const model = useModel((s) => s.model)
  useModel((s) => s.overrides)
  useModel((s) => s.build.result)
  useWorkflow((s) => s.dfm)
  useWorkflow((s) => s.femWithoutDfm)
  const { setStage, allowFemWithoutDfm } = useWorkflow.getState()
  const st = stageStatus()

  if (!model) {
    return (
      <div className="stage-panel" data-tour="fem-panel">
        <h3>FEM · Cálculo estructural</h3>
        <p className="small muted">No hay modelo. Diséñalo primero en la etapa Diseño.</p>
      </div>
    )
  }
  if (st.fem === 'locked') {
    return (
      <div className="stage-panel" data-tour="fem-panel">
        <h3>FEM · Cálculo estructural</h3>
        <div className={`stage-card ${st.dfm}`}>
          <div className="stage-card-head">
            <Icon name="shield" size={14} /> {st.dfm === 'stale' ? 'El modelo ha cambiado desde la validación DFM' : 'Diseño sin validar para fabricación'}
          </div>
          <div className="small muted">El cálculo se hace sobre el diseño validado en la etapa DFM.</div>
        </div>
        <div className="stage-actions row">
          <button className="btn btn-primary" onClick={() => setStage('dfm')}>
            Ir a DFM
          </button>
          <button className="btn ghost" onClick={allowFemWithoutDfm} data-tip="Para estudios preliminares; la validación sigue pendiente">
            Calcular sin validar
          </button>
        </div>
      </div>
    )
  }
  return <FemStudy />
}
