/** One-time contextual tip: a small non-blocking bubble next to what it talks about; it goes away by itself. */
import { useEffect, useRef, useState } from 'react'
import { useSettings } from '../../store/settings'
import { Icon } from '../Icon'
import { AjustinAvatar, type AvatarHandle } from './AjustinAvatar'
import { arrowStyle, findTargets, rectOf, useFrameValue, viewSize } from './dom'
import { placeBubble, spotRect, type Placement } from './layout'
import { useAjustin } from './store'
import { TIPS, type TipId } from './tips'

export function TipBubble({ id }: { id: TipId }) {
  const def = TIPS[id]
  const dismiss = useAjustin((s) => s.dismissTip)
  const updateSettings = useSettings((s) => s.update)
  const cardRef = useRef<HTMLDivElement>(null)
  const avatarRef = useRef<AvatarHandle>(null)
  const [hover, setHover] = useState(false)
  const [leaving, setLeaving] = useState(false)

  const place = useFrameValue<Placement>(
    () => {
      const view = viewSize()
      const el = findTargets(def.target)[0]
      const c = cardRef.current
      const size = { w: c?.offsetWidth ?? 320, h: c?.offsetHeight ?? 110 }
      if (!el) return { x: Math.round((view.w - size.w) / 2), y: view.h - size.h - 48, side: 'center', arrow: null }
      return placeBubble(spotRect(rectOf(el), 4, view), size, view, def.sides)
    },
    (a, b) => a.x === b.x && a.y === b.y && a.side === b.side && a.arrow === b.arrow,
    [id],
  )

  const leave = () => setLeaving(true)
  const enabled = useSettings((s) => s.settings.viewer.ajustinTips !== false)
  useEffect(() => {
    if (def.once && !enabled) setLeaving(true)
  }, [def.once, enabled])
  useEffect(() => {
    if (!leaving) return
    const t = window.setTimeout(dismiss, 220)
    return () => window.clearTimeout(t)
  }, [leaving, dismiss])

  // Auto-dismiss, paused while the pointer is over the tip.
  const remaining = useRef(def.ms)
  useEffect(() => {
    if (hover || leaving) return
    const start = performance.now()
    const t = window.setTimeout(leave, remaining.current)
    return () => {
      window.clearTimeout(t)
      remaining.current = Math.max(1500, remaining.current - (performance.now() - start))
    }
  }, [hover, leaving])

  useEffect(() => {
    const t = window.setTimeout(() => avatarRef.current?.talk(900), 200)
    return () => window.clearTimeout(t)
  }, [])

  const side = place?.side
  useEffect(() => {
    if (side === 'right') avatarRef.current?.look(-0.8, 0)
    else if (side === 'left') avatarRef.current?.look(0.8, 0)
    else if (side === 'bottom') avatarRef.current?.look(0, 0.8)
    else if (side === 'top') avatarRef.current?.look(0, -0.8)
  }, [side])

  return (
    <div
      ref={cardRef}
      className={`ajt-card ajt-tip${place ? '' : ' measuring'}${leaving ? ' leaving' : ''}`}
      style={place ? { transform: `translate3d(${place.x}px, ${place.y}px, 0)` } : undefined}
      role="status"
      aria-live="polite"
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      {place && place.arrow !== null && <span className={`ajt-arrow at-${place.side}`} style={arrowStyle(place)} />}
      <AjustinAvatar ref={avatarRef} className="ajt-stage" />
      <div className="ajt-content">
        <div className="ajt-text">
          <h2>{def.title}</h2>
          <p>{def.text}</p>
        </div>
        {def.once && (
          <button
            className="ajt-link"
            onClick={() => {
              void updateSettings({ viewer: { ajustinTips: false } })
              leave()
            }}
          >
            No mostrar más consejos
          </button>
        )}
      </div>
      <button className="ajt-close" onClick={leave} aria-label="Cerrar el consejo">
        <Icon name="close" size={11} />
      </button>
    </div>
  )
}
