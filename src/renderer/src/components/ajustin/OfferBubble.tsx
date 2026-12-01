/** First launch: Ajustín pops up at the bottom of the 3D view and offers the tour (non-blocking). */
import { useEffect, useRef } from 'react'
import { useModel } from '../../store/model'
import { AjustinAvatar, type AvatarHandle } from './AjustinAvatar'
import { findTargets, rectOf, useFrameValue, viewSize } from './dom'
import { MARGIN } from './layout'
import { useAjustin } from './store'

interface Pos {
  x: number
  y: number
}

/** An offer left unanswered this long goes away by itself. */
const IGNORED_MS = 75_000

export function OfferBubble() {
  const answer = useAjustin((s) => s.answerOffer)
  const hide = useAjustin((s) => s.hideOffer)
  const cardRef = useRef<HTMLDivElement>(null)
  const avatarRef = useRef<AvatarHandle>(null)

  const pos = useFrameValue<Pos>(
    () => {
      const view = viewSize()
      const anchor = findTargets(['viewer'])[0] ?? document.querySelector('main')
      const c = cardRef.current
      const w = c?.offsetWidth ?? 380
      const h = c?.offsetHeight ?? 150
      if (!anchor) return { x: Math.round((view.w - w) / 2), y: view.h - h - 56 }
      const r = rectOf(anchor)
      // Centred near the bottom of the 3D view, above its corner widgets.
      const x = Math.min(Math.max(MARGIN, r.x + (r.w - w) / 2), view.w - w - MARGIN)
      const y = Math.min(Math.max(MARGIN, r.y + r.h - h - 68), view.h - h - MARGIN)
      return { x: Math.round(x), y: Math.round(y) }
    },
    (a, b) => a.x === b.x && a.y === b.y,
    [],
  )

  useEffect(() => {
    const t = window.setTimeout(() => avatarRef.current?.talk(1500), 380)
    avatarRef.current?.look(0, 0.2)
    return () => window.clearTimeout(t)
  }, [])

  // Ignored, or the user started working without answering: step aside (it may be offered another day).
  useEffect(() => {
    const t = window.setTimeout(hide, IGNORED_MS)
    const stop = useModel.subscribe((s, p) => {
      if (s.model && s.model !== p.model) hide()
    })
    return () => {
      window.clearTimeout(t)
      stop()
    }
  }, [hide])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') answer(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [answer])

  return (
    <div
      ref={cardRef}
      className={`ajt-card ajt-offer${pos ? '' : ' measuring'}`}
      style={pos ? { transform: `translate3d(${pos.x}px, ${pos.y}px, 0)` } : undefined}
      role="dialog"
      aria-labelledby="ajt-offer-title"
      aria-describedby="ajt-offer-text"
    >
      <AjustinAvatar ref={avatarRef} className="ajt-stage" />
      <div className="ajt-content">
        <div className="ajt-text">
          <div className="ajt-count">Nuevo en CIMA</div>
          <h2 id="ajt-offer-title">¡Hola! Soy Ajustín</h2>
          <p id="ajt-offer-text">¿Te enseño CIMA en 2 minutos?</p>
        </div>
        <div className="ajt-foot">
          <button className="btn btn-sm ghost" onClick={() => answer(false)}>
            Ahora no
          </button>
          <button className="btn btn-sm btn-primary" onClick={() => answer(true)}>
            Empezar
          </button>
        </div>
      </div>
    </div>
  )
}
