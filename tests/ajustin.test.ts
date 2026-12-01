import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EMPTY_PROGRESS,
  MAX_OFFERS,
  PROGRESS_KEY,
  clampIndex,
  isLast,
  launcherMode,
  loadProgress,
  nextIndex,
  prevIndex,
  progressAtStep,
  progressOnClose,
  progressOnFinish,
  progressOnOfferAnswer,
  progressOnOfferShown,
  progressOnTip,
  resumeIndex,
  saveProgress,
  shouldOffer,
  stepLabel,
  type KeyValueStore,
} from '../src/renderer/src/components/ajustin/tour'
import { GAP, MARGIN, gazeFor, placeBubble, spotRect, unionRect } from '../src/renderer/src/components/ajustin/layout'
import { TOUR_STEPS } from '../src/renderer/src/components/ajustin/steps'
import { TIPS, catiaConnected, catiaSendSucceeded, isSendLog, modelBuilt, referenceLoaded } from '../src/renderer/src/components/ajustin/tips'

class MemoryStore implements KeyValueStore {
  data = new Map<string, string>()
  getItem(k: string) {
    return this.data.get(k) ?? null
  }
  setItem(k: string, v: string) {
    this.data.set(k, v)
  }
}

const N = TOUR_STEPS.length
const view = { w: 1480, h: 900 }
const bubble = { w: 380, h: 170 }

describe('Ajustín tour: navigation', () => {
  it('moves forward, finishes after the last step and never goes below the first', () => {
    expect(nextIndex(0, N)).toBe(1)
    expect(nextIndex(N - 2, N)).toBe(N - 1)
    expect(nextIndex(N - 1, N)).toBe('done')
    expect(prevIndex(3, N)).toBe(2)
    expect(prevIndex(0, N)).toBe(0)
    expect(isLast(N - 1, N)).toBe(true)
    expect(isLast(0, N)).toBe(false)
  })

  it('clamps any index into the step list', () => {
    expect(clampIndex(-4, N)).toBe(0)
    expect(clampIndex(99, N)).toBe(N - 1)
    expect(clampIndex(Number.NaN, N)).toBe(0)
    expect(clampIndex(2.7, N)).toBe(2)
    expect(clampIndex(5, 0)).toBe(0)
  })

  it('labels the step as "Paso i de n"', () => {
    expect(stepLabel(2, 10)).toBe('Paso 3 de 10')
    expect(stepLabel(0, N)).toBe(`Paso 1 de ${N}`)
  })
})

describe('Ajustín tour: steps', () => {
  it('has unique ids, a welcome without target and a target for every other step', () => {
    const ids = TOUR_STEPS.map((s) => s.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(TOUR_STEPS[0]!.target).toBeUndefined()
    for (const s of TOUR_STEPS.slice(1)) expect(s.target?.length, s.id).toBeGreaterThan(0)
  })

  it('uses real right-panel tabs, follows the tab strip (CATIA before Plano) and keeps texts short', () => {
    const tabs = TOUR_STEPS.filter((s) => s.tab).map((s) => s.tab)
    expect(tabs).toEqual(['params', 'tree', 'catia', 'drawing'])
    for (const s of TOUR_STEPS.filter((x) => x.tab)) expect(s.target).toContain(`tab-${s.tab}`)
    for (const s of TOUR_STEPS) {
      expect(s.title.length, s.id).toBeLessThanOrEqual(40)
      expect(s.text.length, s.id).toBeLessThanOrEqual(240)
    }
    expect(TOUR_STEPS.at(-1)!.target).toContain('ajustin')
  })
})

describe('Ajustín tour: remembered progress', () => {
  it('starts empty and survives missing, corrupt or odd storage', () => {
    expect(loadProgress(null)).toEqual(EMPTY_PROGRESS)
    const store = new MemoryStore()
    expect(loadProgress(store)).toEqual(EMPTY_PROGRESS)
    store.setItem(PROGRESS_KEY, '{not json')
    expect(loadProgress(store)).toEqual(EMPTY_PROGRESS)
    store.setItem(PROGRESS_KEY, JSON.stringify({ offered: 'yes', offerShown: -3, stepId: 4, tips: ['a', 7, 'b'] }))
    expect(loadProgress(store)).toEqual({ offered: false, offerShown: 0, stepId: null, done: false, tips: ['a', 'b'] })
    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('full')
      },
    }
    expect(loadProgress(broken)).toEqual(EMPTY_PROGRESS)
    expect(() => saveProgress(broken, EMPTY_PROGRESS)).not.toThrow()
  })

  it('round-trips through the store', () => {
    const store = new MemoryStore()
    const p = { offered: true, offerShown: 1, stepId: 'catia', done: false, tips: ['first-model'] }
    saveProgress(store, p)
    expect(loadProgress(store)).toEqual(p)
  })

  it('offers to continue after leaving early, and to start again otherwise', () => {
    const catia = TOUR_STEPS.findIndex((s) => s.id === 'catia')
    const left = progressOnClose(EMPTY_PROGRESS, TOUR_STEPS, catia)
    expect(left.offered).toBe(true)
    expect(launcherMode(TOUR_STEPS, left)).toBe('resume')
    expect(resumeIndex(TOUR_STEPS, left)).toBe(catia)
    // Leaving at the welcome: nothing to resume.
    expect(launcherMode(TOUR_STEPS, progressOnClose(EMPTY_PROGRESS, TOUR_STEPS, 0))).toBe('start')
    // Finishing clears the resume point.
    const done = progressOnFinish(left)
    expect(done.done).toBe(true)
    expect(launcherMode(TOUR_STEPS, done)).toBe('start')
    // A step that no longer exists (older version of the tour): start again.
    expect(resumeIndex(TOUR_STEPS, { ...EMPTY_PROGRESS, stepId: 'gone' })).toBeNull()
    // Every visited step is remembered.
    expect(progressAtStep(EMPTY_PROGRESS, TOUR_STEPS, 3).stepId).toBe(TOUR_STEPS[3]!.id)
  })

  it('offers the tour on first launch until it is answered, at most a few times', () => {
    expect(shouldOffer(EMPTY_PROGRESS)).toBe(true)
    expect(shouldOffer(progressOnOfferAnswer(EMPTY_PROGRESS))).toBe(false)
    let p = EMPTY_PROGRESS
    for (let i = 0; i < MAX_OFFERS; i++) p = progressOnOfferShown(p)
    expect(shouldOffer(p)).toBe(false)
    expect(shouldOffer(progressOnFinish(EMPTY_PROGRESS))).toBe(false)
  })

  it('remembers each tip once', () => {
    const p = progressOnTip(progressOnTip(EMPTY_PROGRESS, 'first-model'), 'first-model')
    expect(p.tips).toEqual(['first-model'])
  })
})

