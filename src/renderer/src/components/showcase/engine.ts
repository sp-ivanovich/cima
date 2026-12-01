/**
 * Render engine of the showcase: ONE WebGLRenderer (offscreen canvas) for every view. Each view (the hero and the
 * five cards) owns a 2D canvas; a frame renders the scene of each visible view into the corner of the shared
 * drawing buffer and copies it with drawImage, then draws the view's 2D overlay on top.
 *
 * The loop only runs while the showcase is mounted (help open), the window is visible, at least one view is on
 * screen and the animation is not paused. Every scene is a pure function of its loop time, so the hero and a card
 * can show the same scene at different moments.
 */
import * as THREE from 'three'
import type { DrawingLayout } from '@shared/drawing/types'
import { CARDS, type CardDef, type CardId } from './cards'
import { loadPreview, loadSheet, type SheetData } from './data'
import { makePalette, type Palette } from './materials'
import { resetFont } from './overlay'
import { createScene, type ShowcaseScene, type ViewInfo } from './scenes'

export type SceneStatus = 'loading' | 'ready' | 'error'

export interface EngineEvents {
  onStatus(id: CardId, status: SceneStatus): void
  onSheet(layout: DrawingLayout): void
  /** Auto-advance moved the hero to another card. */
  onAdvance(index: number): void
}

interface View {
  info: ViewInfo
  canvas: HTMLCanvasElement
  /** Card shown by the view; null for the hero (it follows the selected card). */
  cardId: CardId | null
  /** Time offset of a card's loop, so the cards do not all move in step. */
  offset: number
  visible: boolean
  /** Scene whose DOM (drawing sheet) is currently in the view's layer. */
  shown: CardId | null
}

const byId = (id: CardId): CardDef => CARDS.find((c) => c.id === id)!

export class ShowcaseEngine {
  private renderer: THREE.WebGLRenderer | null = null
  private readonly pal: Palette
  private readonly scenes = new Map<CardId, ShowcaseScene>()
  private readonly status = new Map<CardId, SceneStatus>()
  private readonly views: View[] = []
  private readonly io: IntersectionObserver | null
  private readonly ro: ResizeObserver
  private sheet: SheetData | null = null
  private progressEl: HTMLElement | null = null
  private raf = 0
  /** Time of the last processed frame (0 when the loop was stopped). */
  private last = 0
  /** Processed frames while running: the small cards render on alternate frames (half rate). */
  private tick = 0
  private clock = 0
  private heroIndex = 0
  private heroStart = 0
  private paused = false
  /** Still frames (reduced motion) until the user explicitly presses play. */
  private stills = false
  private auto = true
  private hover = false
  private disposed = false
  private lost = false
  private bufW = 0
  private bufH = 0
  private warned = new Set<string>()

