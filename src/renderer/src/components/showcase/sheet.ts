/**
 * The real drawing sheet (SVG composed by CIMA) inlined in a stage, restyled for the dark showcase and animated
 * with stroke-dashoffset. The sheet's own <style> is removed (it would leak to the whole document) and replaced by
 * scoped rules in styles/showcase.css; classes and ids are prefixed so nothing collides with the Plano tab.
 *
 * Categories (CSS variables set per frame on the instance): --p-sheet (frame, title block), --p-geo (visible
 * lines of the views; the front view is always drawn), --p-hid (hidden lines), --p-ann (dimensions, leaders,
 * centre lines), --p-txt (texts).
 */

const SVG_NS = 'http://www.w3.org/2000/svg'
let seq = 0

export interface SheetTemplate {
  svg: SVGSVGElement
  width: number
  height: number
}

/** Parses and classifies the composed SVG once. Null when it cannot be parsed. */
export function prepareSheet(text: string): SheetTemplate | null {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
  const root = doc.documentElement
  if (doc.getElementsByTagName('parsererror').length || root.namespaceURI !== SVG_NS || root.localName !== 'svg') return null
  const svg = root as unknown as SVGSVGElement
  for (const s of Array.from(svg.getElementsByTagName('style'))) s.remove()
  const vb = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
  const width = vb[2] ?? 0
  const height = vb[3] ?? 0
  if (!(width > 0 && height > 0)) return null
  svg.removeAttribute('width')
  svg.removeAttribute('height')
  let state: 'pre' | 'view' | 'post' = 'pre'
  let views = 0
  let frames = 0
  for (const el of Array.from(svg.children)) {
    const tag = el.localName
    if (tag === 'defs') continue
    const cls = el.getAttribute('class') ?? ''
    if (tag === 'rect' && !cls && el.getAttribute('fill')) {
      el.setAttribute('class', 'sd-paper')
      el.removeAttribute('fill')
      continue
    }
    if (tag === 'g') {
      state = 'view'
      el.setAttribute('class', views === 0 ? 'sd-geo sd-geo0' : 'sd-geo')
      views++
      for (const c of Array.from(el.children)) {
        if (c.localName === 'g') {
          if (c.hasAttribute('stroke-dasharray')) c.setAttribute('class', 'sd-hid')
          else {
            c.setAttribute('class', 'sd-vis')
            for (const p of Array.from(c.children)) p.setAttribute('pathLength', '1')
          }
        } else if (c.localName === 'path' && (c.getAttribute('fill') ?? '').startsWith('url(')) c.setAttribute('class', 'sd-hatch')
      }
      continue
    }
    if (tag === 'rect' && cls === 'frame' && ++frames > 1) state = 'post'
    const cat = tag === 'text' ? 'txt' : state === 'view' ? 'ann' : 'sheet'
    const drawable = tag !== 'text' && (cls === 'frame' || cls === 'thin' || cls === 'cut')
    if (drawable) el.setAttribute('pathLength', '1')
    el.setAttribute('class', [cls ? `sd-${cls}` : '', `sdc-${cat}`, drawable ? 'sd-draw' : ''].filter(Boolean).join(' '))
  }
  return { svg, width, height }
}

export interface SheetInstance {
  root: HTMLDivElement
  svg: SVGSVGElement
  w: number
  h: number
  vars: string
}

/** Free space around the sheet in a stage (CSS px). */
export interface SheetInsets {
  t: number
  r: number
  b: number
  l: number
}

/** Default insets: a small margin, plus room for the status line and the play button in the hero. */
export function sheetInsets(w: number, h: number, hero: boolean): SheetInsets {
  if (hero) return { t: 38, r: 16, b: 52, l: 16 }
  const p = Math.round(Math.min(w, h) * 0.05)
  return { t: p, r: p, b: p, l: p }
}

