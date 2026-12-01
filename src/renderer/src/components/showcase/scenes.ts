/**
 * The five showcase scenes. Each one is a pure function of the time t of its loop: update() places the camera
 * and sets the uniforms, overlay() draws labels and dimensions on the 2D canvas, dom() drives the inline drawing
 * sheet. The same scene can therefore be rendered at different times in the hero and in its card.
 */
import * as THREE from 'three'
import { fmtDim } from '@shared/drawing/annotate'
import type { Annotation3D, DrawingLayout } from '@shared/drawing/types'
import type { BuildResponse } from '../../kernel/protocol'
import { matrixFromRigid } from '../../viewer/Viewer'
import { exampleModel, partAnnotations, type CardDef } from './cards'
import type { SheetData } from './data'
import {
  aimCamera,
  cleanEdges,
  computeSilhouette,
  eyeDir,
  framingOver,
  halfExtents,
  screenBasis,
  silhouetteSource,
  toScreen,
  type SilhouetteSource,
} from './geometry'
import { edgeMaterial, fillMaterial, revealUniforms, type Palette, type RevealUniforms } from './materials'
import {
  arrowHead,
  check,
  drawTag,
  inOut,
  lerp,
  loopAlpha,
  outCubic,
  polyline,
  restore,
  rgba,
  roundRect,
  seg,
  setFont,
  smooth,
  tagSize,
  type Pt,
} from './overlay'
import { createSheet, layoutSheet, paintSheet, prepareSheet, sheetFit, sheetInsets, type SheetInstance, type SheetTemplate } from './sheet'

export interface ViewInfo {
  /** Stable id of the view (hero / card). */
  key: string
  /** Size in CSS pixels. */
  w: number
  h: number
  dpr: number
  hero: boolean
  /** 2D context of the view, scaled so that one unit is one CSS pixel. */
  ctx: CanvasRenderingContext2D
  /** DOM layer over the canvas (inline SVG of the drawing). */
  layer: HTMLElement | null
}

export interface ShowcaseScene {
  readonly card: CardDef
  readonly scene: THREE.Scene
  readonly camera: THREE.OrthographicCamera
  update(t: number, v: ViewInfo): void
  /** Opacity of the rendered image (applied when it is composited, so hidden lines stay hidden while fading). */
  fade(t: number): number
  overlay(t: number, v: ViewInfo): void
  dom?(t: number, v: ViewInfo): void
  /** Removes what dom() created in a view (the hero switched to another card). */
  detach?(v: ViewInfo): void
  setSheet?(data: SheetData): void
  dispose(): void
}

// ---------------------------------------------------------------------------------------------- 3D model

interface Look {
  fill: THREE.ShaderMaterial
  edge: THREE.ShaderMaterial
  fillOrder?: number
  edgeOrder?: number
}

interface Inst {
  instanceId: string
  group: THREE.Group
  rotT: THREE.Matrix3
  sil: { src: SilhouetteSource; out: Float32Array; attr: THREE.BufferAttribute; geo: THREE.BufferGeometry } | null
}

type Placement = BuildResponse['placements'][number]

/** Free space (CSS px) around the model: top, right, bottom, left. */
interface Insets {
  t: number
  r: number
  b: number
  l: number
}

/** Line-art representation of a built model: fill meshes, clean B-rep edges and dynamic silhouettes. */
class Model3D {
  readonly root = new THREE.Group()
  readonly insts: Inst[] = []
  readonly box = new THREE.Box3()
  readonly center = new THREE.Vector3()
  radius = 1
  points: Float32Array
  private readonly geos: THREE.BufferGeometry[] = []
  private readonly local = new THREE.Vector3()

  constructor(build: BuildResponse, look: (pl: Placement) => Look, transform = new THREE.Matrix4()) {
    const parts = new Map<string, { fill: THREE.BufferGeometry; edges: THREE.BufferGeometry | null; sil: SilhouetteSource | null; verts: Float32Array }>()
    for (const p of build.parts) {
      if (!p.mesh || p.mesh.triangles.length === 0) continue
      const fill = new THREE.BufferGeometry()
      fill.setAttribute('position', new THREE.BufferAttribute(p.mesh.vertices, 3))
      fill.setAttribute('normal', new THREE.BufferAttribute(p.mesh.normals, 3))
      fill.setIndex(new THREE.BufferAttribute(p.mesh.triangles, 1))
      this.geos.push(fill)
      let edges: THREE.BufferGeometry | null = null
      const clean = cleanEdges(p.mesh.edges)
      if (clean.length >= 6) {
        edges = new THREE.BufferGeometry()
        edges.setAttribute('position', new THREE.BufferAttribute(clean, 3))
        this.geos.push(edges)
      }
      let sil: SilhouetteSource | null = null
      try {
        sil = silhouetteSource(p.mesh)
      } catch (e) {
        console.warn('[showcase] siluetas no disponibles:', e)
      }
      parts.set(p.partId, { fill, edges, sil, verts: p.mesh.vertices })
    }
    const m = new THREE.Matrix4()
    const v = new THREE.Vector3()
    const pts: number[] = []
    for (const pl of build.placements) {
      const g = parts.get(pl.partId)
      if (!g) continue
      const L = look(pl)
      const group = new THREE.Group()
      group.matrixAutoUpdate = false
      group.matrix.multiplyMatrices(transform, matrixFromRigid(pl.transform, m))
      const mesh = new THREE.Mesh(g.fill, L.fill)
      mesh.renderOrder = L.fillOrder ?? 0
      mesh.frustumCulled = false
      group.add(mesh)
      if (g.edges) {
        const e = new THREE.LineSegments(g.edges, L.edge)
        e.renderOrder = L.edgeOrder ?? 3
        e.frustumCulled = false
        group.add(e)
      }
      let sil: Inst['sil'] = null
      if (g.sil) {
        const out = new Float32Array(g.sil.tris.length * 2)
        const geo = new THREE.BufferGeometry()
        const attr = new THREE.BufferAttribute(out, 3)
        attr.setUsage(THREE.DynamicDrawUsage)
        geo.setAttribute('position', attr)
        geo.setDrawRange(0, 0)
        this.geos.push(geo)
        const line = new THREE.LineSegments(geo, L.edge)
        line.renderOrder = L.edgeOrder ?? 3
        line.frustumCulled = false
        group.add(line)
        sil = { src: g.sil, out, attr, geo }
      }
      this.root.add(group)
      this.insts.push({ instanceId: pl.instanceId, group, rotT: new THREE.Matrix3().setFromMatrix4(group.matrix).transpose(), sil })
      const n = g.verts.length / 3
      const step = Math.max(1, Math.floor(n / 2500))
      for (let i = 0; i < n; i += step) {
        v.set(g.verts[3 * i]!, g.verts[3 * i + 1]!, g.verts[3 * i + 2]!).applyMatrix4(group.matrix)
        pts.push(v.x, v.y, v.z)
        this.box.expandByPoint(v)
      }
    }
    this.points = Float32Array.from(pts)
    if (this.box.isEmpty()) this.box.set(new THREE.Vector3(-50, -50, -50), new THREE.Vector3(50, 50, 50))
    this.box.getCenter(this.center)
    this.radius = Math.max(1, this.box.getSize(v).length() / 2)
    this.root.updateMatrixWorld(true)
  }