describe('Ajustín tour: bubble placement', () => {
  it('centres the bubble when the target is missing', () => {
    const p = placeBubble(null, bubble, view, ['right'])
    expect(p.side).toBe('center')
    expect(p.arrow).toBeNull()
    expect(p.x).toBe((view.w - bubble.w) / 2)
    expect(p.y).toBe((view.h - bubble.h) / 2)
  })

  it('uses the preferred side when it fits and aims the arrow at the target', () => {
    const target = { x: 20, y: 700, w: 380, h: 140 }
    const p = placeBubble(target, bubble, view, ['right', 'top'])
    expect(p.side).toBe('right')
    expect(p.x).toBe(target.x + target.w + GAP)
    expect(p.y + p.arrow!).toBeCloseTo(target.y + target.h / 2, 0)
    expect(gazeFor(p.side)).toEqual({ x: -1, y: 0 })
  })

  it('falls back to another side and keeps the bubble on screen', () => {
    // A tab button in the top-right corner: no room on the right or above.
    const tab = { x: 1300, y: 50, w: 80, h: 30 }
    const p = placeBubble(tab, bubble, view, ['right', 'top'])
    expect(p.side).toBe('bottom')
    expect(p.x + bubble.w).toBeLessThanOrEqual(view.w - MARGIN)
    expect(p.arrow).toBeGreaterThanOrEqual(22)
    expect(p.arrow).toBeLessThanOrEqual(bubble.w - 22)
    expect(p.x + p.arrow!).toBeCloseTo(Math.min(tab.x + tab.w / 2, p.x + bubble.w - 22), 0)
  })

  it('goes inside a target too large to leave room around it', () => {
    const viewer = { x: 10, y: 10, w: view.w - 20, h: view.h - 20 }
    const p = placeBubble(viewer, bubble, view, ['left', 'right'])
    expect(p.side).toBe('inside')
    expect(p.arrow).toBeNull()
    expect(p.y + bubble.h).toBeLessThanOrEqual(viewer.y + viewer.h)
  })

  it('points the arrow at the focused element inside a spotlighted panel', () => {
    const panel = { x: 1100, y: 50, w: 370, h: 840 }
    const tabButton = { x: 1250, y: 60, w: 70, h: 30 }
    const p = placeBubble(panel, bubble, view, ['left'], tabButton)
    expect(p.side).toBe('left')
    expect(p.x + bubble.w).toBe(panel.x - GAP)
    expect(p.y).toBe(MARGIN)
    expect(p.y + p.arrow!).toBeCloseTo(Math.max(tabButton.y + tabButton.h / 2, MARGIN + 22), 0)
  })

  it('builds the spotlight from the targets that are on screen', () => {
    expect(unionRect([])).toBeNull()
    expect(unionRect([{ x: 0, y: 0, w: 0, h: 0 }])).toBeNull()
    expect(unionRect([{ x: 10, y: 10, w: 10, h: 10 }, { x: 40, y: 5, w: 10, h: 10 }])).toEqual({ x: 10, y: 5, w: 40, h: 15 })
    expect(spotRect(null, 6, view)).toBeNull()
    expect(spotRect({ x: 0, y: 0, w: 50, h: 20 }, 6, view)).toEqual({ x: 2, y: 2, w: 54, h: 24 })
    expect(spotRect({ x: -500, y: 10, w: 20, h: 20 }, 6, view)).toBeNull()
  })
})

