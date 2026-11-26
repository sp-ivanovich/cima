/**
 * Global tooltip layer for elements with a `data-tip` attribute.
 *
 * Tooltips are drawn in a single fixed-position element at the root, so they are never clipped by
 * panels with overflow (tree, parameters, CATIA tab, chat) and are kept inside the window.
 * `data-tip-pos="top"` prefers showing above the element; otherwise below (flipping when needed).
 */
import { useEffect, useRef, useState } from 'react'

const DELAY_MS = 450
const GAP = 6
const MARGIN = 8

interface TipState {
  text: string
  x: number
  y: number
  visible: boolean
}

export function TooltipLayer() {
  const [tip, setTip] = useState<TipState | null>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const target = useRef<HTMLElement | null>(null)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    const hide = () => {
      window.clearTimeout(timer.current)
      target.current = null
      setTip(null)
    }
    const over = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.('[data-tip]') as HTMLElement | null
      if (el === target.current) return
      hide()
      if (!el || (el as HTMLButtonElement).disabled) return
      const text = el.getAttribute('data-tip')
      if (!text) return
      target.current = el
      timer.current = window.setTimeout(() => {
        if (target.current !== el || !el.isConnected) return
        // Measured and positioned in the layout effect below.
        setTip({ text, x: -9999, y: -9999, visible: false })
      }, DELAY_MS)
    }
    document.addEventListener('pointerover', over)
    document.addEventListener('pointerdown', hide, true)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('blur', hide)
    window.addEventListener('keydown', hide)
    return () => {
      document.removeEventListener('pointerover', over)
      document.removeEventListener('pointerdown', hide, true)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('blur', hide)
      window.removeEventListener('keydown', hide)
      window.clearTimeout(timer.current)
    }
  }, [])

  // Position once the tooltip has been rendered (its size is known), clamped to the window.
  useEffect(() => {
    if (!tip || tip.visible || !tipRef.current || !target.current) return
    const r = target.current.getBoundingClientRect()
    const t = tipRef.current.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const preferTop = target.current.getAttribute('data-tip-pos') === 'top'
    const below = r.bottom + GAP
    const above = r.top - GAP - t.height
    let y = preferTop ? above : below
    if (preferTop && y < MARGIN) y = below
    if (!preferTop && y + t.height > vh - MARGIN) y = above
    y = Math.max(MARGIN, Math.min(y, vh - MARGIN - t.height))
    let x = r.left + r.width / 2 - t.width / 2
    x = Math.max(MARGIN, Math.min(x, vw - MARGIN - t.width))
    setTip({ ...tip, x, y, visible: true })
  }, [tip])

  if (!tip) return null
  return (
    <div
      ref={tipRef}
      className={`tooltip-layer${tip.visible ? ' visible' : ''}`}
      style={{ left: tip.x, top: tip.y }}
      role="tooltip"
    >
      {tip.text}
    </div>
  )
}