  /** World box of one instance. */
  instanceBox(instanceId: string): THREE.Box3 | null {
    const inst = this.insts.find((i) => i.instanceId === instanceId)
    if (!inst) return null
    const mesh = inst.group.children[0] as THREE.Mesh | undefined
    const geo = mesh?.geometry
    if (!geo) return null
    geo.computeBoundingBox()
    return geo.boundingBox ? geo.boundingBox.clone().applyMatrix4(inst.group.matrix) : null
  }

  updateSilhouettes(eye: THREE.Vector3): void {
    for (const inst of this.insts) {
      const s = inst.sil
      if (!s) continue
      this.local.copy(eye).applyMatrix3(inst.rotT)
      const n = computeSilhouette(s.src, this.local, s.out)
      s.geo.setDrawRange(0, n)
      s.attr.clearUpdateRanges()
      if (n > 0) s.attr.addUpdateRange(0, n * 3)
      s.attr.needsUpdate = true
    }
  }

  dispose(): void {
    for (const g of this.geos) g.dispose()
    this.root.clear()
  }
}

// ---------------------------------------------------------------------------------------------- base scene

abstract class ModelScene implements ShowcaseScene {
  readonly scene = new THREE.Scene()
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000)
  protected model!: Model3D
  protected readonly mats: THREE.Material[] = []
  protected readonly eye = new THREE.Vector3()
  protected readonly right = new THREE.Vector3()
  protected readonly up = new THREE.Vector3()

  constructor(
    readonly card: CardDef,
    protected readonly pal: Palette,
  ) {}

  protected init(build: BuildResponse, look: (pl: Placement) => Look, transform?: THREE.Matrix4): void {
    this.model = new Model3D(build, look, transform)
    this.scene.add(this.model.root)
  }

  protected aim(az: number, el: number, halfH: number, v: ViewInfo, target: THREE.Vector3, shiftX = 0, shiftY = 0): void {
    eyeDir(az, el, this.eye)
    this.aimDir(halfH, v, target, shiftX, shiftY)
  }

  protected aimDir(halfH: number, v: ViewInfo, target: THREE.Vector3, shiftX = 0, shiftY = 0): void {
    aimCamera(this.camera, target, this.eye, halfH, v.w / v.h, this.model.radius, shiftX, shiftY)
    screenBasis(this.eye, this.right, this.up)
    this.model.updateSilhouettes(this.eye)
  }

  protected px(v: ViewInfo, x: number, y: number, z: number): Pt {
    return toScreen(this.camera, x, y, z, v.w, v.h)
  }

  /** Hero insets are designed for a ~520 x 400 stage; smaller (stacked) layouts scale them down. */
  protected heroScale(v: ViewInfo): number {
    return Math.min(1, Math.max(0.5, Math.min(v.w / 520, v.h / 380)))
  }

  /**
   * Frustum that fits half extents inside the view minus insets (CSS px kept free for the overlays), and the
   * shift that centres the model in that box.
   */
  protected fit(ext: { u: number; v: number }, v: ViewInfo, ins: Insets, margin = 1.04): { halfH: number; sx: number; sy: number } {
    if (v.hero) {
      const k = this.heroScale(v)
      ins = { t: ins.t * k, r: ins.r * k, b: ins.b * k, l: ins.l * k }
    }
    const aw = Math.max(8, v.w - ins.l - ins.r)
    const ah = Math.max(8, v.h - ins.t - ins.b)
    const ppm = Math.min(aw / (2 * Math.max(ext.u, 1e-6) * margin), ah / (2 * Math.max(ext.v, 1e-6) * margin))
    return { halfH: v.h / 2 / ppm, sx: (ins.l - ins.r) / (2 * v.w), sy: (ins.b - ins.t) / (2 * v.h) }
  }

  /** Small status line in the top-left corner of the hero. */
  protected status(v: ViewInfo, text: string, alpha: number, active = false): void {
    if (!v.hero || alpha <= 0) return
    const { ctx } = v
    ctx.save()
    ctx.globalAlpha = alpha
    setFont(ctx, 10.5, 500, 0.14)
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillStyle = active ? this.pal.css.accent : this.pal.css.faint
    ctx.beginPath()
    ctx.arc(20, 22, 2.6, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = this.pal.css.dim
    ctx.fillText(text, 30, 22.5)
    restore(ctx)
  }

  /** Rounded "chip" with a check mark, centred horizontally near the bottom of the view. */
  protected chip(v: ViewInfo, text: string, alpha: number): void {
    if (alpha <= 0) return
    const { ctx } = v
    const c = this.pal.css
    const size = v.hero ? 11.5 : 6.8
    ctx.save()
    ctx.globalAlpha = alpha
    setFont(ctx, size, 500, 0.05)
    const tw = ctx.measureText(text).width
    const h = size * 2.2
    const ck = size * 1.45
    const padX = size * 0.85
    const w = padX + ck + tw + padX
    const x = Math.round((v.w - w) / 2)
    const y = Math.round(v.h - h - (v.hero ? 16 : 5) + (1 - alpha) * 4)
    roundRect(ctx, x + 0.5, y + 0.5, w, h, h / 2)
    ctx.fillStyle = 'rgba(11,12,14,0.88)'
    ctx.fill()
    ctx.strokeStyle = rgba(c.accent, 0.55)
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.strokeStyle = c.accent
    ctx.lineWidth = v.hero ? 1.6 : 1
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    check(ctx, x + padX + ck * 0.36, y + h / 2 + 0.5, size * 0.78)
    ctx.fillStyle = c.text
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillText(text, x + padX + ck, y + h / 2 + 0.5 + size * 0.04)
    restore(ctx)
  }

  abstract update(t: number, v: ViewInfo): void

  fade(t: number): number {
    return loopAlpha(t, this.card.duration)
  }

  overlay(_t: number, _v: ViewInfo): void {}

  dispose(): void {
    this.model?.dispose()
    for (const m of this.mats) m.dispose()
  }
}