describe('Ajustín tips: moments', () => {
  it('detects the first successful build, a new CATIA connection and a new reference', () => {
    expect(modelBuilt({ status: 'building', hasModel: true }, { status: 'ok', hasModel: true })).toBe(true)
    expect(modelBuilt({ status: 'ok', hasModel: true }, { status: 'ok', hasModel: true })).toBe(false)
    expect(modelBuilt({ status: 'idle', hasModel: false }, { status: 'error', hasModel: true })).toBe(false)
    expect(catiaConnected(false, true)).toBe(true)
    expect(catiaConnected(true, true)).toBe(false)
    expect(referenceLoaded(null, 'pieza#1')).toBe(true)
    expect(referenceLoaded('pieza#1', 'pieza#1')).toBe(false)
    expect(referenceLoaded('pieza#1', null)).toBe(false)
  })

  it('tells a successful send to CATIA from drawings and failed jobs', () => {
    expect(isSendLog('Enviando «Brida» a CATIA…')).toBe(true)
    expect(isSendLog('Reconstruyendo «Brida» en el documento abierto…')).toBe(true)
    expect(isSendLog('Creando el plano en CATIA (A3, 1:1)…')).toBe(false)
    expect(isSendLog(undefined)).toBe(false)
    const end = (ok: boolean, firstLine: string) => catiaSendSucceeded({ jobId: 'job1' }, { jobId: null, ok, firstLine })
    expect(end(true, 'Enviando «Brida» a CATIA…')).toBe(true)
    expect(end(false, 'Enviando «Brida» a CATIA…')).toBe(false)
    expect(end(true, 'Creando anotaciones 3D (FTA) en la pieza activa de CATIA…')).toBe(false)
    expect(catiaSendSucceeded({ jobId: null }, { jobId: null, ok: true, firstLine: 'Enviando «x» a CATIA…' })).toBe(false)
  })

  it('keeps the pointer to the launcher out of the one-time tips', () => {
    expect(TIPS.later.once).toBe(false)
    for (const t of Object.values(TIPS)) if (t.id !== 'later') expect(t.once).toBe(true)
  })
})

describe('Ajustín store', () => {
  let store: MemoryStore
  beforeEach(() => {
    vi.resetModules()
    store = new MemoryStore()
    vi.stubGlobal('window', { localStorage: store })
  })

  it('walks the tour, persists where the user left and resumes there', async () => {
    const { useAjustin } = await import('../src/renderer/src/components/ajustin/store')
    const a = useAjustin.getState
    a().startTour()
    expect(a().mode).toBe('tour')
    a().next()
    a().next()
    a().prev()
    expect(a().index).toBe(1)
    a().next()
    a().next()
    a().closeTour()
    expect(a().mode).toBe('idle')
    const saved = JSON.parse(store.getItem(PROGRESS_KEY)!)
    expect(saved.stepId).toBe(TOUR_STEPS[3]!.id)
    expect(resumeIndex(TOUR_STEPS, a().progress)).toBe(3)
    a().startTour(resumeIndex(TOUR_STEPS, a().progress)!)
    expect(a().index).toBe(3)
    for (let i = 3; i < N; i++) a().next()
    expect(a().mode).toBe('idle')
    expect(a().progress.done).toBe(true)
    expect(launcherMode(TOUR_STEPS, a().progress)).toBe('start')
  })

  it('answers the offer, queues tips once and drops the ones that no longer apply', async () => {
    const { useAjustin } = await import('../src/renderer/src/components/ajustin/store')
    const a = useAjustin.getState
    a().showOffer()
    expect(a().mode).toBe('offer')
    a().answerOffer(false)
    expect(a().mode).toBe('idle')
    expect(a().progress.offered).toBe(true)
    expect(a().queue[0]!.id).toBe('later')
    a().queueTip('first-model')
    a().queueTip('first-model')
    expect(a().queue.map((q) => q.id)).toEqual(['later', 'first-model'])
    a().showNextTip(() => true)
    expect(a().tip?.id).toBe('later')
    a().showNextTip(() => true) // one at a time
    expect(a().tip?.id).toBe('later')
    a().dismissTip()
    a().showNextTip((id) => id !== 'first-model')
    expect(a().tip).toBeNull()
    expect(a().queue).toEqual([])
    a().queueTip('catia-sent')
    a().showNextTip(() => true)
    expect(a().tip?.id).toBe('catia-sent')
    a().dismissTip()
    a().queueTip('catia-sent')
    expect(a().queue).toEqual([])
    expect(JSON.parse(store.getItem(PROGRESS_KEY)!).tips).toEqual(['catia-sent'])
    a().resetTips()
    a().queueTip('catia-sent')
    expect(a().queue.map((q) => q.id)).toEqual(['catia-sent'])
  })
})