  constructor(private readonly events: EngineEvents) {
    this.pal = makePalette()
    try {
      const canvas = document.createElement('canvas')
      const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'low-power' })
      r.setPixelRatio(1)
      r.autoClear = false
      r.setClearColor(0x000000, 0)
      canvas.addEventListener('webglcontextlost', this.onLost)
      canvas.addEventListener('webglcontextrestored', this.onRestored)
      this.renderer = r
    } catch (e) {
      console.warn('[showcase] WebGL no disponible; se muestra la ayuda sin animaciones:', e)
      this.renderer = null
    }
    this.io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            for (const en of entries) {
              const v = this.views.find((x) => x.canvas === en.target)
              if (v) v.visible = en.isIntersecting
            }
            this.invalidate()
          })
        : null
    this.ro = new ResizeObserver((entries) => {
      for (const en of entries) {
        const v = this.views.find((x) => x.canvas === en.target)
        if (v) this.resize(v, en.contentRect.width, en.contentRect.height)
      }
    })
    document.addEventListener('visibilitychange', this.invalidate)
    for (const c of CARDS) this.status.set(c.id, this.renderer ? 'loading' : 'error')
  }

  get available(): boolean {
    return !!this.renderer
  }

  // ------------------------------------------------------------------------------------------ views

  /** Registers a canvas (and its DOM layer) as a view. Returns the function that unregisters it. */
  attach(canvas: HTMLCanvasElement, layer: HTMLElement | null, cardId: CardId | null, offset = 0): () => void {
    const ctx = canvas.getContext('2d')
    if (!ctx || this.disposed) return () => {}
    const info: ViewInfo = { key: cardId ?? 'hero', w: 1, h: 1, dpr: 1, hero: cardId === null, ctx, layer }
    const v: View = { info, canvas, cardId, offset, visible: !this.io, shown: null }
    this.views.push(v)
    const rect = canvas.getBoundingClientRect()
    this.resize(v, rect.width, rect.height)
    this.ro.observe(canvas)
    this.io?.observe(canvas)
    return () => {
      this.ro.unobserve(canvas)
      this.io?.unobserve(canvas)
      if (v.shown) this.scenes.get(v.shown)?.detach?.(v.info)
      const i = this.views.indexOf(v)
      if (i >= 0) this.views.splice(i, 1)
    }
  }

  /** Element whose scaleX shows the progress of the hero loop (auto-advance indicator). */
  setProgressElement(el: HTMLElement | null): void {
    this.progressEl = el
  }

  private resize(v: View, w: number, h: number): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    v.info.w = Math.max(1, w)
    v.info.h = Math.max(1, h)
    v.info.dpr = dpr
    const W = Math.max(1, Math.round(w * dpr))
    const H = Math.max(1, Math.round(h * dpr))
    if (v.canvas.width !== W || v.canvas.height !== H) {
      v.canvas.width = W
      v.canvas.height = H
      resetFont(v.info.ctx)
    }
    this.invalidate()
  }

  // ------------------------------------------------------------------------------------------ data

  /** Loads the example meshes (and the drawing of the bracket) and builds the scenes as they arrive. */
  load(): void {
    if (!this.renderer) {
      for (const c of CARDS) this.events.onStatus(c.id, 'error')
      return
    }
    const examples = [...new Set(CARDS.map((c) => c.example))]
    const builds = examples.map((ex) => loadPreview(ex))
    examples.forEach((ex, i) => {
      builds[i]!.then(
        (build) => {
          if (this.disposed) return
          for (const card of CARDS.filter((c) => c.example === ex)) {
            try {
              const scene = createScene(card, build, this.pal)
              if (this.sheet) scene.setSheet?.(this.sheet)
              this.scenes.set(card.id, scene)
              this.setStatus(card.id, 'ready')
            } catch (e) {
              console.warn(`[showcase] no se pudo preparar la animación «${card.title}»:`, e)
              this.setStatus(card.id, 'error')
            }
          }
          this.invalidate()
        },
        (e: unknown) => {
          if (this.disposed) return
          console.warn(`[showcase] no se pudo construir el ejemplo «${ex}»:`, e)
          for (const card of CARDS.filter((c) => c.example === ex)) this.setStatus(card.id, 'error')
        },
      )
    })
    // The drawing reuses the worker's build cache: ask for it after the previews (the worker runs one job at a time).
    void Promise.allSettled(builds).then(() => {
      if (this.disposed) return
      loadSheet().then(
        (data) => {
          if (this.disposed) return
          this.sheet = data
          this.scenes.get('drawing')?.setSheet?.(data)
          this.events.onSheet(data.layout)
          this.invalidate()
        },
        (e: unknown) => {
          if (!this.disposed) console.warn('[showcase] no se pudo generar el plano de ejemplo:', e)
        },
      )
    })
  }

  private setStatus(id: CardId, s: SceneStatus): void {
    this.status.set(id, s)
    this.events.onStatus(id, s)
  }

  // ------------------------------------------------------------------------------------------ control

  /** Shows a card in the hero (its loop starts again; while paused, its still frame). */
  setHero(index: number): void {
    const i = ((index % CARDS.length) + CARDS.length) % CARDS.length
    if (i === this.heroIndex) return
    this.heroIndex = i
    this.heroStart = this.paused ? this.clock - CARDS[i]!.staticT : this.clock
    this.invalidate()
  }

  setPaused(paused: boolean, initial = false): void {
    if (initial) this.stills = paused
    if (!paused && this.stills) {
      // Leaving the still frames: continue the hero from the frame it was showing.
      this.stills = false
      this.heroStart = this.clock - CARDS[this.heroIndex]!.staticT
    }
    this.paused = paused
    this.invalidate()
  }

  setAuto(auto: boolean): void {
    this.auto = auto
  }

  setHover(hover: boolean): void {
    this.hover = hover
  }

  // ------------------------------------------------------------------------------------------ loop

  private running(): boolean {
    return !!this.renderer && !this.lost && !this.paused && !this.stills && !document.hidden && this.views.some((v) => v.visible)
  }

  invalidate = (): void => {
    if (!this.raf && !this.disposed) this.raf = requestAnimationFrame(this.frame)
  }

  private frame = (now: number): void => {
    this.raf = 0
    if (this.disposed) return
    const running = this.running()
    // Slow motion does not need more than ~60-70 fps: skip frames on high refresh rate displays.
    if (running && this.last && now - this.last < 12) {
      this.raf = requestAnimationFrame(this.frame)
      return
    }
    if (running) {
      this.clock += this.last ? Math.min(0.1, (now - this.last) / 1000) : 0
      this.last = now
      this.tick++
    } else this.last = 0
    this.advanceHero()
    if (!document.hidden && !this.lost) this.renderAll(running)
    if (running) this.raf = requestAnimationFrame(this.frame)
  }

  private heroTime(): number {
    const card = CARDS[this.heroIndex]!
    return this.stills ? card.staticT : this.clock - this.heroStart
  }

  private advanceHero(): void {
    const card = CARDS[this.heroIndex]!
    if (this.stills) return
    if (this.status.get(card.id) === 'loading') {
      // Hold the hero at the start of its loop until its scene is ready.
      this.heroStart = this.clock
      return
    }
    const t = this.clock - this.heroStart
    if (t < card.duration || this.paused) return
    if (this.auto && !this.hover) {
      this.heroIndex = (this.heroIndex + 1) % CARDS.length
      this.heroStart = this.clock
      this.events.onAdvance(this.heroIndex)
    } else this.heroStart += card.duration * Math.floor(t / card.duration)
  }

  private renderAll(running: boolean): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    for (const v of this.views) {
      if (!v.visible) continue
      // While animating, the cards are drawn every other frame (alternating), the hero every frame.
      if (running && v.cardId && (this.tick + CARDS.findIndex((c) => c.id === v.cardId)) % 2 === 1) continue
      if (v.info.dpr !== dpr) this.resize(v, v.info.w, v.info.h)
      const card = v.cardId ? byId(v.cardId) : CARDS[this.heroIndex]!
      if (v.shown && v.shown !== card.id) {
        this.scenes.get(v.shown)?.detach?.(v.info)
        v.shown = null
      }
      const scene = this.status.get(card.id) === 'ready' ? (this.scenes.get(card.id) ?? null) : null
      const t = v.cardId ? (this.stills ? card.staticT : (((this.clock + v.offset) % card.duration) + card.duration) % card.duration) : this.heroTime()
      this.renderView(v, scene, t)
    }
    if (this.progressEl) {
      const card = CARDS[this.heroIndex]!
      const p = this.stills ? 0 : Math.min(1, Math.max(0, this.heroTime() / card.duration))
      this.progressEl.style.transform = `scaleX(${p.toFixed(4)})`
    }
  }

  private renderView(v: View, scene: ShowcaseScene | null, t: number): void {
    const { ctx } = v.info
    const W = v.canvas.width
    const H = v.canvas.height
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, W, H)
    const r = this.renderer
    if (!scene || !r || W < 2 || H < 2) return
    try {
      scene.update(t, v.info)
      if (W > this.bufW || H > this.bufH) {
        this.bufW = Math.max(W, this.bufW)
        this.bufH = Math.max(H, this.bufH)
        r.setSize(this.bufW, this.bufH, false)
      }
      r.setViewport(0, 0, W, H)
      r.setScissor(0, 0, W, H)
      r.setScissorTest(true)
      r.clear(true, true, false)
      r.render(scene.scene, scene.camera)
      // The viewport sits at the bottom-left of the drawing buffer (WebGL origin): rows bufH-H..bufH of the image.
      // Fades are applied to the finished image, so the hidden lines never show through a fading part.
      const fade = Math.min(1, Math.max(0, scene.fade(t)))
      if (fade > 0.001) {
        ctx.globalAlpha = fade
        ctx.drawImage(r.domElement, 0, this.bufH - H, W, H, 0, 0, W, H)
        ctx.globalAlpha = 1
      }
      ctx.setTransform(v.info.dpr, 0, 0, v.info.dpr, 0, 0)
      scene.overlay(t, v.info)
      if (scene.dom) {
        scene.dom(t, v.info)
        v.shown = scene.card.id
      }
    } catch (e) {
      const k = scene.card.id
      if (!this.warned.has(k)) {
        this.warned.add(k)
        console.warn(`[showcase] error al dibujar «${scene.card.title}»:`, e)
      }
      this.setStatus(k, 'error')
    }
  }

  private onLost = (e: Event): void => {
    e.preventDefault()
    this.lost = true
    if (!this.disposed) console.warn('[showcase] se perdió el contexto WebGL; animaciones en pausa')
  }

  private onRestored = (): void => {
    this.lost = false
    this.bufW = 0
    this.bufH = 0
    this.invalidate()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    this.io?.disconnect()
    this.ro.disconnect()
    document.removeEventListener('visibilitychange', this.invalidate)
    for (const v of this.views) if (v.shown) this.scenes.get(v.shown)?.detach?.(v.info)
    this.views.length = 0
    for (const s of this.scenes.values()) s.dispose()
    this.scenes.clear()
    const r = this.renderer
    this.renderer = null
    if (r) {
      r.domElement.removeEventListener('webglcontextlost', this.onLost)
      r.domElement.removeEventListener('webglcontextrestored', this.onRestored)
      r.dispose()
      r.forceContextLoss()
    }
  }
}