// ---------------------------------------------------------------------------------------------- 01 · Generar CAD

const PROMPT = 'Brida DN50 de 16 mm con 6 taladros M12…'

class CadScene extends ModelScene {
  private readonly U: RevealUniforms
  private readonly ext: { u: number; v: number }
  private readonly ops: number
  private static readonly AZ0 = -58
  private static readonly RATE = 6
  private static readonly EL = 30

  constructor(card: CardDef, build: BuildResponse, pal: Palette) {
    super(card, pal)
    this.U = revealUniforms(pal)
    const fill = fillMaterial(this.U, pal)
    const edge = edgeMaterial(this.U, pal)
    this.mats.push(fill, edge)
    this.init(build, () => ({ fill, edge }))
    const { AZ0, RATE, EL } = CadScene
    const b = this.model.box
    // Angular sweep around the axis of the flange, starting at the side nearest to the viewer.
    this.U.uFieldMode.value = 2
    this.U.uFieldO.value.set(this.model.center.x, this.model.center.y, b.min.z)
    this.U.uFieldR.value.set(THREE.MathUtils.degToRad(AZ0 + RATE * 3 - 90), Math.max(1, b.max.z - b.min.z))
    this.ext = framingOver(this.model.points, this.model.center, AZ0, AZ0 + RATE * card.duration, EL)
    this.ops = exampleModel('flange').parts[0]?.features.length ?? 0
  }

  private box(v: ViewInfo): { x: number; y: number; w: number; h: number; font: number } {
    if (v.hero) {
      const h = 34
      const w = Math.min(v.w * 0.72, 430)
      return { x: Math.round((v.w - w) / 2), y: v.h - h - 20, w, h, font: 12.5 }
    }
    const h = Math.max(15, Math.round(v.h * 0.17))
    const w = Math.round(v.w * 0.88)
    return { x: Math.round((v.w - w) / 2), y: v.h - h - Math.round(v.h * 0.07), w, h, font: Math.max(7, h * 0.44) }
  }

  update(t: number, v: ViewInfo): void {
    const { AZ0, RATE, EL } = CadScene
    const b = this.box(v)
    // The bottom inset is the prompt box itself (not scaled with the stage).
    const ins = v.hero ? { t: 48, r: 54, b: (v.h - b.y + 12) / this.heroScale(v), l: 54 } : { t: 7, r: 9, b: v.h - b.y + 4, l: 9 }
    const f = this.fit(this.ext, v, ins)
    this.U.uProgress.value = (1 + this.U.uTip.value) * inOut(seg(t, 2.9, 6.4))
    this.aim(AZ0 + RATE * t, EL, f.halfH, v, this.model.center, f.sx, f.sy)
  }

