/**
 * Ajustín, the CIMA mascot: a friendly adjustable wrench ("llave inglesa") built procedurally with three.js.
 *
 * Anatomy, in the frame of the upright wrench (jaw opening upwards, +Z towards the viewer):
 * - the forged body (handle with its hanging hole, head and fixed jaw), extruded with rounded bevels;
 * - the movable jaw, which slides along X when it "talks";
 * - the throat window with the rack and the knurled worm screw that drives it (it turns with the jaw);
 * - the face: two glossy eyes that blink and look around, and happy "^ ^" eyes for celebrations.
 *
 * Brushed steel with a touch of CIMA blue (the worm screw and a blue rim light), soft studio reflections
 * (RoomEnvironment). The loop only runs while the canvas is on screen and the window is visible (30 fps at
 * rest, 60 fps while talking or celebrating); with reduced motion only still frames are drawn. dispose() frees
 * every GPU resource and the WebGL context.
 */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export interface MascotOptions {
  /** prefers-reduced-motion: no idle motion, still frames only. */
  reducedMotion: boolean
  /** Called when WebGL is lost (the component shows its static fallback). */
  onLost?: () => void
}

// ------------------------------------------------------------------------------------------ dimensions

/** Body thickness and bevel (model units: the wrench is ~4 units tall). */
const BODY_DEPTH = 0.42
const BODY_BEVEL = 0.075
const JAW_DEPTH = 0.34
const JAW_BEVEL = 0.06
/** Opening of the movable jaw at rest and fully open (X travel). */
const JAW_REST = 0.02
const JAW_OPEN = 0.2
/** Worm screw: pitch of the thread. The worm turns 2π every pitch of jaw travel (it drives the rack). */
const WORM_PITCH = 0.075
/** Centre of the worm (in the throat, where the head meets the handle). */
const WORM_Y = -0.27
const EYE_Y = 0.47
const EYE_X = 0.28
const SMILE_Y = 0.2
const HANDLE_END_Y = -2.15

const FRONT_Z = BODY_DEPTH / 2

// ------------------------------------------------------------------------------------------ geometry

function extrude(shape: THREE.Shape, depth: number, bevel: number, curveSegments = 20): THREE.BufferGeometry {
  const core = Math.max(0.01, depth - 2 * bevel)
  const raw = new THREE.ExtrudeGeometry(shape, {
    depth: core,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 6,
    curveSegments,
  })
  raw.translate(0, 0, -core / 2)
  // Smooth the bevels but keep the creases of the outline corners. The helper welds vertices on a 0.01 grid,
  // so it works on a copy scaled to hundredths of a unit.
  raw.scale(100, 100, 100)
  const g = toCreasedNormals(raw, (40 * Math.PI) / 180)
  g.scale(0.01, 0.01, 0.01)
  return g
}

/** Handle + head + fixed jaw, with the hanging hole and the throat window. */
function bodyShape(): THREE.Shape {
  const s = new THREE.Shape()
  const hw0 = 0.26 // half width at the end of the handle
  const hw1 = 0.3 // half width at the neck
  const neck = -0.8
  s.moveTo(-hw0, HANDLE_END_Y)
  s.absarc(0, HANDLE_END_Y, hw0, Math.PI, 0, false)
  s.lineTo(hw1, neck)
  // Throat flaring into the right side of the head.
  s.bezierCurveTo(hw1 + 0.02, neck + 0.3, 0.54, -0.34, 0.8, -0.08)
  s.bezierCurveTo(0.99, 0.12, 1.04, 0.5, 0.96, 0.78)
  // Channel of the movable jaw and bottom of the slot (a small fillet into the fixed jaw).
  s.lineTo(-0.24, 0.84)
  s.quadraticCurveTo(-0.3, 0.84, -0.3, 0.9)
  // Inner face of the fixed jaw, rounded tip and the swept back of the jaw.
  s.lineTo(-0.3, 1.58)
  s.quadraticCurveTo(-0.3, 1.72, -0.44, 1.74)
  s.bezierCurveTo(-0.72, 1.77, -0.96, 1.62, -1.01, 1.3)
  s.bezierCurveTo(-1.07, 0.96, -1.04, 0.3, -0.8, -0.08)
  s.bezierCurveTo(-0.54, -0.34, -hw1 - 0.02, neck + 0.3, -hw1, neck)
  s.lineTo(-hw0, HANDLE_END_Y)

  const hole = new THREE.Path()
  hole.absarc(0, HANDLE_END_Y, 0.1, 0, Math.PI * 2, true)
  s.holes.push(hole)
  s.holes.push(roundedRect(-0.29, WORM_Y - 0.155, 0.58, 0.325, 0.1, true))
  return s
}

