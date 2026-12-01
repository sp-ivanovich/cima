/**
 * Cut line of the clipping view: a vertical line across the 3D view with a grab handle. Dragging it (or
 * the arrow keys on the handle) sweeps the cut from left to right: the viewer draws the model as wireframe
 * left of the line and solid right of it. Double click: back to the centre.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type WheelEvent } from 'react'
import { Icon } from './Icon'
import '../styles/clip.css'

/** Room (px) a side label needs next to the line; closer to the edge it is hidden. */
const TAG_ROOM = 96

export function ClipHandle({ initial, onChange }: { initial: number; onChange: (x: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [x, setX] = useState(initial)
  const [width, setWidth] = useState(0)
  const [dragging, setDragging] = useState(false)

  // Width of the view, to hide a side label when the line gets close to that edge.
  useEffect(() => {
    const host = ref.current?.parentElement
    if (!host) return
    const ro = new ResizeObserver(() => setWidth(host.clientWidth))
    ro.observe(host)
    setWidth(host.clientWidth)
    return () => ro.disconnect()
  }, [])

  const move = (v: number) => {
    const nx = Math.min(1, Math.max(0, v))
    setX(nx)
    onChange(nx)
  }
  const fromPointer = (clientX: number) => {
    const host = ref.current?.parentElement
    if (!host) return
    const r = host.getBoundingClientRect()
    move((clientX - r.left) / Math.max(1, r.width))
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragging(true)
    fromPointer(e.clientX)
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragging) fromPointer(e.clientX)
  }
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    setDragging(false)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.1 : 0.02
    const next =
      e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? x - step : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? x + step : e.key === 'Home' ? 0 : e.key === 'End' ? 1 : null
    if (next === null) return
    e.preventDefault()
    e.stopPropagation()
    move(next)
  }
  // The wheel over the line still zooms the 3D view.
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    ref.current?.parentElement?.querySelector('canvas')?.dispatchEvent(new globalThis.WheelEvent('wheel', e.nativeEvent))
  }

  const px = x * width
  const pct = Math.round(x * 100)
  return (
    <div
      ref={ref}
      className={`clip-line${dragging ? ' dragging' : ''}`}
      style={{ left: `${x * 100}%` }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onWheel={onWheel}
      onDoubleClick={() => move(0.5)}
    >
      <span className={`clip-tag left${px < TAG_ROOM ? ' hidden' : ''}`}>Alámbrico</span>
      <span className={`clip-tag right${width - px < TAG_ROOM ? ' hidden' : ''}`}>Sólido</span>
      <div
        className="clip-knob"
        role="slider"
        tabIndex={0}
        aria-label="Posición del corte"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={`${pct} % de la vista en alámbrico`}
        data-tip="Arrastra para barrer el corte · doble clic: centrar"
        data-tip-pos="top"
        onKeyDown={onKeyDown}
      >
        <Icon name="chevron" size={11} className="flip" />
        <Icon name="chevron" size={11} />
      </div>
    </div>
  )
}