  override overlay(t: number, v: ViewInfo): void {
    const { ctx } = v
    const c = this.pal.css
    const a = loopAlpha(t, this.card.duration)
    if (a <= 0) return
    const b = this.box(v)
    ctx.save()
    ctx.globalAlpha = a
    const sending = seg(t, 2.45, 2.7)
    const sent = t >= 2.6
    const done = t >= 6.4
    // Input box.
    roundRect(ctx, b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1, b.h / 2)
    ctx.fillStyle = 'rgba(255,255,255,0.035)'
    ctx.fill()
    ctx.lineWidth = 1
    ctx.strokeStyle = sent && !done ? rgba(c.accent, 0.5) : `rgba(255,255,255,${(0.13 + 0.25 * sending * (1 - seg(t, 2.7, 3.2))).toFixed(3)})`
    ctx.stroke()
    const padL = b.h * 0.42
    setFont(ctx, b.font, 500, 0.01)
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    const cy = b.y + b.h / 2 + b.font * 0.04
    ctx.fillStyle = c.accent
    ctx.fillText('›', b.x + padL, cy)
    const textX = b.x + padL + b.font * 0.95
    const btn = b.h - (v.hero ? 10 : 5)
    const textW = b.w - (textX - b.x) - btn - b.h * 0.35
    const typed = PROMPT.slice(0, Math.round(PROMPT.length * seg(t, 0.45, 2.45)))
    const tw = ctx.measureText(typed).width
    const scroll = Math.max(0, tw - textW + b.font * 0.6)
    ctx.save()
    ctx.beginPath()
    ctx.rect(textX - 1, b.y, textW + 2, b.h)
    ctx.clip()
    ctx.fillStyle = sent ? rgba(c.text, 0.55) : c.text
    ctx.fillText(typed, textX - scroll, cy)
    // Caret: blinks while idle, solid while typing, hidden once sent.
    const typing = t >= 0.45 && t < 2.45
    if (!sent && (typing || Math.floor(t * 2.2) % 2 === 0)) {
      ctx.fillStyle = c.accent
      ctx.fillRect(textX - scroll + tw + 1.5, cy - b.font * 0.62, Math.max(1, b.font * 0.1), b.font * 1.2)
    }
    restore(ctx)
    // Send button: arrow, then a spinner while the model is generated, then a check.
    const bx = b.x + b.w - btn / 2 - (b.h - btn) / 2
    const by = b.y + b.h / 2
    ctx.beginPath()
    ctx.arc(bx, by, btn / 2, 0, Math.PI * 2)
    ctx.fillStyle = sent ? (done ? rgba(c.accent, 0.18) : rgba(c.accent, 0.9 - 0.7 * seg(t, 2.7, 3.3))) : 'rgba(255,255,255,0.08)'
    ctx.fill()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = v.hero ? 1.5 : 1
    const r = btn * 0.26
    if (!sent) {
      ctx.strokeStyle = typed.length === PROMPT.length ? c.text : c.dim
      ctx.beginPath()
      ctx.moveTo(bx - r, by)
      ctx.lineTo(bx + r, by)
      ctx.moveTo(bx + r * 0.2, by - r * 0.8)
      ctx.lineTo(bx + r, by)
      ctx.lineTo(bx + r * 0.2, by + r * 0.8)
      ctx.stroke()
    } else if (!done) {
      ctx.strokeStyle = c.accent
      const s = t * 5
      ctx.beginPath()
      ctx.arc(bx, by, r * 1.05, s, s + Math.PI * 1.3)
      ctx.stroke()
    } else {
      ctx.strokeStyle = c.accent
      check(ctx, bx, by, r * 1.7)
    }
    restore(ctx)
    if (v.hero) {
      if (t < 2.6) this.status(v, 'PROMPT', a, typing)
      else if (!done) this.status(v, 'GENERANDO MODELO · OPENCASCADE', a, true)
      else this.status(v, `MODELO PARAMÉTRICO · ${this.ops} OPERACIONES`, a)
    }
  }
}

// ---------------------------------------------------------------------------------------------- 02 · Planos 2D

class DrawingScene extends ModelScene {
  private readonly U: RevealUniforms
  private readonly extIso: { u: number; v: number }
  private readonly extFront: { u: number; v: number }
  private template: SheetTemplate | null = null
  private layout: DrawingLayout | null = null
  private readonly sheets = new Map<string, SheetInstance>()
  private readonly target = new THREE.Vector3()
  private static readonly AZ0 = -42
  private static readonly EL0 = 24
  private static readonly T_ROT = 2.5
  private static readonly T_FRONT = 4.0

  constructor(card: CardDef, build: BuildResponse, pal: Palette) {
    super(card, pal)
    this.U = revealUniforms(pal)
    const fill = fillMaterial(this.U, pal)
    const edge = edgeMaterial(this.U, pal)
    this.mats.push(fill, edge)
    this.init(build, () => ({ fill, edge }))
    const b = this.model.box
    this.U.uFieldMode.value = 1
    this.U.uFieldO.value.set(b.min.x, 0, 0)
    this.U.uFieldD.value.set(1, 0, 0)
    this.U.uFieldR.value.set(0, Math.max(1, b.max.x - b.min.x))
    const { AZ0, EL0, T_ROT } = DrawingScene
    this.extIso = framingOver(this.model.points, this.model.center, AZ0, AZ0 + 4 * T_ROT, EL0)
    this.extFront = halfExtents(this.model.points, this.model.center, eyeDir(0, 0))
  }

  setSheet(data: SheetData): void {
    this.template = prepareSheet(data.svg)
    this.layout = this.template ? data.layout : null
    if (!this.template) console.warn('[showcase] no se pudo preparar el plano de la escuadra')
  }

  /** Camera that puts the 3D front view exactly over the front view of the sheet in this stage. */
  private sheetPose(v: ViewInfo): { target: THREE.Vector3; halfH: number } | null {
    const tpl = this.template
    const front = this.layout?.views.find((x) => x.id === 'front')
    if (!tpl || !this.layout || !front) return null
    const { k, dx, dy } = sheetFit(tpl, v.w, v.h, sheetInsets(v.w, v.h, v.hero))
    const ppm = k * this.layout.scale
    return {
      target: new THREE.Vector3((v.w / 2 - dx - k * front.ox) / ppm, this.model.center.y, (dy + k * tpl.height - k * front.oy - v.h / 2) / ppm),
      halfH: v.h / 2 / ppm,
    }
  }

  update(t: number, v: ViewInfo): void {
    const { AZ0, EL0, T_ROT, T_FRONT } = DrawingScene
    const u = inOut(seg(t, T_ROT, T_FRONT))
    const az = lerp(AZ0 + 4 * Math.min(t, T_ROT), 0, u)
    const el = lerp(EL0, 0, u)
    const A = this.fit(this.extIso, v, v.hero ? { t: 48, r: 30, b: 30, l: 30 } : { t: 7, r: 7, b: 7, l: 7 })
    const pose = this.sheetPose(v)
    const B = pose ? { halfH: pose.halfH, sx: 0, sy: 0 } : this.fit(this.extFront, v, v.hero ? { t: 60, r: 60, b: 60, l: 60 } : { t: 14, r: 14, b: 14, l: 14 })
    this.target.copy(this.model.center)
    if (pose) this.target.lerp(pose.target, u)
    const halfH = Math.exp(lerp(Math.log(A.halfH), Math.log(B.halfH), u))
    this.U.uProgress.value = (1 + this.U.uTip.value) * inOut(seg(t, 0.15, 1.6))
    this.aim(az, el, halfH, v, this.target, lerp(A.sx, B.sx, u), lerp(A.sy, B.sy, u))
  }