/** Movable jaw (its slide and rack run inside the head, only the rack shows in the throat window). */
function jawShape(): THREE.Shape {
  const s = new THREE.Shape()
  s.moveTo(0.3, 0.72)
  s.lineTo(0.86, 0.72)
  s.bezierCurveTo(0.97, 0.74, 1.0, 0.86, 0.99, 1.0)
  s.bezierCurveTo(0.97, 1.34, 0.8, 1.6, 0.56, 1.64)
  s.quadraticCurveTo(0.3, 1.68, 0.3, 1.5)
  s.lineTo(0.3, 0.72)
  return s
}

function roundedRect(x: number, y: number, w: number, h: number, r: number, asHole = false): THREE.Path {
  const p = asHole ? new THREE.Path() : new THREE.Shape()
  const rr = Math.min(r, w / 2, h / 2)
  p.moveTo(x + rr, y)
  p.lineTo(x + w - rr, y)
  p.quadraticCurveTo(x + w, y, x + w, y + rr)
  p.lineTo(x + w, y + h - rr)
  p.quadraticCurveTo(x + w, y + h, x + w - rr, y + h)
  p.lineTo(x + rr, y + h)
  p.quadraticCurveTo(x, y + h, x, y + h - rr)
  p.lineTo(x, y + rr)
  p.quadraticCurveTo(x, y, x + rr, y)
  return p
}

/** Helix around the X axis (thread of the worm screw). */
class Helix extends THREE.Curve<THREE.Vector3> {
  constructor(
    private readonly radius: number,
    private readonly length: number,
    private readonly pitch: number,
  ) {
    super()
  }
  override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const x = -this.length / 2 + t * this.length
    const a = (x / this.pitch) * Math.PI * 2
    return target.set(x, Math.cos(a) * this.radius, Math.sin(a) * this.radius)
  }
}

/** Fine streaks for the brushed-steel roughness (and a faint bump). */
function brushedTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 256
  const g = c.getContext('2d')!
  g.fillStyle = 'rgb(120,120,120)'
  g.fillRect(0, 0, 256, 256)
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  for (let i = 0; i < 1100; i++) {
    const v = Math.round(120 + (rnd() - 0.5) * 56)
    g.fillStyle = `rgba(${v},${v},${v},0.4)`
    g.fillRect(rnd() * 256, rnd() * 256, 1.5, 20 + rnd() * 160)
  }
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(1.6, 0.9)
  t.colorSpace = THREE.NoColorSpace
  return t
}

/** Radial blob for the soft contact shadow. */
function shadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  grd.addColorStop(0, 'rgba(0,0,0,0.55)')
  grd.addColorStop(0.45, 'rgba(0,0,0,0.25)')
  grd.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = grd
  g.fillRect(0, 0, 128, 128)
  return new THREE.CanvasTexture(c)
}

interface Rig {
  /** Whole character (bob, sway, spin). */
  root: THREE.Group
  /** Squash and stretch pivot at the handle end. */
  squash: THREE.Group
  jaw: THREE.Object3D
  rack: THREE.Object3D
  worm: THREE.Object3D
  eyes: THREE.Group
  eyeL: THREE.Object3D
  eyeR: THREE.Object3D
  happy: THREE.Group
  smile: THREE.Object3D
  shadow: THREE.Mesh
}

