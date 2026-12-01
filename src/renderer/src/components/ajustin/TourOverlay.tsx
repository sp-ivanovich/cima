/**
 * The guided tour: dimmed backdrop with a cut-out around the element of the step (it glides between
 * targets), and Ajustín's speech bubble next to it. Exit at any step with the X or Esc; ← → navigate.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { useUi } from '../../store/ui'
import { Icon } from '../Icon'
import { AjustinAvatar, type AvatarHandle } from './AjustinAvatar'
import { arrowStyle, findTargets, rectOf, useFrameValue, viewSize } from './dom'
import { gazeFor, placeBubble, sameRect, spotRect, unionRect, type Placement, type Rect } from './layout'
import { TOUR_STEPS } from './steps'
import { useAjustin } from './store'
import { isLast, stepLabel } from './tour'

interface TourLayout {
  /** Cut-out of the backdrop (null: no target, everything dimmed). */
  spot: Rect | null
  /** Element explained inside a spotlighted panel (pulse ring). */
  focus: Rect | null
  place: Placement
  radius: number
}

/** A target can appear a moment after the step switched the right-panel tab. */
const WAIT_FOR_TARGET_MS = 450

function sameLayout(a: TourLayout, b: TourLayout): boolean {
  return (
    sameRect(a.spot, b.spot) &&
    sameRect(a.focus, b.focus) &&
    a.place.x === b.place.x &&
    a.place.y === b.place.y &&
    a.place.side === b.place.side &&
    a.place.arrow === b.place.arrow &&
    a.radius === b.radius
  )
}

const box = (r: Rect): CSSProperties => ({ left: r.x, top: r.y, width: r.w, height: r.h })

export function TourOverlay() {
  const index = useAjustin((s) => s.index)
  const next = useAjustin((s) => s.next)
  const prev = useAjustin((s) => s.prev)
  const close = useAjustin((s) => s.closeTour)
  const count = TOUR_STEPS.length
  const step = TOUR_STEPS[index] ?? TOUR_STEPS[0]!
  const last = isLast(index, count)
  const bubbleRef = useRef<HTMLDivElement>(null)
  const avatarRef = useRef<AvatarHandle>(null)
  const primaryRef = useRef<HTMLButtonElement>(null)
  const stepStart = useRef(0)
  const [nudge, setNudge] = useState(0)

  // Before measuring: the step's tab and the clock that waits for late targets.
  useLayoutEffect(() => {
    stepStart.current = performance.now()
    if (step.tab && useUi.getState().rightTab !== step.tab) useUi.getState().setRightTab(step.tab)
  }, [step])

  const layout = useFrameValue<TourLayout>(
    (prevLayout) => {
      const view = viewSize()
      let els = findTargets(step.target)
      if (!els.length) els = findTargets(step.fallback)
      const target = unionRect(els.map(rectOf))
      if (!target && prevLayout && performance.now() - stepStart.current < WAIT_FOR_TARGET_MS) return prevLayout
      const panel = step.spot === 'panel' && els[0] ? els[0].closest('aside, main') : null
      const spot = panel ? spotRect(rectOf(panel), 0, view) : spotRect(target, 6, view)
      const focus = panel ? spotRect(target, 2, view) : null
      const b = bubbleRef.current
      const size = b ? { w: b.offsetWidth, h: b.offsetHeight } : { w: 380, h: 180 }
      return { spot, focus, place: placeBubble(spot, size, view, step.sides, focus), radius: panel ? 10 : 9 }
    },
    sameLayout,
    [step],
  )

  // Ajustín talks on every step, looks at what he explains and celebrates at the end.
  useEffect(() => {
    const a = avatarRef.current
    if (!a) return
    a.talk(Math.min(1900, 800 + step.text.length * 7))
    if (!last) return
    const t = window.setTimeout(() => avatarRef.current?.cheer(), 900)
    return () => window.clearTimeout(t)
  }, [step, last])

  const side = layout?.place.side
  useEffect(() => {
    if (!side) return
    const g = gazeFor(side)
    avatarRef.current?.look(g.x * 0.8, g.y * 0.8)
  }, [side])

  // Focus on the main button of each step (once the bubble is placed and visible); give it back at the end.
  const placed = !!layout
  useEffect(() => {
    if (placed) primaryRef.current?.focus({ preventScroll: true })
  }, [index, placed])
  const [focusBefore] = useState(() => document.activeElement as HTMLElement | null)
  useEffect(
    () => () => {
      if (focusBefore?.isConnected) focusBefore.focus({ preventScroll: true })
    },
    [focusBefore],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close()
      } else if (e.key === 'F1') {
        // Help would open underneath the tour.
        e.preventDefault()
        e.stopPropagation()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        next()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        prev()
      } else if (e.key === 'Tab') {
        // Keep the focus inside the bubble.
        const items = [...(bubbleRef.current?.querySelectorAll<HTMLElement>('button') ?? [])]
        if (!items.length) return
        const i = items.indexOf(document.activeElement as HTMLElement)
        e.preventDefault()
        items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length]!.focus()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [close, next, prev])

  useEffect(() => {
    if (!nudge) return
    const t = window.setTimeout(() => setNudge(0), 450)
    return () => window.clearTimeout(t)
  }, [nudge])

  const place = layout?.place
  const spot = layout?.spot ?? null
  // The bubble glides between steps, but must not glide in from the corner when it first appears.
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (!place || settled) return
    const r = requestAnimationFrame(() => setSettled(true))
    return () => cancelAnimationFrame(r)
  }, [place, settled])

  return (
    <div className="ajt-tour">
      <div className="ajt-catch" onPointerDown={(e) => (e.preventDefault(), setNudge((n) => n + 1))} />
      <div
        className={`ajt-spot${spot ? '' : ' off'}`}
        style={spot ? { ...box(spot), borderRadius: layout!.radius } : { left: '50%', top: '50%', width: 0, height: 0 }}
      />
      {layout?.focus && <div className="ajt-focus" style={box(layout.focus)} />}
      <div
        ref={bubbleRef}
        className={`ajt-card ajt-bubble${place ? '' : ' measuring'}${settled ? ' settled' : ''}${nudge ? ' nudge' : ''}`}
        style={place ? { transform: `translate3d(${place.x}px, ${place.y}px, 0)` } : undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ajt-tour-title"
        aria-describedby="ajt-tour-text"
      >
        {place && place.arrow !== null && <span className={`ajt-arrow at-${place.side}`} style={arrowStyle(place)} />}
        <AjustinAvatar ref={avatarRef} className="ajt-stage" />
        <div className="ajt-content">
          <div key={index} className="ajt-text">
            <div className="ajt-count">{stepLabel(index, count)}</div>
            <h2 id="ajt-tour-title">{step.title}</h2>
            <p id="ajt-tour-text">{step.text}</p>
          </div>
          <div className="ajt-foot">
            {index > 0 && (
              <button className="btn btn-sm ghost" onClick={prev}>
                Anterior
              </button>
            )}
            <button ref={primaryRef} className="btn btn-sm btn-primary" onClick={next}>
              {index === 0 ? 'Empezar' : last ? '¡A diseñar!' : 'Siguiente'}
              {!last && <Icon name="chevron" size={12} />}
            </button>
          </div>
        </div>
        <button className="ajt-close" onClick={close} aria-label="Cerrar el tutorial" data-tip="Cerrar el tutorial (Esc)" data-tip-pos="top">
          <Icon name="close" size={12} />
        </button>
        <div className="ajt-progress" aria-hidden>
          <i style={{ width: `${((index + 1) / count) * 100}%` }} />
        </div>
      </div>
    </div>
  )
}
