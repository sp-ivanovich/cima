/**
 * "Qué puede hacer CIMA": animated showcase at the top of the help page. A hero (large animation of the selected
 * card, its title, description, a title-block info box and a "Probar" button that performs the real action) and
 * five cards with small looping animations. Auto-advances at the end of each loop until the user interacts.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { DrawingLayout } from '@shared/drawing/types'
import { Icon } from '../Icon'
import { useUi } from '../../store/ui'
import { loadExample } from '../../lib/actions'
import { CARDS, infoCells, type CardDef, type CardId } from './cards'
import { ShowcaseEngine, type SceneStatus } from './engine'
import '../../styles/showcase.css'

const REDUCED = '(prefers-reduced-motion: reduce)'

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof matchMedia === 'function' && matchMedia(REDUCED).matches)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const mq = matchMedia(REDUCED)
    const on = () => setReduced(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return reduced
}

/** The real action behind "Probar": loads an example and/or opens a tab, then closes the help. */
function tryCard(card: CardDef): void {
  const ui = useUi.getState()
  try {
    switch (card.id) {
      case 'cad':
        loadExample('flange')
        break
      case 'drawing':
        loadExample('bracket')
        ui.setRightTab('drawing')
        break
      case 'annotations':
        loadExample('flange')
        ui.setRightTab('drawing')
        break
      case 'roundtrip':
      case 'reference':
        ui.setRightTab('catia')
        break
    }
  } catch (e) {
    console.warn('[showcase] no se pudo ejecutar «Probar»:', e)
  }
  ui.setHelpOpen(false)
}

function InfoPanel({ card, on, layout }: { card: CardDef; on: boolean; layout: DrawingLayout | null }) {
  const cells = useMemo(() => infoCells(card, { layout }), [card, layout])
  return (
    <div
      className={`sc-info ${on ? 'on' : ''}`}
      role="tabpanel"
      id={`sc-panel-${card.id}`}
      aria-labelledby={`sc-tab-${card.id}`}
      aria-hidden={!on}
      inert={!on}
    >
      <div className="sc-label">
        <span className="sc-label-num">{card.num}</span> · {card.label}
      </div>
      <h3 className="sc-title">{card.title}</h3>
      <p className="sc-desc">{card.description}</p>
      <dl className="sc-tb">
        {cells.map((c) => (
          <div key={c.k}>
            <dt>{c.k}</dt>
            <dd title={c.v}>{c.v}</dd>
          </div>
        ))}
      </dl>
      <div className="sc-actions">
        <button type="button" className="btn btn-primary pill sc-try" onClick={() => tryCard(card)} data-tip={card.tryHint}>
          Probar <Icon name="chevron" size={12} />
        </button>
        <span className="sc-count">
          {card.num} / {String(CARDS.length).padStart(2, '0')}
        </span>
      </div>
    </div>
  )
}

const initialStatus = (): Record<CardId, SceneStatus> =>
  Object.fromEntries(CARDS.map((c) => [c.id, 'loading'])) as Record<CardId, SceneStatus>