  /** The 3D view fades out once it sits on the front view of the sheet. */
  override fade(t: number): number {
    const T = DrawingScene.T_FRONT
    return loopAlpha(t, this.card.duration) * (this.layout ? 1 - smooth(seg(t, T + 0.05, T + 0.7)) : 1)
  }

  dom(t: number, v: ViewInfo): void {
    if (!v.layer || !this.template || !this.layout) return
    let inst = this.sheets.get(v.key)
    if (!inst) {
      inst = createSheet(this.template, v.layer)
      this.sheets.set(v.key, inst)
    }
    layoutSheet(inst, this.template, v.w, v.h, this.layout.scale, sheetInsets(v.w, v.h, v.hero))
    const s = t - DrawingScene.T_FRONT
    paintSheet(inst, loopAlpha(t, this.card.duration) * smooth(seg(s, 0, 0.65)), {
      sheet: inOut(seg(s, 0.1, 1.5)),
      geo: inOut(seg(s, 0.35, 1.9)),
      hid: smooth(seg(s, 1.2, 2.0)),
      ann: inOut(seg(s, 1.4, 2.6)),
      txt: smooth(seg(s, 2.0, 3.0)),
    })
  }

  detach(v: ViewInfo): void {
    const inst = this.sheets.get(v.key)
    inst?.root.remove()
    this.sheets.delete(v.key)
  }

  override overlay(t: number, v: ViewInfo): void {
    if (!v.hero) return
    const a = loopAlpha(t, this.card.duration)
    const { T_ROT, T_FRONT } = DrawingScene
    if (t < T_ROT) this.status(v, 'VISTA ISOMÉTRICA', a)
    else if (t < T_FRONT || !this.layout) this.status(v, 'ALZADO', a, true)
    else this.status(v, `PLANO ${this.layout.format} · ESCALA ${this.layout.title.scaleText}`, a)
  }

  override dispose(): void {
    for (const inst of this.sheets.values()) inst.root.remove()
    this.sheets.clear()
    super.dispose()
  }
}

// ---------------------------------------------------------------------------------------------- 03 · Anotaciones 3D

type HoleAnn = Extract<Annotation3D, { kind: 'hole' }>

class AnnotScene extends ModelScene {
  private readonly U: RevealUniforms
  private readonly ext: { u: number; v: number }
  private readonly hole: HoleAnn | null
  private readonly holeIndex: number
  private readonly zMin: number
  private readonly zMax: number
  private readonly outerR: number
  private static readonly AZ0 = -66
  private static readonly RATE = 4
  private static readonly EL = 36

  constructor(card: CardDef, build: BuildResponse, pal: Palette) {
    super(card, pal)
    this.U = revealUniforms(pal)
    const fill = fillMaterial(this.U, pal)
    const edge = edgeMaterial(this.U, pal)
    this.mats.push(fill, edge)
    this.init(build, () => ({ fill, edge }))
    const { AZ0, RATE, EL } = AnnotScene
    const part = build.parts[0]
    const ann = partAnnotations(exampleModel('flange'), part?.partId ?? 'flange', part?.bbox ?? null)
    this.hole = ann.find((a): a is HoleAnn => a.kind === 'hole') ?? null
    const z = ann.find((a): a is Extract<Annotation3D, { kind: 'overall' }> => a.kind === 'overall' && a.axis === 2)
    this.zMin = z?.min ?? this.model.box.min.z
    this.zMax = z?.max ?? this.model.box.max.z
    const outer = ann.find((a): a is Extract<Annotation3D, { kind: 'diameter' }> => a.kind === 'diameter' && !a.inner)
    this.outerR = outer ? outer.diameter / 2 : (this.model.box.max.x - this.model.box.min.x) / 2
    // The callout points at the hole on the right-hand side of the view, slightly towards the back.
    const want = THREE.MathUtils.degToRad(AZ0 + RATE * 4 + 25)
    let best = 0
    let bestD = Infinity
    this.hole?.centers.forEach((c, i) => {
      const a = Math.atan2(c[1], c[0])
      const d = Math.abs(Math.atan2(Math.sin(a - want), Math.cos(a - want)))
      if (d < bestD) {
        bestD = d
        best = i
      }
    })
    this.holeIndex = best
    this.ext = framingOver(this.model.points, this.model.center, AZ0, AZ0 + RATE * card.duration, EL)
  }

  update(t: number, v: ViewInfo): void {
    const { AZ0, RATE, EL } = AnnotScene
    const f = this.fit(this.ext, v, v.hero ? { t: 64, r: 30, b: 58, l: 78 } : { t: 22, r: 7, b: 6, l: 22 })
    this.aim(AZ0 + RATE * t, EL, f.halfH, v, this.model.center, f.sx, f.sy)
  }

