/** Top-bar button (next to Help): starts the tour, or offers to continue where the user left it. */
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../Icon'
import { AjustinIcon } from './AjustinIcon'
import { TOUR_STEPS } from './steps'
import { useAjustin } from './store'
import { resumeIndex, stepLabel } from './tour'

export function AjustinLauncher() {
  const progress = useAjustin((s) => s.progress)
  const startTour = useAjustin((s) => s.startTour)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const resume = resumeIndex(TOUR_STEPS, progress)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const start = (at: number) => {
    setOpen(false)
    startTour(at)
  }

  return (
    <div className="menu-wrap" ref={ref}>
      <button
        className={`tb-btn icon ajt-launcher${open ? ' on' : ''}`}
        onClick={() => (resume === null ? start(0) : setOpen(!open))}
        data-tour="ajustin"
        data-tip={open ? undefined : 'Ajustín · tutorial'}
        data-tip-pos="bottom-end"
        aria-label="Ajustín: tutorial de CIMA"
        aria-haspopup={resume === null ? undefined : 'menu'}
        aria-expanded={resume === null ? undefined : open}
      >
        <AjustinIcon size={20} />
      </button>
      {open && resume !== null && (
        <div className="menu ajt-menu" role="menu">
          <div className="ajt-menu-head">
            <AjustinIcon size={30} />
            <div>
              <strong>¿Seguimos?</strong>
              <span>Te quedaste en el {stepLabel(resume, TOUR_STEPS.length).toLowerCase()}.</span>
            </div>
          </div>
          <button role="menuitem" onClick={() => start(resume)} autoFocus>
            <span className="menu-main">
              <span>
                <Icon name="play" size={12} /> Continuar
              </span>
            </span>
          </button>
          <button role="menuitem" onClick={() => start(0)}>
            <span className="menu-main">
              <span>
                <Icon name="reset" size={12} /> Empezar de nuevo
              </span>
            </span>
          </button>
        </div>
      )}
    </div>
  )
}
