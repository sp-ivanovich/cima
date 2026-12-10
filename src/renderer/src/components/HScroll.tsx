/**
 * Horizontal strip that scrolls instead of growing: soft fades and arrow buttons on the overflowing sides, the
 * vertical mouse wheel scrolls it sideways (until an end is reached, then the page scrolls), and it is reachable
 * with the keyboard (Tab, then ←/→, Inicio/Fin).
 */
import { Children, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Icon } from './Icon'

export function HScroll({
  children,
  label,
  className,
  followEnd,
}: {
  children: ReactNode
  label: string
  className?: string
  /** Scroll to the end when items are added (the newest attachment stays visible). */
  followEnd?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const count = Children.count(children)
  const lastCount = useRef(count)

  const measure = useCallback(() => {
    const el = ref.current
    if (!el) return
    const left = el.scrollLeft > 1
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }))
  }, [])

  // Children change (thumbnails added / removed / loaded): re-measure.
  useLayoutEffect(measure)

  useLayoutEffect(() => {
    const el = ref.current
    if (followEnd && el && count > lastCount.current) el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' })
    lastCount.current = count
  }, [count, followEnd])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1 || e.ctrlKey) return
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return // trackpads already scroll sideways
      const max = el.scrollWidth - el.clientWidth
      if ((e.deltaY < 0 && el.scrollLeft <= 0) || (e.deltaY > 0 && el.scrollLeft >= max - 1)) return
      e.preventDefault()
      el.scrollLeft += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    // Images decode after mount: their width changes the overflow.
    const onLoad = () => measure()
    el.addEventListener('load', onLoad, true)
    el.addEventListener('loadedmetadata', onLoad, true)
    return () => {
      ro.disconnect()
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('load', onLoad, true)
      el.removeEventListener('loadedmetadata', onLoad, true)
    }
  }, [measure])

  const page = (dir: -1 | 1) => {
    const el = ref.current
    if (el) el.scrollBy({ left: dir * Math.max(80, el.clientWidth * 0.8), behavior: 'smooth' })
  }

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    const el = e.currentTarget
    const step = 120
    if (e.key === 'ArrowRight') el.scrollBy({ left: step, behavior: 'smooth' })
    else if (e.key === 'ArrowLeft') el.scrollBy({ left: -step, behavior: 'smooth' })
    else if (e.key === 'Home') el.scrollTo({ left: 0, behavior: 'smooth' })
    else if (e.key === 'End') el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' })
    else return
    e.preventDefault()
  }

  const overflow = edges.left || edges.right
  return (
    <div className={`hscroll${edges.left ? ' fade-l' : ''}${edges.right ? ' fade-r' : ''}${className ? ` ${className}` : ''}`}>
      <div
        ref={ref}
        className="hscroll-track"
        role="group"
        aria-label={label}
        tabIndex={overflow ? 0 : -1}
        onScroll={measure}
        onKeyDown={onKey}
      >
        {children}
      </div>
      {edges.left && (
        <button type="button" className="hscroll-btn prev" tabIndex={-1} aria-hidden onClick={() => page(-1)}>
          <Icon name="chevron" size={11} className="flip" />
        </button>
      )}
      {edges.right && (
        <button type="button" className="hscroll-btn next" tabIndex={-1} aria-hidden onClick={() => page(1)}>
          <Icon name="chevron" size={11} />
        </button>
      )}
    </div>
  )
}