export function Showcase() {
  const reduced = useReducedMotion()
  const [sel, setSel] = useState(0)
  const [auto, setAuto] = useState(true)
  const [paused, setPaused] = useState(reduced)
  const [status, setStatus] = useState(initialStatus)
  const [layout, setLayout] = useState<DrawingLayout | null>(null)
  const engine = useRef<ShowcaseEngine | null>(null)
  const heroCanvas = useRef<HTMLCanvasElement>(null)
  const heroLayer = useRef<HTMLDivElement>(null)
  const cardCanvas = useRef<Array<HTMLCanvasElement | null>>([])
  const cardLayer = useRef<Array<HTMLDivElement | null>>([])
  const tabs = useRef<Array<HTMLButtonElement | null>>([])
  const progressEl = useRef<HTMLElement | null>(null)
  const pausedRef = useRef(paused)

  useEffect(() => {
    let e: ShowcaseEngine
    try {
      e = new ShowcaseEngine({
        onStatus: (id, s) => setStatus((prev) => (prev[id] === s ? prev : { ...prev, [id]: s })),
        onSheet: (l) => setLayout(l),
        onAdvance: (i) => setSel(i),
      })
    } catch (err) {
      console.warn('[showcase] no se pudo iniciar:', err)
      setStatus(Object.fromEntries(CARDS.map((c) => [c.id, 'error'])) as Record<CardId, SceneStatus>)
      return
    }
    engine.current = e
    e.setPaused(pausedRef.current, true)
    e.setProgressElement(progressEl.current)
    const detach: Array<() => void> = []
    if (heroCanvas.current) detach.push(e.attach(heroCanvas.current, heroLayer.current, null))
    CARDS.forEach((c, i) => {
      const cv = cardCanvas.current[i]
      if (cv) detach.push(e.attach(cv, cardLayer.current[i] ?? null, c.id, 0.6 + i * 1.9))
    })
    e.load()
    return () => {
      for (const d of detach) d()
      e.dispose()
      engine.current = null
    }
  }, [])

  useEffect(() => {
    engine.current?.setHero(sel)
  }, [sel])

  useEffect(() => {
    pausedRef.current = paused
    engine.current?.setPaused(paused)
  }, [paused])

  useEffect(() => {
    if (reduced) setPaused(true)
  }, [reduced])

  useEffect(() => {
    engine.current?.setAuto(auto && !reduced)
  }, [auto, reduced])

  // Refs are attached before effects run: keep the element so that a new engine can pick it up.
  const progressRef = useCallback((el: HTMLElement | null) => {
    progressEl.current = el
    engine.current?.setProgressElement(el)
  }, [])

  const card = CARDS[sel]!

  const select = (i: number) => {
    setAuto(false)
    setSel(i)
  }

  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    let next = -1
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % CARDS.length
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + CARDS.length) % CARDS.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = CARDS.length - 1
    if (next < 0) return
    e.preventDefault()
    select(next)
    tabs.current[next]?.focus()
  }

  const heroStatus = status[card.id]
  const showProgress = auto && !reduced && !paused

  return (
    <div className="sc" role="region" aria-label="Qué puede hacer CIMA">
      <div className="sc-hero">
        <div
          className="sc-stage"
          onPointerEnter={() => engine.current?.setHover(true)}
          onPointerLeave={() => engine.current?.setHover(false)}
        >
          <canvas ref={heroCanvas} className="sc-canvas" aria-hidden />
          <div ref={heroLayer} className="sc-layer" aria-hidden />
          <span className="sc-corner tl" aria-hidden />
          <span className="sc-corner tr" aria-hidden />
          <span className="sc-corner bl" aria-hidden />
          <span className="sc-corner br" aria-hidden />
          {heroStatus !== 'ready' && (
            <div className={`sc-ph ${heroStatus}`}>{heroStatus === 'error' ? 'Vista previa no disponible' : 'Preparando vista previa…'}</div>
          )}
          <button
            type="button"
            className="sc-play"
            onClick={() => {
              setAuto(false)
              setPaused((p) => !p)
            }}
            aria-label={paused ? 'Reproducir animación' : 'Pausar animación'}
            aria-pressed={paused}
            data-tip={paused ? 'Reproducir' : 'Pausar'}
            data-tip-pos="top"
          >
            <Icon name={paused ? 'play' : 'pause'} size={11} />
          </button>
        </div>
        {/* Every panel is laid out in the same cell, so the hero keeps the height of the tallest one. */}
        <div className="sc-infos">
          {CARDS.map((c, i) => (
            <InfoPanel key={c.id} card={c} on={i === sel} layout={layout} />
          ))}
        </div>
      </div>

      <div className="sc-cards" role="tablist" aria-label="Funciones de CIMA">
        {CARDS.map((c, i) => (
          <button
            key={c.id}
            ref={(el) => {
              tabs.current[i] = el
            }}
            type="button"
            role="tab"
            id={`sc-tab-${c.id}`}
            aria-selected={i === sel}
            aria-controls={`sc-panel-${c.id}`}
            tabIndex={i === sel ? 0 : -1}
            className={`sc-card ${i === sel ? 'on' : ''}`}
            onClick={() => select(i)}
            onKeyDown={(e) => onTabKey(e, i)}
          >
            <div className="sc-card-stage">
              <canvas
                ref={(el) => {
                  cardCanvas.current[i] = el
                }}
                className="sc-canvas"
                aria-hidden
              />
              <div
                ref={(el) => {
                  cardLayer.current[i] = el
                }}
                className="sc-layer"
                aria-hidden
              />
              {status[c.id] !== 'ready' && <div className={`sc-ph small ${status[c.id]}`}>{status[c.id] === 'error' ? '—' : ''}</div>}
            </div>
            <span className="sc-card-label">
              {c.num} · {c.label}
            </span>
            <span className="sc-card-title">{c.title}</span>
            {i === sel && showProgress && <span className="sc-card-progress" ref={progressRef} aria-hidden />}
          </button>
        ))}
      </div>
    </div>
  )
}
