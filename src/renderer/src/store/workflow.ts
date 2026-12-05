/**
 * Workflow stages (Diseño → DFM → FEM): which stage the user is in, the DFM validation of the current model,
 * and the gate to FEM (validated design, or the user chose to go on without validation for this session).
 */
import { create } from 'zustand'
import { modelKey, type Stage, type StageValidation, type WorkflowData } from '@shared/workflow'
import { effectiveModel, useModel } from './model'
import { useUi } from './ui'

interface WorkflowState {
  stage: Stage
  dfm: StageValidation | null
  /** The user chose to analyse without DFM validation (until the model changes). */
  femWithoutDfm: string | null
  /** modelKey() of the model whose FEM results are on screen (set by the FEM module). */
  femResultKey: string | null
  setStage(stage: Stage): void
  validateDfm(note?: string): void
  clearDfm(): void
  allowFemWithoutDfm(): void
  setFemResultKey(key: string | null): void
  load(data: WorkflowData | null | undefined): void
  data(): WorkflowData
}

/** Key of the model currently on screen (with slider values), or null without a model. */
export function currentModelKey(): string | null {
  const { model, overrides } = useModel.getState()
  return model ? modelKey(effectiveModel(model, overrides)) : null
}

export const useWorkflow = create<WorkflowState>((set, get) => ({
  stage: 'design',
  dfm: null,
  femWithoutDfm: null,
  femResultKey: null,

  setStage(stage) {
    set({ stage })
  },

  validateDfm(note) {
    const key = currentModelKey()
    if (!key) return
    const m = useModel.getState()
    const n = m.versions.findIndex((v) => v.id === m.currentVersionId)
    set({
      dfm: {
        modelKey: key,
        ...(n >= 0 ? { version: `v${n + 1}` } : {}),
        at: new Date().toISOString(),
        by: 'user',
        ...(note?.trim() ? { note: note.trim() } : {}),
      },
    })
    useModel.getState().markDirty()
  },

  clearDfm() {
    set({ dfm: null })
    useModel.getState().markDirty()
  },

  allowFemWithoutDfm() {
    set({ femWithoutDfm: currentModelKey() })
  },

  setFemResultKey(key) {
    set({ femResultKey: key })
  },

  load(data) {
    set({ dfm: data?.dfm ?? null, femWithoutDfm: null, femResultKey: null, stage: 'design' })
  },

  data() {
    return { dfm: get().dfm }
  },
}))

/** Status of every stage for the current model. */
export interface StageStatus {
  design: 'empty' | 'ok' | 'error'
  dfm: 'pending' | 'valid' | 'stale'
  fem: 'locked' | 'ready' | 'done'
}

export function stageStatus(): StageStatus {
  const m = useModel.getState()
  const w = useWorkflow.getState()
  const key = currentModelKey()
  const result = m.build.result
  const design: StageStatus['design'] = !m.model
    ? 'empty'
    : result?.parts.some((p) => p.error || p.features.some((f) => f.status === 'error'))
      ? 'error'
      : 'ok'
  const dfm: StageStatus['dfm'] = !w.dfm ? 'pending' : w.dfm.modelKey === key ? 'valid' : 'stale'
  const unlocked = !!key && (dfm === 'valid' || w.femWithoutDfm === key)
  const fem: StageStatus['fem'] = !unlocked ? 'locked' : w.femResultKey === key ? 'done' : 'ready'
  return { design, dfm, fem }
}

// Opening a tab of the design stage (tour, "Siguiente: plano" links...) brings the design stage back.
useUi.subscribe((s, prev) => {
  if (s.rightTab !== prev.rightTab && useWorkflow.getState().stage !== 'design') useWorkflow.setState({ stage: 'design' })
})