function buildRig(scene: THREE.Scene): Rig {
  const brushed = brushedTexture()
  const steel = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#cfd5de'),
    metalness: 1,
    roughness: 1,
    roughnessMap: brushed,
    bumpMap: brushed,
    bumpScale: 0.12,
    clearcoat: 0.25,
    clearcoatRoughness: 0.35,
  })
  // The roughness map values (~0.47) scale this down to a satin finish.
  steel.roughness = 0.62
  const darkSteel = new THREE.MeshStandardMaterial({ color: '#3b414b', metalness: 1, roughness: 0.42 })
  const blue = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#4f8cff'),
    metalness: 0.55,
    roughness: 0.3,
    clearcoat: 0.8,
    clearcoatRoughness: 0.18,
  })
  const recess = new THREE.MeshStandardMaterial({ color: '#141820', metalness: 0.2, roughness: 0.8 })
  const eyeMat = new THREE.MeshPhysicalMaterial({ color: '#0d1014', metalness: 0, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.05 })
  const shine = new THREE.MeshBasicMaterial({ color: '#ffffff' })

  const squash = new THREE.Group()
  const root = new THREE.Group()
  root.add(squash)
  scene.add(root)

  // Everything hangs from a pivot at the end of the handle so squash & stretch keeps the feet on the ground.
  const body = new THREE.Group()
  body.position.y = -HANDLE_END_Y
  squash.add(body)

  body.add(new THREE.Mesh(extrude(bodyShape(), BODY_DEPTH, BODY_BEVEL), steel))

  const jaw = new THREE.Mesh(extrude(jawShape(), JAW_DEPTH, JAW_BEVEL), steel)
  body.add(jaw)

  // Throat window: dark backing plate, rack (moves with the jaw) and the worm screw.
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.44), recess)
  plate.position.set(0, WORM_Y, -BODY_DEPTH * 0.22)
  body.add(plate)

  const rack = new THREE.Group()
  const toothGeo = new THREE.BoxGeometry(0.028, 0.045, BODY_DEPTH * 0.46)
  for (let i = -8; i <= 8; i++) {
    const tooth = new THREE.Mesh(toothGeo, darkSteel)
    tooth.position.set(i * WORM_PITCH, WORM_Y + 0.13, -0.02)
    rack.add(tooth)
  }
  const rackBar = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.06, BODY_DEPTH * 0.46), darkSteel)
  rackBar.position.set(0, WORM_Y + 0.18, -0.02)
  rack.add(rackBar)
  body.add(rack)

  const worm = new THREE.Group()
  worm.position.set(0, WORM_Y - 0.015, 0.02)
  const wormLen = 0.5
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, wormLen, 32, 1), blue)
  core.rotation.z = Math.PI / 2
  worm.add(core)
  const thread = new THREE.Mesh(new THREE.TubeGeometry(new Helix(0.085, wormLen - 0.08, WORM_PITCH), 180, 0.027, 10, false), blue)
  worm.add(thread)
  for (const side of [-1, 1]) {
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.035, 32), blue)
    collar.rotation.z = Math.PI / 2
    collar.position.x = side * (wormLen / 2 - 0.018)
    worm.add(collar)
  }
  body.add(worm)

  // Face.
  const eyes = new THREE.Group()
  eyes.position.set(0, EYE_Y, FRONT_Z)
  const eyeGeo = new THREE.SphereGeometry(1, 32, 20)
  const shineGeo = new THREE.SphereGeometry(1, 16, 10)
  const makeEye = (x: number) => {
    const e = new THREE.Group()
    e.position.x = x
    const ball = new THREE.Mesh(eyeGeo, eyeMat)
    ball.scale.set(0.135, 0.19, 0.05)
    e.add(ball)
    const big = new THREE.Mesh(shineGeo, shine)
    big.scale.setScalar(0.04)
    big.position.set(-0.04, 0.068, 0.042)
    e.add(big)
    const small = new THREE.Mesh(shineGeo, shine)
    small.scale.setScalar(0.018)
    small.position.set(0.048, -0.06, 0.04)
    e.add(small)
    eyes.add(e)
    return e
  }
  const eyeL = makeEye(-EYE_X)
  const eyeR = makeEye(EYE_X)
  body.add(eyes)

  const happy = new THREE.Group()
  happy.position.set(0, EYE_Y, FRONT_Z)
  const arcGeo = new THREE.TorusGeometry(0.1, 0.03, 10, 28, Math.PI)
  for (const x of [-EYE_X, EYE_X]) {
    const arc = new THREE.Mesh(arcGeo, eyeMat)
    arc.position.set(x, -0.03, 0.02)
    happy.add(arc)
  }
  happy.visible = false
  body.add(happy)

  // A small smile (the lower half of a torus), a little wider when happy.
  const smile = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.024, 10, 32, Math.PI), eyeMat)
  smile.rotation.z = Math.PI
  smile.position.set(0, SMILE_Y + 0.07, FRONT_Z)
  body.add(smile)

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false }),
  )
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = -0.34
  shadow.renderOrder = -1
  scene.add(shadow)

  return { root, squash, jaw, rack, worm, eyes, eyeL, eyeR, happy, smile, shadow }
}

