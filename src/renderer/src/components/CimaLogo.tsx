/**
 * CIMA logo tile. By default it shows the flat (2D) logo; while the pointer is over it the tile turns
 * into the metallic 3D version: perspective tilt and lift, cross-fade, a light sheen sweeping across and a
 * soft glow (larger logos also tilt towards the pointer and catch a moving highlight). With reduced motion
 * it is a plain cross-fade.
 *
 * Both tiles come from scripts/make-logo.py with the same geometry, so the 3D image covers the 2D one
 * exactly: only the 3D layer fades, the 2D stays opaque underneath (no translucent dip half-way).
 */
import { useEffect, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import '../styles/logo.css'

const FLAT_FILES = import.meta.glob('../assets/logo/cima-2d-*.png', { eager: true, import: 'default' }) as Record<string, string>
const SOLID_FILES = import.meta.glob('../assets/logo/cima-3d-*.png', { eager: true, import: 'default' }) as Record<string, string>

interface ImageSet {
  src: string
  srcSet: string
}

/** srcset with width descriptors (cima-2d-64.png → "… 64w"): the browser picks the size for 1x/2x screens. */
function imageSet(files: Record<string, string>): ImageSet {
  const list = Object.entries(files)
    .map(([file, url]) => ({ url, w: Number(/-(\d+)\.png$/.exec(file)?.[1] ?? 0) }))
    .filter((x) => x.w > 0)
    .sort((a, b) => a.w - b.w)
  return { src: list.find((x) => x.w >= 128)?.url ?? list[list.length - 1]?.url ?? '', srcSet: list.map((x) => `${x.url} ${x.w}w`).join(', ') }
}

const FLAT = imageSet(FLAT_FILES)
const SOLID = imageSet(SOLID_FILES)

const reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null

export interface CimaLogoProps {
  /** Side of the tile in CSS pixels. */
  size: number
  /** Turn into the 3D logo while hovered (default true). */
  hover?: boolean
  /** Tilt towards the pointer while hovered (default: logos of 40 px or more). */
  tilt?: boolean
  className?: string
  /** Accessible name; without it the logo is decorative. */
  label?: string
}

export function CimaLogo({ size, hover = true, tilt, className, label }: CimaLogoProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const frame = useRef(0)
  const follow = hover && (tilt ?? size >= 40)
  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  const onMove = (e: ReactPointerEvent<HTMLSpanElement>) => {
    const el = ref.current
    if (!el || reducedMotion?.matches) return
    const r = el.getBoundingClientRect()
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      // Pointer near the right edge → the right side goes away from the viewer, like pressing a tile.
      el.style.setProperty('--logo-rx', `${((0.5 - y) * 22).toFixed(2)}deg`)
      el.style.setProperty('--logo-ry', `${((x - 0.5) * 26).toFixed(2)}deg`)
      el.style.setProperty('--logo-gx', `${(x * 100).toFixed(1)}%`)
      el.style.setProperty('--logo-gy', `${(y * 100).toFixed(1)}%`)
    })
  }
  const onLeave = () => {
    cancelAnimationFrame(frame.current)
    const el = ref.current
    if (!el) return
    for (const p of ['--logo-rx', '--logo-ry', '--logo-gx', '--logo-gy']) el.style.removeProperty(p)
  }

  return (
    <span
      ref={ref}
      className={`cima-logo${hover ? ' hoverable' : ''}${follow ? ' follow' : ''}${className ? ` ${className}` : ''}`}
      style={{ '--logo-size': `${size}px` } as CSSProperties}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      onPointerMove={follow ? onMove : undefined}
      onPointerLeave={follow ? onLeave : undefined}
    >
      <span className="cima-logo-tile">
        <img className="cima-logo-2d" src={FLAT.src} srcSet={FLAT.srcSet} sizes={`${size}px`} alt="" draggable={false} />
        {hover && (
          <>
            <img className="cima-logo-3d" src={SOLID.src} srcSet={SOLID.srcSet} sizes={`${Math.round(size * 1.12)}px`} alt="" draggable={false} />
            <span className="cima-logo-sheen" />
            {follow && <span className="cima-logo-glare" />}
          </>
        )}
      </span>
    </span>
  )
}