  /** Point of a circle (centre c, radius r, horizontal plane) nearest on screen to a target. */
  private nearestOnCircle(v: ViewInfo, c: [number, number, number], r: number, target: Pt): { p: Pt; angle: number } {
    let best: Pt = [0, 0]
    let bestA = 0
    let bestD = Infinity
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2
      const p = this.px(v, c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), c[2])
      const d = Math.hypot(p[0] - target[0], p[1] - target[1])
      if (d < bestD) {
        bestD = d
        best = p
        bestA = a
      }
    }
    return { p: best, angle: bestA }
  }

  /** Leader (anchor -> elbow -> shoulder) and its label, popping in at time t0. */
  private callout(v: ViewInfo, t: number, t0: number, anchor: Pt, label: string, side: 'left' | 'right', at: Pt): void {
    const { ctx } = v
    const c = this.pal.css
    const pLine = smooth(seg(t, t0, t0 + 0.45))
    if (pLine <= 0) return
    const size = v.hero ? 12 : 7.4
    const st = { size, color: c.text, bg: 'rgba(11,12,14,0.9)', border: rgba(c.accent, 0.75), radius: v.hero ? 5 : 3, spacing: 0.03 }
    const sz = tagSize(ctx, label, st)
    const boxX = side === 'right' ? at[0] - sz.w : at[0]
    const shoulder: Pt = side === 'right' ? [boxX, at[1]] : [boxX + sz.w, at[1]]
    const elbow: Pt = [shoulder[0] + (side === 'right' ? -1 : 1) * (v.hero ? 16 : 7), at[1]]
    ctx.strokeStyle = c.accent
    ctx.fillStyle = c.accent
    ctx.lineWidth = v.hero ? 1.2 : 0.9
    polyline(ctx, [anchor, elbow, shoulder], pLine)
    ctx.beginPath()
    ctx.arc(anchor[0], anchor[1], v.hero ? 2.4 : 1.5, 0, Math.PI * 2)
    ctx.fill()
    const pop = outCubic(seg(t, t0 + 0.3, t0 + 0.6))
    if (pop <= 0) return
    ctx.save()
    ctx.globalAlpha *= pop
    const sc = 0.94 + 0.06 * pop
    ctx.translate(boxX + sz.w / 2, at[1])
    ctx.scale(sc, sc)
    drawTag(ctx, label, -sz.w / 2, -sz.h / 2, st)
    restore(ctx)
  }

  override overlay(t: number, v: ViewInfo): void {
    const { ctx } = v
    const c = this.pal.css
    const a = loopAlpha(t, this.card.duration)
    if (a <= 0) return
    ctx.save()
    ctx.globalAlpha = a
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const m = v.hero ? 18 : 6
    const topY = v.hero ? 30 : 11
    // 1 · Hole callout (top right).
    const hole = this.hole
    const hc = hole?.centers[this.holeIndex]
    if (hole && hc) {
      const at: Pt = [v.w - m, topY]
      const near = this.nearestOnCircle(v, hc, hole.diameter / 2, at)
      this.callout(v, t, 0.9, near.p, hole.lines[0] ?? '', 'right', at)
    }
    // 2 · Bolt circle (top left): dash-dot circle drawn on, then its diameter.
    if (hole?.pattern) {
      const pc = hole.pattern.center
      const pr = hole.pattern.radius
      const at: Pt = [m, topY + (v.hero ? 0 : 0)]
      const start = this.nearestOnCircle(v, pc, pr, [at[0] + 40, at[1] + 40])
      const draw = inOut(seg(t, 2.0, 2.9))
      if (draw > 0) {
        const pts: Pt[] = []
        for (let i = 0; i <= 96; i++) {
          const ang = start.angle + (i / 96) * Math.PI * 2
          pts.push(this.px(v, pc[0] + pr * Math.cos(ang), pc[1] + pr * Math.sin(ang), pc[2]))
        }
        ctx.save()
        ctx.strokeStyle = rgba(c.accent, 0.85)
        ctx.lineWidth = v.hero ? 1 : 0.8
        ctx.setLineDash(v.hero ? [9, 3, 1.5, 3] : [4, 1.6, 0.8, 1.6])
        polyline(ctx, pts, draw)
        restore(ctx)
        this.callout(v, t, 2.5, start.p, `Ø${fmtDim(2 * pr)}`, 'left', at)
      }
    }
    // 3 · Thickness: dimension on the left-most edge of the rim.
    const dimP = smooth(seg(t, 3.4, 3.9))
    if (dimP > 0) {
      let bestA = 0
      let bestX = Infinity
      const zMid = (this.zMin + this.zMax) / 2
      for (let i = 0; i < 72; i++) {
        const ang = (i / 72) * Math.PI * 2
        const p = this.px(v, this.outerR * Math.cos(ang), this.outerR * Math.sin(ang), zMid)
        if (p[0] < bestX) {
          bestX = p[0]
          bestA = ang
        }
      }
      const x = this.outerR * Math.cos(bestA)
      const y = this.outerR * Math.sin(bestA)
      const p0 = this.px(v, x, y, this.zMin)
      const p1 = this.px(v, x, y, this.zMax)
      const off = v.hero ? 26 : 9
      const lx = Math.min(p0[0], p1[0]) - off
      ctx.strokeStyle = c.accent
      ctx.fillStyle = c.accent
      ctx.lineWidth = v.hero ? 1 : 0.8
      polyline(ctx, [[p0[0] - 3, p0[1]], [lx - 4, p0[1]]], dimP)
      polyline(ctx, [[p1[0] - 3, p1[1]], [lx - 4, p1[1]]], dimP)
      const lp = smooth(seg(t, 3.6, 4.1))
      if (lp > 0) {
        const yTop = Math.min(p0[1], p1[1])
        const yBot = Math.max(p0[1], p1[1])
        const mid = (yTop + yBot) / 2
        polyline(ctx, [[lx, mid], [lx, lerp(mid, yTop, lp)]], 1)
        polyline(ctx, [[lx, mid], [lx, lerp(mid, yBot, lp)]], 1)
        const as = v.hero ? 6 : 3
        if (lp >= 0.999 && yBot - yTop > as * 2.2) {
          arrowHead(ctx, [lx, yTop], [0, -1], as)
          arrowHead(ctx, [lx, yBot], [0, 1], as)
        }
        const size = v.hero ? 12 : 7.4
        ctx.save()
        ctx.globalAlpha *= lp
        setFont(ctx, size, 600, 0.03)
        ctx.textAlign = 'right'
        ctx.textBaseline = 'middle'
        ctx.fillStyle = c.text
        ctx.fillText(fmtDim(this.zMax - this.zMin), lx - (v.hero ? 7 : 3), mid + 0.5)
        restore(ctx)
      }
    }
    restore(ctx)
    if (v.hero) this.chip(v, 'Listas para CATIA · anotaciones FTA', a * smooth(seg(t, 4.6, 5.1)))
  }
}

// ---------------------------------------------------------------------------------------------- 04 · Ida y vuelta