/** Mapping of the sheet in a stage of w x h CSS pixels: px = dx + k * X, py = dy + k * (H - Y). */
export function sheetFit(t: SheetTemplate, w: number, h: number, ins: SheetInsets): { k: number; dx: number; dy: number } {
  const iw = Math.max(1, w - ins.l - ins.r)
  const ih = Math.max(1, h - ins.t - ins.b)
  const k = Math.min(iw / t.width, ih / t.height)
  return { k, dx: ins.l + (iw - k * t.width) / 2, dy: ins.t + (ih - k * t.height) / 2 }
}

/** Clones the template into a stage layer, with ids made unique. */
export function createSheet(t: SheetTemplate, layer: HTMLElement): SheetInstance {
  const svg = document.importNode(t.svg, true)
  const prefix = `sc${++seq}-`
  const ids = new Map<string, string>()
  for (const el of Array.from(svg.querySelectorAll('[id]'))) {
    const id = el.getAttribute('id')!
    ids.set(id, prefix + id)
    el.setAttribute('id', prefix + id)
  }
  if (ids.size) {
    for (const el of Array.from(svg.querySelectorAll('*'))) {
      for (const a of Array.from(el.attributes)) {
        if (!a.value.includes('#')) continue
        const v = a.value.replace(/url\(#([^)]+)\)/g, (m, id: string) => (ids.has(id) ? `url(#${ids.get(id)})` : m))
        if (v !== a.value) el.setAttribute(a.name, v)
      }
    }
  }
  svg.setAttribute('class', 'sc-sheet-svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  const root = document.createElement('div')
  root.className = 'sc-sheet'
  root.appendChild(svg)
  layer.appendChild(root)
  return { root, svg, w: 0, h: 0, vars: '' }
}

/** Positions the sheet for the stage size and sets stroke widths in screen pixels. */
export function layoutSheet(inst: SheetInstance, t: SheetTemplate, w: number, h: number, drawingScale: number, ins: SheetInsets): void {
  if (inst.w === w && inst.h === h) return
  inst.w = w
  inst.h = h
  const { k, dx, dy } = sheetFit(t, w, h, ins)
  // The wrapper is exactly the sheet's box (the SVG keeps its aspect ratio inside it).
  const st = inst.root.style
  st.left = `${dx}px`
  st.top = `${dy}px`
  st.width = `${Math.max(1, k * t.width)}px`
  st.height = `${Math.max(1, k * t.height)}px`
  const small = k < 0.75
  inst.root.classList.toggle('is-small', small)
  // Widths in user units: sheet mm (frame, annotations) and model mm (view geometry, scaled by the drawing scale).
  const px = (n: number) => String(n / k)
  const pxModel = (n: number) => String(n / (k * Math.max(drawingScale, 1e-6)))
  st.setProperty('--sd-w-frame', px(small ? 0.7 : 0.9))
  st.setProperty('--sd-w-thin', px(small ? 0.5 : 0.7))
  st.setProperty('--sd-w-vis', pxModel(small ? 0.85 : 1.25))
  st.setProperty('--sd-w-hid', pxModel(small ? 0.5 : 0.75))
}

/** Applies the animation state (opacity of the whole sheet and the progress of each category). */
export function paintSheet(inst: SheetInstance, opacity: number, p: { sheet: number; geo: number; hid: number; ann: number; txt: number }): void {
  const f = (n: number) => (Math.round(n * 1000) / 1000).toString()
  const vars = `${f(opacity)}|${f(p.sheet)}|${f(p.geo)}|${f(p.hid)}|${f(p.ann)}|${f(p.txt)}`
  if (vars === inst.vars) return
  inst.vars = vars
  const st = inst.root.style
  st.opacity = f(opacity)
  st.visibility = opacity <= 0.001 ? 'hidden' : 'visible'
  st.setProperty('--p-sheet', f(p.sheet))
  st.setProperty('--p-geo', f(p.geo))
  st.setProperty('--p-hid', f(p.hid))
  st.setProperty('--p-ann', f(p.ann))
  st.setProperty('--p-txt', f(p.txt))
}