// ------------------------------------------------------------------------------------------ animation

const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))
const damp = (cur: number, target: number, rate: number, dt: number) => target + (cur - target) * Math.exp(-rate * dt)
const clock = () => performance.now() / 1000

/** Base pose: a slight three-quarter view, leaning to the right. */
const BASE_YAW = -0.38
const BASE_ROLL = -0.2
/** Length of the celebration (s). */
const CHEER_S = 1.6
/** Part of the scene kept in frame (model units, includes room for the hop). */
const FRAME = { cx: 0.3, cy: 1.95, w: 3.5, h: 5.4 }

export class AjustinMascot {
  private renderer: THREE.WebGLRenderer | null = null
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(24, 1, 0.1, 100)
  private envTexture: THREE.Texture | null = null
  private rig: Rig | null = null
  private raf = 0
  private onScreen = true
  private pageVisible = document.visibilityState !== 'hidden'
  private disposed = false
  private readonly t0 = clock()
  /** rAF timestamp of the last drawn frame (fps cap) and clock of the last pose (dt). */
  private lastDraw = 0
  private lastPose = 0
  private stillTimer = 0

  private talkStart = -1e9
  private talkUntil = -1e9
  private cheerStart = -1e9
  private nextBlink = clock() + 1.2 + Math.random() * 2
  private blinkStart = -1e9
  private doubleBlink = false
  private lookX = 0
  private lookY = 0
  private lookTX = 0
  private lookTY = 0
  private jawPos = JAW_REST

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly opts: MascotOptions,
  ) {
    try {
      const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'low-power' })
      r.setClearColor(0x000000, 0)
      r.toneMapping = THREE.NeutralToneMapping
      r.toneMappingExposure = 1.05
      this.renderer = r
    } catch (e) {
      console.warn('[ajustin] WebGL no disponible:', e)
      return
    }
    canvas.addEventListener('webglcontextlost', this.onContextLost)

    const pmrem = new THREE.PMREMGenerator(this.renderer)
    const room = new RoomEnvironment()
    this.envTexture = pmrem.fromScene(room, 0.03).texture
    room.dispose()
    pmrem.dispose()
    this.scene.environment = this.envTexture
    this.scene.environmentIntensity = 0.95

    const key = new THREE.DirectionalLight('#ffffff', 2.2)
    key.position.set(-2.5, 3.5, 4)
    const rim = new THREE.DirectionalLight('#5b95ff', 3.2)
    rim.position.set(3.5, 1.5, -3)
    this.scene.add(key, rim, new THREE.HemisphereLight('#dfe8ff', '#1a1d24', 0.5))

    this.rig = buildRig(this.scene)
    document.addEventListener('visibilitychange', this.onPageVisibility)
  }

  /** False when WebGL is not available (show a static fallback instead). */
  get ok(): boolean {
    return !!this.renderer && !this.disposed
  }

  /** Canvas size in CSS pixels. */
  resize(w: number, h: number): void {
    const r = this.renderer
    if (!r || this.disposed) return
    const W = Math.max(1, Math.round(w))
    const H = Math.max(1, Math.round(h))
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    r.setSize(W, H, false)
    const cam = this.camera
    cam.aspect = W / H
    const tan = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)
    const d = Math.max(FRAME.h / 2 / tan, FRAME.w / 2 / (tan * cam.aspect))
    cam.position.set(FRAME.cx, FRAME.cy + 0.25, d)
    cam.lookAt(FRAME.cx, FRAME.cy, 0)
    cam.updateProjectionMatrix()
    this.updateLoop()
    if (!this.raf) this.drawFrame()
  }

  /** On-screen state of the canvas (IntersectionObserver). */
  setOnScreen(v: boolean): void {
    this.onScreen = v
    this.updateLoop()
  }

  /** Short "talking" burst: the movable jaw opens and closes and the worm screw turns. */
  talk(ms = 1150): void {
    const now = clock()
    this.talkStart = now
    this.talkUntil = now + ms / 1000
    this.kick(ms)
  }

  /** Happy reaction: a hop with a spin and "^ ^" eyes. */
  cheer(): void {
    this.cheerStart = clock()
    this.kick(CHEER_S * 1000)
  }

  /** Where to look, -1..1 in screen directions (x right, y up). */
  look(x: number, y: number): void {
    this.lookTX = THREE.MathUtils.clamp(x, -1, 1)
    this.lookTY = THREE.MathUtils.clamp(y, -1, 1)
    this.kick(0)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    cancelAnimationFrame(this.raf)
    this.raf = 0
    window.clearTimeout(this.stillTimer)
    document.removeEventListener('visibilitychange', this.onPageVisibility)
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost)
    const textures = new Set<THREE.Texture>()
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh
      m.geometry?.dispose()
      const mats = (Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) as THREE.Material[]
      for (const mat of mats) {
        for (const v of Object.values(mat)) if (v instanceof THREE.Texture) textures.add(v)
        mat.dispose()
      }
    })
    textures.forEach((t) => t.dispose())
    this.envTexture?.dispose()
    this.scene.clear()
    const r = this.renderer
    this.renderer = null
    this.rig = null
    if (r) {
      r.dispose()
      r.forceContextLoss()
    }
  }

  // ---------------------------------------------------------------------------------------- loop

  private onPageVisibility = () => {
    this.pageVisible = document.visibilityState !== 'hidden'
    this.updateLoop()
  }

  private onContextLost = (e: Event) => {
    e.preventDefault()
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.opts.onLost?.()
  }

  /** Something changed: make sure it is drawn (still frames with reduced motion). */
  private kick(ms: number): void {
    if (!this.ok) return
    if (this.opts.reducedMotion) {
      this.drawFrame()
      window.clearTimeout(this.stillTimer)
      if (ms > 0) this.stillTimer = window.setTimeout(() => this.drawFrame(), ms + 40)
      return
    }
    this.updateLoop()
  }

  private updateLoop(): void {
    const run = this.ok && this.onScreen && this.pageVisible && !this.opts.reducedMotion
    if (run && !this.raf) {
      this.lastPose = 0
      this.raf = requestAnimationFrame(this.tick)
    } else if (!run && this.raf) {
      cancelAnimationFrame(this.raf)
      this.raf = 0
    }
  }

  private tick = (ms: number) => {
    this.raf = requestAnimationFrame(this.tick)
    const now = clock()
    const busy = now < this.talkUntil + 0.3 || now - this.cheerStart < CHEER_S + 0.2
    // 30 fps at rest, 60 fps while talking or celebrating.
    if (!busy && ms - this.lastDraw < 1000 / 31) return
    this.lastDraw = ms
    this.drawFrame()
  }

  private drawFrame(): void {
    if (!this.renderer || !this.rig) return
    const now = clock()
    const dt = this.lastPose ? Math.min(0.1, now - this.lastPose) : 0
    this.lastPose = now
    this.pose(now, dt)
    this.renderer.render(this.scene, this.camera)
  }

  private pose(now: number, dt: number): void {
    const rig = this.rig
    if (!rig) return
    const motion = !this.opts.reducedMotion
    const t = now - this.t0

    this.lookX = motion && dt > 0 ? damp(this.lookX, this.lookTX, 6, dt) : this.lookTX
    this.lookY = motion && dt > 0 ? damp(this.lookY, this.lookTY, 6, dt) : this.lookTY

    // Idle: gentle float and sway.
    const m = motion ? 1 : 0
    let bob = Math.sin(t * 1.7) * 0.06 * m
    let roll = BASE_ROLL + (Math.sin(t * 1.05) * 0.05 - this.lookX * 0.06) * m
    let yaw = BASE_YAW + Math.sin(t * 0.62) * 0.16 * m + this.lookX * 0.3
    let pitch = -this.lookY * 0.12
    let sx = 1
    let sy = 1
    let grin = 1

    // Talking: the jaw opens and closes, with a little nod on each syllable.
    let jaw = JAW_REST
    if (now < this.talkUntil) {
      if (motion) {
        const k = now - this.talkStart
        const total = this.talkUntil - this.talkStart
        const env = smooth(k / 0.12) * smooth((total - k) / 0.2)
        const syll = Math.abs(Math.sin(k * Math.PI * 4.6))
        jaw = JAW_REST + (JAW_OPEN - JAW_REST) * syll * env
        bob += syll * env * 0.035
        pitch += syll * env * 0.05
        grin = 1 + syll * env * 0.18
      } else {
        jaw = JAW_REST + (JAW_OPEN - JAW_REST) * 0.5
      }
    }

    // Celebration: anticipation, hop with a full spin, landing squash, "^ ^" eyes.
    const c = now - this.cheerStart
    const cheering = c >= 0 && c < CHEER_S
    if (cheering) {
      if (motion) {
        if (c < 0.18) {
          const a = smooth(c / 0.18)
          sy = 1 - 0.12 * a
          sx = 1 + 0.08 * a
        } else if (c < 0.98) {
          const u = (c - 0.18) / 0.8
          const air = Math.sin(u * Math.PI)
          bob += 4 * u * (1 - u) * 0.34
          // Straightens up while spinning so the head stays in frame.
          roll *= 1 - air
          yaw += smooth(u) * Math.PI * 2
          sy = 1 + 0.04 * air
          sx = 1 - 0.03 * air
        } else if (c < 1.25) {
          const s = Math.sin(((c - 0.98) / 0.27) * Math.PI)
          sy = 1 - 0.1 * s
          sx = 1 + 0.07 * s
        }
      }
      const open = motion ? smooth(c / 0.3) * smooth((CHEER_S - c) / 0.3) : 1
      jaw = Math.max(jaw, JAW_REST + (JAW_OPEN - JAW_REST) * open)
      grin = Math.max(grin, 1 + 0.3 * open)
    }
    rig.smile.scale.set(1 + (grin - 1) * 0.6, grin, 1)

    rig.root.position.set(0, bob, 0)
    rig.root.rotation.set(pitch, yaw, roll)
    rig.squash.scale.set(sx, sy, sx)
    this.setJaw(motion && dt > 0 ? damp(this.jawPos, jaw, 28, dt) : jaw)

    // Blinking (sometimes twice).
    let open = 1
    if (motion && !cheering) {
      if (now >= this.nextBlink) {
        this.blinkStart = now
        this.doubleBlink = Math.random() < 0.22
        this.nextBlink = now + 2.4 + Math.random() * 3.6
      }
      const b = now - this.blinkStart
      const dur = 0.16
      if (b < dur) open = 1 - Math.sin((b / dur) * Math.PI) * 0.92
      else if (this.doubleBlink && b > dur + 0.09 && b < 2 * dur + 0.09) open = 1 - Math.sin(((b - dur - 0.09) / dur) * Math.PI) * 0.92
    }
    const happy = cheering && c < CHEER_S - 0.1
    rig.eyes.visible = !happy
    rig.happy.visible = happy
    rig.eyes.position.set(this.lookX * 0.05, EYE_Y + this.lookY * 0.035, FRONT_Z)
    rig.eyeL.scale.y = open
    rig.eyeR.scale.y = open

    // Contact shadow: smaller and lighter while in the air.
    const k = 1 / (1 + Math.max(0, bob) * 1.6)
    rig.shadow.scale.set(1.6 * k, 0.6 * k, 1)
    ;(rig.shadow.material as THREE.MeshBasicMaterial).opacity = 0.45 + 0.55 * k
  }

  private setJaw(x: number): void {
    const rig = this.rig
    if (!rig) return
    this.jawPos = x
    rig.jaw.position.x = x
    rig.rack.position.x = x
    // The worm drives the rack: one turn per pitch of travel.
    rig.worm.rotation.x = -(x / WORM_PITCH) * Math.PI * 2
  }
}