class RoundTripScene extends ModelScene {
  private readonly U: RevealUniforms
  private readonly ext: { u: number; v: number }
  private readonly step: { zMax: number; r: number }
  private readonly len: number
  private readonly docName: string
  private readonly axisDir = new THREE.Vector3()
  private static readonly AZ0 = -26
  private static readonly RATE = 1.8
  private static readonly EL = 18
  private static readonly T_EDIT = 2.0
  private static readonly T_BACK = 5.3

  constructor(card: CardDef, build: BuildResponse, pal: Palette) {
    super(card, pal)
    this.U = revealUniforms(pal)
    const fill = fillMaterial(this.U, pal)
    const edge = edgeMaterial(this.U, pal)
    this.mats.push(fill, edge)
    const part = build.parts[0]
    const z0 = part?.bbox?.[0][2] ?? 0
    const z1 = part?.bbox?.[1][2] ?? 100
    this.len = Math.max(1, z1 - z0)
    // Lay the shaft down: its axis (Z) along X, centred on the origin.
    const transform = new THREE.Matrix4().makeTranslation(-(z0 + z1) / 2, 0, 0).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2))
    this.init(build, () => ({ fill, edge }), transform)
    const model = exampleModel('shaft')
    this.docName = `${model.parts[0]?.name ?? model.name}.CATPart`
    const rev = partAnnotations(model, part?.partId ?? 'shaft', part?.bbox ?? null).find(
      (a): a is Extract<Annotation3D, { kind: 'revolved' }> => a.kind === 'revolved',
    )
    const first = rev?.steps[0]
    this.step = first ? { zMax: first.to, r: first.diameter / 2 } : { zMax: this.len * 0.4, r: 10 }
    this.U.uDeform.value.set(this.step.zMax, this.step.r, 1, 1)
    this.U.uFieldMode.value = 1
    this.U.uFieldO.value.set(-this.len / 2, 0, 0)
    this.U.uFieldD.value.set(1, 0, 0)
    this.U.uFieldR.value.set(0, this.len)
    this.axisDir.set(1, 0, 0)
    const { AZ0, RATE, EL } = RoundTripScene
    // Frame with the step at its largest so it never leaves the view.
    const ext = framingOver(this.model.points, this.model.center, AZ0, AZ0 + RATE * card.duration, EL)
    this.ext = { u: ext.u, v: ext.v * 1.12 }
  }

  /** Diameter of the edited step: grows, overshoots a little and settles. */
  private diameter(t: number): number {
    const d0 = 2 * this.step.r
    return d0 + d0 * 0.4 * inOut(seg(t, 2.3, 3.5)) - d0 * 0.15 * inOut(seg(t, 3.75, 4.6))
  }

  update(t: number, v: ViewInfo): void {
    const { AZ0, RATE, EL } = RoundTripScene
    this.U.uDeform.value.z = this.diameter(t) / (2 * this.step.r)
    this.U.uHi.value = smooth(seg(t, 2.0, 2.4)) * (1 - smooth(seg(t, 5.9, 6.6)))
    this.U.uProgress.value = (1 + this.U.uTip.value) * inOut(seg(t, 0.25, 1.7))
    const f = this.fit(this.ext, v, v.hero ? { t: 96, r: 34, b: 62, l: 34 } : { t: 26, r: 8, b: 10, l: 8 })
    this.aim(AZ0 + RATE * t, EL, f.halfH, v, this.model.center, f.sx, f.sy)
  }

  override overlay(t: number, v: ViewInfo): void {
    const { ctx } = v
    const c = this.pal.css
    const a = loopAlpha(t, this.card.duration)
    if (a <= 0) return
    const { T_EDIT, T_BACK } = RoundTripScene
    ctx.save()
    ctx.globalAlpha = a
    // Tag CATIA -> CIMA -> CATIA with the current stage highlighted.
    const stage = t < T_EDIT ? 0 : t < T_BACK ? 1 : 2
    const words = ['CATIA', 'CIMA', 'CATIA']
    const size = v.hero ? 10.5 : 6.6
    setFont(ctx, size, 600, 0.12)
    const arrow = '  →  '
    const widths = words.map((w) => ctx.measureText(w).width)
    const aw = ctx.measureText(arrow).width
    const padX = size * 1.0
    const dot = size * 0.9
    const w = widths.reduce((s, x) => s + x, 0) + 2 * aw + 2 * padX + dot
    const h = size * 2.3
    const x0 = v.hero ? 16 : 6
    const y0 = v.hero ? 14 : 6
    roundRect(ctx, x0 + 0.5, y0 + 0.5, w, h, h / 2)
    ctx.fillStyle = 'rgba(11,12,14,0.86)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.fillStyle = c.accent
    ctx.beginPath()
    ctx.arc(x0 + padX + dot * 0.3, y0 + h / 2 + 0.5, size * 0.22, 0, Math.PI * 2)
    ctx.fill()
    let x = x0 + padX + dot
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    words.forEach((word, i) => {
      ctx.fillStyle = i === stage ? c.accentText : i < stage ? rgba(c.text, 0.8) : c.faint
      ctx.fillText(word, x, y0 + h / 2 + 0.5)
      x += widths[i]!
      if (i < 2) {
        ctx.fillStyle = c.faint
        ctx.fillText(arrow, x, y0 + h / 2 + 0.5)
        x += aw
      }
    })
    // Diameter of the edited step (inline dimension across the shaft).
    const dimA = smooth(seg(t, 2.05, 2.45)) * (1 - smooth(seg(t, 5.9, 6.5)))
    if (dimA > 0) {
      const d = this.diameter(t)
      const r = d / 2
      // Axial middle of the step, in world coordinates (the shaft lies along X, centred on the origin).
      const xm = -this.len / 2 + this.step.zMax / 2
      const perp = this.up.clone().addScaledVector(this.axisDir, -this.up.dot(this.axisDir)).normalize()
      const p0 = this.px(v, xm + perp.x * r, perp.y * r, perp.z * r)
      const p1 = this.px(v, xm - perp.x * r, -perp.y * r, -perp.z * r)
      ctx.save()
      ctx.globalAlpha *= dimA
      ctx.strokeStyle = c.accent
      ctx.fillStyle = c.accent
      ctx.lineWidth = v.hero ? 1.2 : 0.9
      polyline(ctx, [p0, p1], 1)
      const as = v.hero ? 6.5 : 3.2
      const dir: Pt = [p0[0] - p1[0], p0[1] - p1[1]]
      arrowHead(ctx, p0, dir, as)
      arrowHead(ctx, p1, [-dir[0], -dir[1]], as)
      if (v.hero) {
        const label = `Ø${fmtDim(Math.round(d * 10) / 10)}`
        const st = { size: 12, color: c.accentText, bg: 'rgba(11,12,14,0.9)', border: rgba(c.accent, 0.7), radius: 5, spacing: 0.03 }
        const sz = tagSize(ctx, label, st)
        const top = p0[1] < p1[1] ? p0 : p1
        drawTag(ctx, label, top[0] - sz.w / 2, top[1] - sz.h - 10, st)
      }
      restore(ctx)
    }
    restore(ctx)
    if (v.hero) this.chip(v, `Actualizado en ${this.docName}`, a * smooth(seg(t, T_BACK + 0.2, T_BACK + 0.7)))
  }
}

