/**
 * Ajustín's tour logic, free of React and of the DOM (unit tested): step model, navigation, what the
 * launcher offers, and the progress remembered between sessions (localStorage key `cima.ajustin`).
 */
import type { RightTab } from '../../store/ui'

export type Side = 'top' | 'bottom' | 'left' | 'right'

export interface TourStep {
  id: string
  title: string
  text: string
  /** data-tour ids of the element(s) to show; the spotlight covers every one that is on screen. */
  target?: string[]
  /** Tried when none of `target` is on screen (e.g. an older layout). */
  fallback?: string[]
  /** 'panel': spotlight the whole panel that holds the target (the target itself gets a pulse ring). */
  spot?: 'target' | 'panel'
  /** Right-panel tab the step needs. */
  tab?: RightTab
  /** Preferred sides of the bubble, in order. */
  sides?: Side[]
}

/** What is remembered between sessions. */
export interface AjustinProgress {
  /** The first-launch offer got an answer (Empezar / Ahora no) or the tour was opened another way. */
  offered: boolean
  /** Launches in which the offer was shown and ignored (it stops being offered after MAX_OFFERS). */
  offerShown: number
  /** Step where the user left the tour early (null: never started, finished, or left at the welcome). */
  stepId: string | null
  /** The tour was completed at least once. */
  done: boolean
  /** One-time tips already shown. */
  tips: string[]
}

export const PROGRESS_KEY = 'cima.ajustin'
export const MAX_OFFERS = 3

export const EMPTY_PROGRESS: AjustinProgress = { offered: false, offerShown: 0, stepId: null, done: false, tips: [] }

/** The subset of Storage used here (localStorage in the app, a map in tests). */
export interface KeyValueStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function loadProgress(store: KeyValueStore | null): AjustinProgress {
  try {
    const raw = store?.getItem(PROGRESS_KEY)
    if (!raw) return { ...EMPTY_PROGRESS, tips: [] }
    const v = JSON.parse(raw) as Partial<AjustinProgress> | null
    if (!v || typeof v !== 'object') return { ...EMPTY_PROGRESS, tips: [] }
    return {
      offered: v.offered === true,
      offerShown: Number.isFinite(v.offerShown) ? Math.max(0, Math.floor(v.offerShown as number)) : 0,
      stepId: typeof v.stepId === 'string' ? v.stepId : null,
      done: v.done === true,
      tips: Array.isArray(v.tips) ? v.tips.filter((x): x is string => typeof x === 'string') : [],
    }
  } catch {
    return { ...EMPTY_PROGRESS, tips: [] }
  }
}

export function saveProgress(store: KeyValueStore | null, p: AjustinProgress): void {
  try {
    store?.setItem(PROGRESS_KEY, JSON.stringify(p))
  } catch {
    /* storage unavailable or full: the tour still works for this session */
  }
}

// ------------------------------------------------------------------------------------------ navigation

export function clampIndex(i: number, count: number): number {
  if (count <= 0) return 0
  return Math.max(0, Math.min(count - 1, Math.floor(Number.isFinite(i) ? i : 0)))
}

/** Next step, or 'done' after the last one. */
export function nextIndex(i: number, count: number): number | 'done' {
  return i + 1 >= count ? 'done' : clampIndex(i + 1, count)
}

export function prevIndex(i: number, count: number): number {
  return clampIndex(i - 1, count)
}

export function isLast(i: number, count: number): boolean {
  return i >= count - 1
}

/** "Paso 3 de 11". */
export function stepLabel(i: number, count: number): string {
  return `Paso ${clampIndex(i, count) + 1} de ${count}`
}

// ------------------------------------------------------------------------------------------ progress

/** Index where "Continuar" resumes, or null when there is nothing to resume. */
export function resumeIndex(steps: readonly TourStep[], p: AjustinProgress): number | null {
  if (!p.stepId) return null
  const i = steps.findIndex((s) => s.id === p.stepId)
  return i > 0 ? i : null
}

/** What the launcher does: start from the beginning, or ask "continuar / empezar de nuevo". */
export function launcherMode(steps: readonly TourStep[], p: AjustinProgress): 'start' | 'resume' {
  return resumeIndex(steps, p) === null ? 'start' : 'resume'
}

/** First-launch offer: until it gets an answer, at most MAX_OFFERS launches. */
export function shouldOffer(p: AjustinProgress): boolean {
  return !p.offered && !p.done && p.offerShown < MAX_OFFERS
}

/** The tour is showing step i (also remembers it in case the user leaves). */
export function progressAtStep(p: AjustinProgress, steps: readonly TourStep[], i: number): AjustinProgress {
  const step = steps[clampIndex(i, steps.length)]
  return { ...p, offered: true, stepId: step && i > 0 ? step.id : null }
}

/** The user closed the tour early (X / Esc) on step i: the launcher will offer to continue. */
export function progressOnClose(p: AjustinProgress, steps: readonly TourStep[], i: number): AjustinProgress {
  return progressAtStep(p, steps, i)
}

export function progressOnFinish(p: AjustinProgress): AjustinProgress {
  return { ...p, offered: true, done: true, stepId: null }
}

export function progressOnOfferShown(p: AjustinProgress): AjustinProgress {
  return { ...p, offerShown: p.offerShown + 1 }
}

export function progressOnOfferAnswer(p: AjustinProgress): AjustinProgress {
  return { ...p, offered: true }
}

export function progressOnTip(p: AjustinProgress, id: string): AjustinProgress {
  return p.tips.includes(id) ? p : { ...p, tips: [...p.tips, id] }
}
