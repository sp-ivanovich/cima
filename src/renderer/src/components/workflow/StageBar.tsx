/** Top-bar stepper of the workflow: Diseño → DFM → FEM, with the status of each stage for the current model. */
import { STAGES, type Stage } from '@shared/workflow'
import { useModel } from '../../store/model'
import { stageStatus, useWorkflow } from '../../store/workflow'
import { Icon } from '../Icon'
import '../../styles/workflow.css'

export function StageBar() {
  const stage = useWorkflow((s) => s.stage)
  const setStage = useWorkflow((s) => s.setStage)
  // Re-render on everything the statuses depend on.
  useWorkflow((s) => s.dfm)
  useWorkflow((s) => s.femWithoutDfm)
  useWorkflow((s) => s.femResultKey)
  useModel((s) => s.model)
  useModel((s) => s.overrides)
  useModel((s) => s.build.result)
  const st = stageStatus()

  const badge = (id: Stage) => {
    if (id === 'design') return st.design === 'ok' ? 'ok' : st.design === 'error' ? 'warn' : null
    if (id === 'dfm') return st.dfm === 'valid' ? 'ok' : st.dfm === 'stale' ? 'warn' : null
    return st.fem === 'done' ? 'ok' : st.fem === 'locked' ? 'lock' : null
  }
  const tip = (id: Stage, hint: string) => {
    if (id === 'dfm' && st.dfm === 'stale') return `${hint}. El modelo ha cambiado desde la validación.`
    if (id === 'fem' && st.fem === 'locked') return `${hint}. Se desbloquea al validar el diseño en DFM.`
    return hint
  }

  return (
    <nav className="stage-bar" aria-label="Etapas" data-tour="stages">
      {STAGES.map((s, i) => {
        const b = badge(s.id)
        return (
          <div key={s.id} className="stage-wrap">
            {i > 0 && <Icon name="chevron" size={11} className="stage-sep" />}
            <button
              className={`stage ${stage === s.id ? 'on' : ''} ${b === 'lock' ? 'locked' : ''}`}
              onClick={() => setStage(s.id)}
              data-tip={tip(s.id, s.hint)}
              data-tip-pos="bottom"
              aria-current={stage === s.id ? 'step' : undefined}
            >
              <span className="stage-n">{i + 1}</span>
              {s.label}
              {b === 'ok' && <Icon name="check" size={11} className="stage-ok" />}
              {b === 'warn' && <span className="stage-dot warn" />}
            </button>
          </div>
        )
      })}
    </nav>
  )
}
