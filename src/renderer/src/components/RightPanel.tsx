import { useUi, type RightTab } from '../store/ui'
import { useModel } from '../store/model'
import { useCatia } from '../store/catia'
import { ParametersTab } from './ParametersTab'
import { TreeTab } from './TreeTab'
import { CatiaTab } from './CatiaTab'
import { DrawingTab } from './DrawingTab'
import { JsonTab } from './JsonTab'
import { Icon } from './Icon'
import { useWorkflow } from '../store/workflow'
import { DfmPanel } from './workflow/DfmPanel'
import { FemPanel } from './fem/FemPanel'

// CATIA comes before Plano: the CATIA drawing and annotations are made from the part sent to CATIA.
const TABS: Array<{ id: RightTab; label: string; icon: string }> = [
  { id: 'params', label: 'Parámetros', icon: 'sliders' },
  { id: 'tree', label: 'Árbol', icon: 'tree' },
  { id: 'catia', label: 'CATIA', icon: 'bolt' },
  { id: 'drawing', label: 'Plano', icon: 'sheet' },
  { id: 'json', label: 'JSON', icon: 'braces' },
]

export function RightPanel() {
  const stage = useWorkflow((s) => s.stage)
  const tab = useUi((s) => s.rightTab)
  const setTab = useUi((s) => s.setRightTab)
  const nOverrides = useModel((s) => Object.keys(s.overrides).length)
  const hasErrors = useModel((s) => s.build.result?.parts.some((p) => p.features.some((f) => f.status === 'error')) ?? false)
  const jobRunning = useCatia((s) => !!s.jobId)
  // DFM and FEM stages have their own panel; the tabs belong to the design stage.
  if (stage === 'dfm') return <div className="right-panel"><div className="tab-body"><DfmPanel /></div></div>
  if (stage === 'fem') return <div className="right-panel"><div className="tab-body"><FemPanel /></div></div>
  return (
    <div className="right-panel">
      <div className="tabs" data-tour="right-tabs">
        {TABS.map((t) => (
          <button key={t.id} className={`tab ${tab === t.id ? 'on' : ''}`} onClick={() => setTab(t.id)} data-tour={`tab-${t.id}`}>
            <Icon name={t.icon} size={14} />
            {t.label}
            {t.id === 'params' && nOverrides > 0 && <span className="tab-badge">{nOverrides}</span>}
            {t.id === 'tree' && hasErrors && <span className="tab-dot error" />}
            {t.id === 'catia' && jobRunning && <span className="tab-dot busy" />}
          </button>
        ))}
      </div>
      <div className="tab-body">
        {tab === 'params' && <ParametersTab />}
        {tab === 'tree' && <TreeTab />}
        {tab === 'drawing' && <DrawingTab />}
        {tab === 'catia' && <CatiaTab />}
        {tab === 'json' && <JsonTab />}
      </div>
    </div>
  )
}
