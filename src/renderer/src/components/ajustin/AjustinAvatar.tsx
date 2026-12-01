/**
 * Ajustín in 3D on a small transparent canvas. The WebGL context lives as long as the component (a fresh
 * canvas per mount, released on unmount), renders only while it is on screen and falls back to the static
 * icon when WebGL is not available.
 */
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { AjustinMascot } from './mascot'
import { AjustinIcon } from './AjustinIcon'

export interface AvatarHandle {
  talk(ms?: number): void
  cheer(): void
  look(x: number, y: number): void
}

export function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

export function AjustinAvatar({ ref, className }: { ref?: Ref<AvatarHandle>; className?: string }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const mascotRef = useRef<AjustinMascot | null>(null)
  const [failed, setFailed] = useState(false)

  useImperativeHandle(
    ref,
    () => ({
      talk: (ms?: number) => mascotRef.current?.talk(ms),
      cheer: () => mascotRef.current?.cheer(),
      look: (x: number, y: number) => mascotRef.current?.look(x, y),
    }),
    [],
  )

  useEffect(() => {
    const host = hostRef.current
    if (!host || failed) return
    const canvas = document.createElement('canvas')
    host.appendChild(canvas)
    const mascot = new AjustinMascot(canvas, { reducedMotion: prefersReducedMotion(), onLost: () => setFailed(true) })
    if (!mascot.ok) {
      mascot.dispose()
      canvas.remove()
      setFailed(true)
      return
    }
    mascotRef.current = mascot
    const fit = () => {
      const r = host.getBoundingClientRect()
      if (r.width && r.height) mascot.resize(r.width, r.height)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(host)
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) mascot.setOnScreen(e.isIntersecting)
    })
    io.observe(host)
    return () => {
      ro.disconnect()
      io.disconnect()
      mascotRef.current = null
      mascot.dispose()
      canvas.remove()
    }
  }, [failed])

  return (
    <div ref={hostRef} className={`ajt-avatar ${className ?? ''}`} aria-hidden>
      {failed && <AjustinIcon className="ajt-avatar-fallback" />}
    </div>
  )
}
