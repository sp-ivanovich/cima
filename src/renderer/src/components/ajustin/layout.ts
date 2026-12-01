/**
 * Geometry of Ajustín's bubbles (pure, unit tested): spotlight rectangle around the targets and the
 * placement of a bubble next to it, with the arrow aimed at the element being explained.
 */
import type { Side } from './tour'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Size {
  w: number
  h: number
}

export interface Placement {
  x: number
  y: number
  /** Side of the target where the bubble sits; 'center' = no target, 'inside' = over a large target. */
  side: Side | 'center' | 'inside'
  /** Arrow position along the bubble edge that faces the target (px from the bubble's top/left). */
  arrow: number | null
}

export const MARGIN = 12
export const GAP = 16
/** Distance kept between the arrow and the rounded corners of the bubble. */
const ARROW_INSET = 22

/** Smallest rectangle containing every rect with some area (null when there is none). */
export function unionRect(rects: readonly Rect[]): Rect | null {
  const ok = rects.filter((r) => r.w > 0 && r.h > 0)
  if (!ok.length) return null
  const x0 = Math.min(...ok.map((r) => r.x))
  const y0 = Math.min(...ok.map((r) => r.y))
  const x1 = Math.max(...ok.map((r) => r.x + r.w))
  const y1 = Math.max(...ok.map((r) => r.y + r.h))
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** Rect grown by `pad` and kept inside the viewport (null if it ends up off screen). */
export function spotRect(r: Rect | null, pad: number, view: Size): Rect | null {
  if (!r) return null
  const x0 = Math.max(2, r.x - pad)
  const y0 = Math.max(2, r.y - pad)
  const x1 = Math.min(view.w - 2, r.x + r.w + pad)
  const y1 = Math.min(view.h - 2, r.y + r.h + pad)
  if (x1 - x0 < 4 || y1 - y0 < 4) return null
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

const clamp = (v: number, lo: number, hi: number) => (hi < lo ? lo : Math.max(lo, Math.min(hi, v)))

/**
 * Where to put a bubble of size `b` next to `target` (already padded): the first preferred side where it
 * fits, then the others; inside the target when it is too big to leave room around it; centred when there
 * is no target. `focus` is what the arrow points at (defaults to the target).
 */
export function placeBubble(target: Rect | null, b: Size, view: Size, sides: readonly Side[] = [], focus: Rect | null = null): Placement {
  if (!target) {
    return { x: Math.round((view.w - b.w) / 2), y: Math.round((view.h - b.h) / 2), side: 'center', arrow: null }
  }
  const f = focus ?? target
  const fx = f.x + f.w / 2
  const fy = f.y + f.h / 2
  const order: Side[] = [...sides, ...(['right', 'bottom', 'left', 'top'] as Side[]).filter((s) => !sides.includes(s))]
  const maxX = view.w - b.w - MARGIN
  const maxY = view.h - b.h - MARGIN

  for (const side of order) {
    if (side === 'right' || side === 'left') {
      const x = side === 'right' ? target.x + target.w + GAP : target.x - GAP - b.w
      if (x < MARGIN || x > maxX) continue
      const y = clamp(fy - b.h / 2, MARGIN, maxY)
      return { x: Math.round(x), y: Math.round(y), side, arrow: Math.round(clamp(fy - y, ARROW_INSET, b.h - ARROW_INSET)) }
    }
    const y = side === 'bottom' ? target.y + target.h + GAP : target.y - GAP - b.h
    if (y < MARGIN || y > maxY) continue
    const x = clamp(fx - b.w / 2, MARGIN, maxX)
    return { x: Math.round(x), y: Math.round(y), side, arrow: Math.round(clamp(fx - x, ARROW_INSET, b.w - ARROW_INSET)) }
  }

  // No room around it: inside the target, near its bottom edge.
  const x = clamp(target.x + (target.w - b.w) / 2, MARGIN, maxX)
  const y = clamp(target.y + target.h - b.h - 28, MARGIN, maxY)
  return { x: Math.round(x), y: Math.round(y), side: 'inside', arrow: null }
}

/** Direction (screen, y up) from the bubble towards the element it explains, for the mascot's gaze. */
export function gazeFor(side: Placement['side']): { x: number; y: number } {
  switch (side) {
    case 'right':
      return { x: -1, y: 0 }
    case 'left':
      return { x: 1, y: 0 }
    case 'bottom':
      return { x: 0, y: 1 }
    case 'top':
      return { x: 0, y: -1 }
    default:
      return { x: 0, y: 0 }
  }
}

export function sameRect(a: Rect | null, b: Rect | null, eps = 0.5): boolean {
  if (!a || !b) return a === b
  return Math.abs(a.x - b.x) < eps && Math.abs(a.y - b.y) < eps && Math.abs(a.w - b.w) < eps && Math.abs(a.h - b.h) < eps
}
