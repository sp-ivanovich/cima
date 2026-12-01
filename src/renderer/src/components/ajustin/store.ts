/** Ajustín state: tour (step), first-launch offer and the queue of one-time tips, with persisted progress. */
import { create } from 'zustand'
import { useUi } from '../../store/ui'
import { TOUR_STEPS } from './steps'
import { TIPS, TIP_MAX_WAIT_MS, type TipId } from './tips'
import {
  clampIndex,
  loadProgress,
  nextIndex,
  prevIndex,
  progressAtStep,
  progressOnClose,
  progressOnFinish,
  progressOnOfferAnswer,
  progressOnOfferShown,
  progressOnTip,
  saveProgress,
  type AjustinProgress,
  type KeyValueStore,
} from './tour'

function storage(): KeyValueStore | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export type AjustinMode = 'idle' | 'offer' | 'tour'

interface QueuedTip {
  id: TipId
  at: number
}

interface AjustinState {
  progress: AjustinProgress
  mode: AjustinMode
  /** Current tour step. */
  index: number
  /** Tip on screen (seq changes on every new tip so the bubble restarts its timer). */
  tip: { id: TipId; seq: number } | null
  queue: QueuedTip[]
  startTour(at?: number): void
  goTo(index: number): void
  next(): void
  prev(): void
  /** Leaves the tour early (X / Esc); the launcher then offers to continue. */
  closeTour(): void
  finishTour(): void
  showOffer(): void
  /** Hides the offer without an answer (it may be offered again in a later session). */
  hideOffer(): void
  answerOffer(start: boolean): void
  queueTip(id: TipId): void
  /** Shows the next queued tip that is still relevant. */
  showNextTip(stillValid: (id: TipId) => boolean): void
  dismissTip(): void
  /** Lets the one-time tips appear again. */
  resetTips(): void
}

let tipSeq = 0

export const useAjustin = create<AjustinState>((set, get) => {
  const commit = (progress: AjustinProgress) => {
    saveProgress(storage(), progress)
    return progress
  }
  return {
    progress: loadProgress(storage()),
    mode: 'idle',
    index: 0,
    tip: null,
    queue: [],

    startTour(at = 0) {
      const ui = useUi.getState()
      if (ui.settingsOpen) ui.setSettingsOpen(false)
      if (ui.helpOpen) ui.setHelpOpen(false)
      if (ui.templatesOpen) ui.setTemplatesOpen(false)
      const index = clampIndex(at, TOUR_STEPS.length)
      set({ mode: 'tour', index, tip: null, progress: commit(progressAtStep(get().progress, TOUR_STEPS, index)) })
    },

    goTo(i) {
      if (get().mode !== 'tour') return
      const index = clampIndex(i, TOUR_STEPS.length)
      set({ index, progress: commit(progressAtStep(get().progress, TOUR_STEPS, index)) })
    },

    next() {
      const n = nextIndex(get().index, TOUR_STEPS.length)
      if (n === 'done') get().finishTour()
      else get().goTo(n)
    },

    prev() {
      get().goTo(prevIndex(get().index, TOUR_STEPS.length))
    },

    closeTour() {
      const s = get()
      if (s.mode !== 'tour') return
      set({ mode: 'idle', progress: commit(progressOnClose(s.progress, TOUR_STEPS, s.index)) })
    },

    finishTour() {
      if (get().mode !== 'tour') return
      set({ mode: 'idle', index: 0, progress: commit(progressOnFinish(get().progress)) })
    },

    showOffer() {
      if (get().mode !== 'idle') return
      set({ mode: 'offer', tip: null, progress: commit(progressOnOfferShown(get().progress)) })
    },

    hideOffer() {
      if (get().mode === 'offer') set({ mode: 'idle' })
    },

    answerOffer(start) {
      set({ mode: 'idle', progress: commit(progressOnOfferAnswer(get().progress)) })
      if (start) get().startTour(0)
      else set((s) => ({ queue: [{ id: 'later', at: Date.now() }, ...s.queue.filter((q) => q.id !== 'later')] }))
    },

    queueTip(id) {
      const s = get()
      if (TIPS[id].once && s.progress.tips.includes(id)) return
      if (s.tip?.id === id || s.queue.some((q) => q.id === id)) return
      set({ queue: [...s.queue, { id, at: Date.now() }] })
    },

    showNextTip(stillValid) {
      const s = get()
      if (s.tip || s.mode !== 'idle') return
      const now = Date.now()
      const queue = s.queue.filter((q) => now - q.at < TIP_MAX_WAIT_MS && !(TIPS[q.id].once && s.progress.tips.includes(q.id)))
      let shown: QueuedTip | undefined
      while (queue.length && !shown) {
        const q = queue.shift()!
        if (stillValid(q.id)) shown = q
      }
      if (!shown) {
        if (queue.length !== s.queue.length) set({ queue })
        return
      }
      set({
        queue,
        tip: { id: shown.id, seq: ++tipSeq },
        progress: TIPS[shown.id].once ? commit(progressOnTip(s.progress, shown.id)) : s.progress,
      })
    },

    dismissTip() {
      if (get().tip) set({ tip: null })
    },

    resetTips() {
      set({ progress: commit({ ...get().progress, tips: [] }) })
    },
  }
})
