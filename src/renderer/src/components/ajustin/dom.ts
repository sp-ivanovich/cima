/** DOM side of Ajustín: finding `data-tour` targets and following them on screen. */
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { Placement, Rect, Size } from './layout'

/** Position of the bubble's arrow (a 14 px rotated square) on the edge that faces the target. */
export function arrowStyle(p: Placement): CSSProperties | undefined {
  if (p.arrow === null) return undefined
  switch (p.side) {
    case 'right':
      return { left: -7, top: p.arrow - 7 }
    case 'left':
      return { right: -7, top: p.arrow - 7 }
    case 'bottom':
      return { top: -7, left: p.arrow - 7 }
    case 'top':
      return { bottom: -7, left: p.arrow - 7 }
    default:
      return undefined
  }
}

export function rectOf(el: Element): Rect {
  const r = el.getBoundingClientRect()
  return { x: r.left, y: r.top, w: r.width, h: r.height }
}

export function viewSize(): Size {
  return { w: window.innerWidth, h: window.innerHeight }
}

/** Elements with `data-tour="<id>"` that are currently rendered with some size. */
export function findTargets(ids: readonly string[] | undefined): HTMLElement[] {
  const out: HTMLElement[] = []
  for (const id of ids ?? []) {
    for (const el of document.querySelectorAll<HTMLElement>(`[data-tour="${CSS.escape(id)}"]`)) {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) out.push(el)
    }
  }
  return out
}

/** True while a modal surface of the app is open (no offer or tips over it). */
export function appBusyWithOverlay(ui: { settingsOpen: boolean; helpOpen: boolean; templatesOpen: boolean; confirm: unknown }): boolean {
  return ui.settingsOpen || ui.helpOpen || ui.templatesOpen || !!ui.confirm || !!document.querySelector('.splash, .sheet-viewer')
}

/**
 * Value recomputed on every animation frame while `active` (layout that follows its targets through window
 * resizes, panel drags, tab switches and late renders); the component re-renders only when it changes.
 */
export function useFrameValue<T>(compute: (prev: T | null) => T, equal: (a: T, b: T) => boolean, deps: readonly unknown[], active = true): T | null {
  const [value, setValue] = useState<T | null>(null)
  const computeRef = useRef(compute)
  const equalRef = useRef(equal)
  computeRef.current = compute
  equalRef.current = equal

  useLayoutEffect(() => {
    if (!active) return
    let raf = 0
    let last: T | null = null
    const frame = () => {
      const v = computeRef.current(last)
      if (last === null || !equalRef.current(last, v)) {
        last = v
        setValue(v)
      }
      raf = requestAnimationFrame(frame)
    }
    frame()
    return () => cancelAnimationFrame(raf)
  }, [active, ...deps])

  return value
}