// ---------------------------------------------------------------------------------------------- 05 · Referencia

class ReferenceScene extends ModelScene {
  private readonly Ur: RevealUniforms
  private readonly Un: RevealUniforms
  private readonly ext: { u: number; v: number }
  private static readonly AZ0 = -38
  private static readonly RATE = 2.6
  private static readonly EL = 22

  constructor(card: CardDef, build: BuildResponse, pal: Palette) {
    super(card, pal)
    this.Ur = revealUniforms(pal)
    this.Un = revealUniforms(pal)
    const refFill = fillMaterial(this.Ur, pal, { tint: pal.refTint, tintAmt: 1, body: 0.12, rim: 0.1, translucent: true })
    const refEdge = edgeMaterial(this.Ur, pal, { color: pal.refLine, alpha: 0.8, depthWrite: true })
    const newFill = fillMaterial(this.Un, pal)
    const newEdge = edgeMaterial(this.Un, pal)
    this.mats.push(refFill, refEdge, newFill, newEdge)
    const model = exampleModel('assembly')
    const baseId = model.instances?.find((i) => i.fixed)?.id ?? 'base'
    this.init(build, (pl) =>
      pl.instanceId === baseId ? { fill: refFill, edge: refEdge, fillOrder: 2, edgeOrder: 1 } : { fill: newFill, edge: newEdge, fillOrder: 0, edgeOrder: 3 },
    )
    const base = this.model.instanceBox(baseId)
    const z0 = base ? base.max.z : this.model.box.min.z
    this.Un.uFieldMode.value = 1
    this.Un.uFieldO.value.set(0, 0, 0)
    this.Un.uFieldD.value.set(0, 0, 1)
    this.Un.uFieldR.value.set(z0, Math.max(z0 + 1, this.model.box.max.z))
    const { AZ0, RATE, EL } = ReferenceScene
    this.ext = framingOver(this.model.points, this.model.center, AZ0, AZ0 + RATE * card.duration, EL)
  }

  update(t: number, v: ViewInfo): void {
    const { AZ0, RATE, EL } = ReferenceScene
    this.Ur.uAlpha.value = smooth(seg(t, 0.1, 0.9))
    this.Un.uProgress.value = (1 + this.Un.uTip.value) * inOut(seg(t, 1.2, 4.9))
    const f = this.fit(this.ext, v, v.hero ? { t: 70, r: 30, b: 62, l: 30 } : { t: 8, r: 8, b: 8, l: 8 })
    this.aim(AZ0 + RATE * t, EL, f.halfH, v, this.model.center, f.sx, f.sy)
  }

  override overlay(t: number, v: ViewInfo): void {
    const { ctx } = v
    const c = this.pal.css
    const a = loopAlpha(t, this.card.duration)
    if (a <= 0 || !v.hero) return
    ctx.save()
    ctx.globalAlpha = a
    const size = 10.5
    const x = 18
    let y = 22
    const rows: Array<{ text: string; color: string; line: string; t0: number }> = [
      { text: 'EXISTENTE · CATIA', color: c.dim, line: rgba('#7b8491', 0.95), t0: 0.3 },
      { text: 'NUEVO · CIMA', color: c.text, line: c.text, t0: 1.2 },
    ]
    setFont(ctx, size, 600, 0.12)
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    for (const r of rows) {
      const p = smooth(seg(t, r.t0, r.t0 + 0.5))
      if (p > 0) {
        ctx.save()
        ctx.globalAlpha *= p
        ctx.strokeStyle = r.line
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.moveTo(x, y)
        ctx.lineTo(x + size * 1.6, y)
        ctx.stroke()
        ctx.fillStyle = r.color
        ctx.fillText(r.text, x + size * 2.3, y + 0.5)
        restore(ctx)
      }
      y += size * 1.9
    }
    restore(ctx)
    this.chip(v, 'Sin interferencias con la referencia', a * smooth(seg(t, 5.2, 5.7)))
  }
}

// ---------------------------------------------------------------------------------------------- factory

export function createScene(card: CardDef, build: BuildResponse, pal: Palette): ShowcaseScene {
  switch (card.id) {
    case 'cad':
      return new CadScene(card, build, pal)
    case 'drawing':
      return new DrawingScene(card, build, pal)
    case 'annotations':
      return new AnnotScene(card, build, pal)
    case 'roundtrip':
      return new RoundTripScene(card, build, pal)
    case 'reference':
      return new ReferenceScene(card, build, pal)
  }
}
