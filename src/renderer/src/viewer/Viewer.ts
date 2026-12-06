/**
 * Plain three.js CAD viewer (Z-up world, render on demand).
 *
 * - One THREE.Mesh per placement; geometry is shared between the placements of the same part.
 * - Orthographic (default) or perspective camera, OrbitControls, RoomEnvironment reflections.
 * - Fading shader grid on the XY plane, axis triad (bottom-left) and a clickable ViewCube (bottom-right).
 * - The background is transparent: the CSS gradient of the container shows through.
 * - Clipping view (setClip): left of a vertical screen line the model is drawn as wireframe (B-rep edges
 *   and their vertices), right of it solid. Local clipping planes recomputed from the camera every frame.
 * - FEM layer (setFemPart...): one part alone in its own coordinates, with B-rep face picking (hover
 *   highlight), coloured boundary-condition faces, load arrows, result colour maps (value → 1D colour
 *   texture, so colours interpolate as values) and the deformed shape. The normal model is hidden meanwhile.
 */
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { BuildResponse, PartMesh } from '../kernel/protocol'
import type { RigidTransform } from '@shared/model/geometry'
import { niceStep } from '../lib/params'
import { edgePoints, screenClipPlane } from './clip'
import { scaleTexels, type ColorScale } from '../fem/colormap'

export type ViewName = 'iso' | 'front' | 'top' | 'right' | 'back' | 'left' | 'bottom'
export type Projection = 'ortho' | 'persp'

const EDGE_COLOR = new THREE.Color('#0a0c0f')
const SELECT_COLOR = new THREE.Color('#4c8dff')
const CUBE_SIZE = 108
const CUBE_MARGIN = 14
const TRIAD_SIZE = 96

/** Eye directions (model centre → camera). Front looks from -Y, right from +X, top from +Z. */
export const VIEW_DIRS: Record<ViewName, THREE.Vector3> = {
  iso: new THREE.Vector3(1, -1, 0.82).normalize(),
  front: new THREE.Vector3(0, -1, 0),
  back: new THREE.Vector3(0, 1, 0),
  right: new THREE.Vector3(1, 0, 0),
  left: new THREE.Vector3(-1, 0, 0),
  top: new THREE.Vector3(0, 0, 1),
  bottom: new THREE.Vector3(0, 0, -1),
}

interface InstanceView {
  instanceId: string
  partId: string
  mesh: THREE.Mesh
  edges: THREE.LineSegments | null
  material: THREE.MeshStandardMaterial
  edgeMaterial: THREE.LineBasicMaterial
  /** Wireframe side of the clipping view (created the first time the view is used). */
  wire: WireLayer | null
}

/** Wireframe of one object for the clipping view: edge lines, polyline vertices and corners. */
interface WireLayer {
  group: THREE.Group
  lineMaterial: THREE.LineBasicMaterial
  pointMaterial: THREE.PointsMaterial
  cornerMaterial: THREE.PointsMaterial
}

/** Wire colours derived from the part colour: lighter on the dark background, darker on the light one. */
function wireColors(base: THREE.Color, light: boolean, selected: boolean): { line: THREE.Color; point: THREE.Color; corner: THREE.Color } {
  if (selected) {
    return light
      ? { line: new THREE.Color('#2f6fe0'), point: new THREE.Color('#2f6fe0'), corner: new THREE.Color('#123f9c') }
      : { line: new THREE.Color('#9cc0ff'), point: new THREE.Color('#c9dcff'), corner: new THREE.Color('#ffffff') }
  }
  const towards = light ? new THREE.Color('#0d1118') : new THREE.Color('#ffffff')
  return {
    line: base.clone().lerp(towards, light ? 0.55 : 0.3),
    point: base.clone().lerp(towards, light ? 0.65 : 0.55),
    corner: base.clone().lerp(towards, light ? 0.85 : 0.85),
  }
}

/** Builds a Matrix4 from a row-major 3x3 rotation + translation (world = R * local + t). */
/** 3D annotation shown over the model: a callout (leader + text) or a dimension between two points. */
export type ViewerAnnotation =
  | { kind: 'label'; anchor: [number, number, number]; lines: string[] }
  | { kind: 'dim'; a: [number, number, number]; b: [number, number, number]; text: string }

/** FEM display of one part (see setFemPart). */
interface FemLayer {
  mesh: PartMesh
  group: THREE.Group
  geo: THREE.BufferGeometry
  /** Undeformed positions and normals. */
  base: Float32Array
  baseNormals: Float32Array
  surface: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  edges: THREE.LineSegments | null
  edgeBase: Float32Array | null
  /** Undeformed edges, faint, while the deformed shape is shown. */
  ghost: THREE.LineSegments | null
  /** Face id of every triangle and the triangles of every face. */
  triFace: Int32Array
  faceTris: Map<number, number[]>
  overlays: THREE.Group
  hover: THREE.Mesh | null
  hoverFace: number
  arrows: THREE.Group
  texture: THREE.DataTexture | null
  color: THREE.Color
}

/** Load arrow of the FEM set-up. */
export interface FemArrow {
  at: [number, number, number]
  dir: [number, number, number]
  /** The arrow ends at `at` (pushes) instead of starting there (pulls). */
  tipAtPoint: boolean
  color: string
}

/** Result map: normalised value per surface vertex, displacements and the deformation scale. */
export interface FemResultDisplay {
  values: Float32Array
  scale: ColorScale
  /** Displacement per surface vertex and per edge point (xyz), or null. */
  disp: Float32Array | null
  edgeDisp: Float32Array | null
  /** Exaggeration of the displacements (0 = undeformed). */
  factor: number
}

export interface FemMarker {
  at: [number, number, number]
  text: string
  tone: 'max' | 'info'
}

function disposeWire(w: WireLayer): void {
  w.lineMaterial.dispose()
  w.pointMaterial.dispose()
  w.cornerMaterial.dispose()
}

export function matrixFromRigid(T: RigidTransform, out = new THREE.Matrix4()): THREE.Matrix4 {
  const R = T.R
  // Matrix4.set takes its arguments in row-major order.
  return out.set(R[0], R[1], R[2], T.t[0], R[3], R[4], R[5], T.t[1], R[6], R[7], R[8], T.t[2], 0, 0, 0, 1)
}

function labelTexture(text: string, opts: { color: string; bg?: string; size?: number; font?: string }): THREE.CanvasTexture {
  const size = opts.size ?? 128
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')!
  if (opts.bg) {
    g.fillStyle = opts.bg
    g.fillRect(0, 0, size, size)
  }
  g.font = opts.font ?? `600 ${Math.round(size * 0.2)}px "Segoe UI Variable", "Segoe UI", sans-serif`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = opts.color
  g.fillText(text, size / 2, size / 2 + 2)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

const GRID_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`

const GRID_FRAG = /* glsl */ `
uniform float uCell;
uniform float uMajor;
uniform vec2 uCenter;
uniform float uFade;
uniform vec3 uMinorColor;
uniform vec3 uMajorColor;
uniform vec3 uAxisX;
uniform vec3 uAxisY;
varying vec3 vWorld;
float line(vec2 p, float size) {
  vec2 q = p / size;
  vec2 g = abs(fract(q - 0.5) - 0.5) / max(fwidth(q), vec2(1e-6));
  return 1.0 - min(min(g.x, g.y), 1.0);
}
void main() {
  vec2 p = vWorld.xy;
  float density = max(fwidth(p.x), fwidth(p.y)) / uCell;
  float minor = line(p, uCell) * (1.0 - smoothstep(0.18, 0.45, density));
  float major = line(p, uCell * uMajor);
  float d = length(p - uCenter);
  float fade = 1.0 - smoothstep(uFade * 0.25, uFade, d);
  vec3 col = mix(uMinorColor, uMajorColor, major);
  float a = max(minor * 0.55, major * 0.85);
  vec2 fw = max(fwidth(p), vec2(1e-6));
  float ax = 1.0 - min(abs(p.y) / (fw.y * 1.4), 1.0);
  float ay = 1.0 - min(abs(p.x) / (fw.x * 1.4), 1.0);
  col = mix(col, uAxisX, ax);
  col = mix(col, uAxisY, ay);
  a = max(a, max(ax, ay) * 0.6);
  a *= fade;
  if (a < 0.004) discard;
  gl_FragColor = vec4(col, a);
}`

export class Viewer {
  readonly renderer: THREE.WebGLRenderer
  readonly scene = new THREE.Scene()
  private readonly persp = new THREE.PerspectiveCamera(32, 1, 0.1, 100000)
  private readonly ortho = new THREE.OrthographicCamera(-100, 100, 100, -100, -100000, 100000)
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera = this.ortho
  private projection: Projection = 'ortho'
  /** Half height of the orthographic frustum at zoom 1. */
  private orthoHalf = 100
  readonly controls: OrbitControls
  onSelect: ((instanceId: string | null) => void) | null = null

  private readonly root = new THREE.Group()
  /** Reference geometry (existing part from CATIA): translucent, not selectable, not part of the model. */
  private readonly refGroup = new THREE.Group()
  private refGeometries: THREE.BufferGeometry[] = []
  private refMaterials: THREE.Material[] = []
  private refEdges: THREE.LineSegments | null = null
  private readonly grid: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private readonly keyLight = new THREE.DirectionalLight(0xffffff, 0.75)
  private readonly envTexture: THREE.Texture
  private readonly triadScene = new THREE.Scene()
  private readonly cubeScene = new THREE.Scene()
  private readonly hudCamera = new THREE.OrthographicCamera(-1.55, 1.55, 1.55, -1.55, 0.1, 10)
  private readonly cubeFaces: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = []
  private hoveredFace: THREE.Mesh | null = null
  private readonly raycaster = new THREE.Raycaster()
  private geometries: THREE.BufferGeometry[] = []
  private instances: InstanceView[] = []
  private selected: string | null = null
  private frame = 0
  private showEdges = true
  private showGrid = true
  private showAxes = true
  private down: { x: number; y: number } | null = null
  private readonly resizeObserver: ResizeObserver
  private disposed = false
  private lastRadius = 100
  private background: 'dark' | 'light' = 'dark'
  /** HTML/SVG overlay with the 3D annotations (positions updated on every render). */
  private annoLayer: HTMLDivElement | null = null
  private annoSvg: SVGSVGElement | null = null
  private annoItems: Array<{ item: ViewerAnnotation; el: HTMLDivElement; lines: SVGElement[] }> = []
  private lightBg: THREE.CanvasTexture | null = null
  /** Clipping view: wireframe left of a vertical screen line, solid right of it. */
  private clipOn = false
  /** Screen position of the cut line: 0 = left edge … 1 = right edge of the canvas. */
  private clipX = 0.5
  /** Keeps what is drawn right of the line (solid side). */
  private readonly solidPlane = new THREE.Plane()
  /** Keeps what is drawn left of the line (wireframe side). */
  private readonly wirePlane = new THREE.Plane()
  /** Shared by every material: the planes are updated in place before each render. */
  private readonly solidClip = [this.solidPlane]
  private readonly wireClip = [this.wirePlane]
  /** Edge geometry → its point geometries (shared by the instances of the same part). */
  private wirePoints = new Map<THREE.BufferGeometry, { points: THREE.BufferGeometry; corners: THREE.BufferGeometry }>()
  private refWire: WireLayer | null = null
  private dotTexture: THREE.CanvasTexture | null = null
  /** Visibility asked for the reference (it is hidden while the FEM layer is shown). */
  private refVisible = true
  /** FEM layer (null = normal display). */
  private fem: FemLayer | null = null
  private femPicking = false
  /** Called with the B-rep face id clicked while picking. */
  onFemPick: ((faceId: number) => void) | null = null
  private femArrowGeo: { shaft: THREE.CylinderGeometry; head: THREE.ConeGeometry } | null = null
  private femMarkerLayer: HTMLDivElement | null = null
  private femMarkers: Array<{ item: FemMarker; el: HTMLDivElement }> = []

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.autoClear = false
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.toneMapping = THREE.NeutralToneMapping
    this.renderer.toneMappingExposure = 0.95
    const canvas = this.renderer.domElement
    canvas.className = 'viewport-canvas'
    container.appendChild(canvas)

    // Soft studio reflections.
    const pmrem = new THREE.PMREMGenerator(this.renderer)
    const room = new RoomEnvironment()
    this.envTexture = pmrem.fromScene(room, 0.04).texture
    room.dispose()
    pmrem.dispose()
    this.scene.environment = this.envTexture
    this.scene.environmentIntensity = 0.55

    for (const cam of [this.persp, this.ortho]) {
      cam.up.set(0, 0, 1)
      cam.position.set(200, -200, 170)
      this.scene.add(cam)
    }
    // Head light that follows the active camera + a faint sky fill.
    this.keyLight.position.set(0.5, 0.8, 1)
    this.camera.add(this.keyLight)
    this.scene.add(new THREE.HemisphereLight(0xe8eeff, 0x202328, 0.4))

    this.grid = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({
        vertexShader: GRID_VERT,
        fragmentShader: GRID_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uCell: { value: 10 },
          uMajor: { value: 5 },
          uCenter: { value: new THREE.Vector2() },
          uFade: { value: 500 },
          uMinorColor: { value: new THREE.Color('#465063') },
          uMajorColor: { value: new THREE.Color('#65728a') },
          uAxisX: { value: new THREE.Color(0.86, 0.36, 0.36) },
          uAxisY: { value: new THREE.Color(0.36, 0.78, 0.48) },
        },
      }),
    )
    this.grid.renderOrder = -1
    this.grid.raycast = () => {}
    this.scene.add(this.grid)
    this.scene.add(this.root)
    this.scene.add(this.refGroup)

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = false
    this.controls.zoomToCursor = true
    this.controls.screenSpacePanning = true
    this.controls.addEventListener('change', () => this.requestRender())

    this.buildTriad()
    this.buildViewCube()
    this.layoutGrid(new THREE.Box3(new THREE.Vector3(-50, -50, 0), new THREE.Vector3(50, 50, 20)))

    canvas.addEventListener('pointerdown', this.onPointerDown, true)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerleave', this.onPointerLeave)

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(container)
    this.resize()
    this.view('iso')
  }

  // ---------------------------------------------------------------- rendering

  requestRender(): void {
    if (this.frame || this.disposed) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.render()
    })
  }

  private size(): THREE.Vector2 {
    return this.renderer.getSize(new THREE.Vector2())
  }

  private cubeRect(): { x: number; y: number; s: number } {
    const size = this.size()
    // In CSS pixels, origin bottom-left (WebGL convention).
    return { x: size.x - CUBE_SIZE - CUBE_MARGIN, y: CUBE_MARGIN + 30, s: CUBE_SIZE }
  }

  private render(withHud = true): void {
    const r = this.renderer
    const size = this.size()
    r.setScissorTest(false)
    r.setViewport(0, 0, size.x, size.y)
    r.clear()
    this.grid.visible = this.showGrid
    if (this.clipOn) {
      screenClipPlane(this.camera, this.clipX * 2 - 1, this.solidPlane)
      this.wirePlane.copy(this.solidPlane).negate()
    }
    r.render(this.scene, this.camera)
    this.updateAnnotations()
    this.updateFemMarkers()
    if (!withHud) return
    const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target).normalize()
    this.hudCamera.position.copy(dir).multiplyScalar(4)
    this.hudCamera.up.copy(this.camera.up)
    this.hudCamera.lookAt(0, 0, 0)
    r.setScissorTest(true)
    const c = this.cubeRect()
    r.setScissor(c.x, c.y, c.s, c.s)
    r.setViewport(c.x, c.y, c.s, c.s)
    r.clearDepth()
    r.render(this.cubeScene, this.hudCamera)
    if (this.showAxes) {
      r.setScissor(6, 6, TRIAD_SIZE, TRIAD_SIZE)
      r.setViewport(6, 6, TRIAD_SIZE, TRIAD_SIZE)
      r.clearDepth()
      r.render(this.triadScene, this.hudCamera)
    }
    r.setScissorTest(false)
  }

  private resize(): void {
    const w = Math.max(1, this.container.clientWidth)
    const h = Math.max(1, this.container.clientHeight)
    this.renderer.setSize(w, h)
    const aspect = w / h
    this.persp.aspect = aspect
    this.persp.updateProjectionMatrix()
    this.updateOrthoFrustum()
    this.render()
  }

  private updateOrthoFrustum(): void {
    const s = this.size()
    const aspect = s.x / Math.max(1, s.y)
    this.ortho.left = -this.orthoHalf * aspect
    this.ortho.right = this.orthoHalf * aspect
    this.ortho.top = this.orthoHalf
    this.ortho.bottom = -this.orthoHalf
    this.ortho.updateProjectionMatrix()
  }

  // ---------------------------------------------------------------- HUD widgets

  private buildTriad(): void {
    const axes: Array<[THREE.Vector3, string, string]> = [
      [new THREE.Vector3(1, 0, 0), '#ff6b6b', 'X'],
      [new THREE.Vector3(0, 1, 0), '#5fd98a', 'Y'],
      [new THREE.Vector3(0, 0, 1), '#6aa2ff', 'Z'],
    ]
    for (const [dir, color, label] of axes) {
      this.triadScene.add(new THREE.ArrowHelper(dir, new THREE.Vector3(), 1, new THREE.Color(color).getHex(), 0.26, 0.13))
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: labelTexture(label, { color, size: 64, font: '700 44px "Segoe UI", sans-serif' }), depthTest: false }),
      )
      s.scale.setScalar(0.62)
      s.position.copy(dir).multiplyScalar(1.28)
      this.triadScene.add(s)
    }
  }

  private buildViewCube(): void {
    const faces: Array<{ view: ViewName; n: THREE.Vector3; up: THREE.Vector3; label: string }> = [
      { view: 'top', n: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0), label: 'SUPERIOR' },
      { view: 'bottom', n: new THREE.Vector3(0, 0, -1), up: new THREE.Vector3(0, -1, 0), label: 'INFERIOR' },
      { view: 'front', n: new THREE.Vector3(0, -1, 0), up: new THREE.Vector3(0, 0, 1), label: 'FRENTE' },
      { view: 'back', n: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, 1), label: 'ATRÁS' },
      { view: 'right', n: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 0, 1), label: 'DERECHA' },
      { view: 'left', n: new THREE.Vector3(-1, 0, 0), up: new THREE.Vector3(0, 0, 1), label: 'IZQUIERDA' },
    ]
    const size = 1.5
    for (const f of faces) {
      const tex = labelTexture(f.label, {
        color: '#c9d2df',
        bg: '#262b33',
        size: 128,
        font: `700 ${f.label.length > 7 ? 21 : 25}px "Segoe UI Variable", "Segoe UI", sans-serif`,
      })
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.94 })
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat)
      const x = new THREE.Vector3().crossVectors(f.up, f.n)
      mesh.matrix.makeBasis(x, f.up, f.n).setPosition(f.n.clone().multiplyScalar(size / 2))
      mesh.matrixAutoUpdate = false
      mesh.userData.view = f.view
      this.cubeScene.add(mesh)
      this.cubeFaces.push(mesh)
    }
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(size * 1.002, size * 1.002, size * 1.002)),
      new THREE.LineBasicMaterial({ color: 0x5a6578 }),
    )
    this.cubeScene.add(edges)
  }

  /** Returns the view direction for a hit on the cube (faces, edges and corners). */
  private cubeHit(clientX: number, clientY: number): { dir: THREE.Vector3; face: THREE.Mesh } | null {
    const rect = this.renderer.domElement.getBoundingClientRect()
    const c = this.cubeRect()
    const px = clientX - rect.left
    const py = rect.height - (clientY - rect.top)
    if (px < c.x || px > c.x + c.s || py < c.y || py > c.y + c.s) return null
    const ndc = new THREE.Vector2(((px - c.x) / c.s) * 2 - 1, ((py - c.y) / c.s) * 2 - 1)
    this.raycaster.setFromCamera(ndc, this.hudCamera)
    const hit = this.raycaster.intersectObjects(this.cubeFaces, false)[0]
    if (!hit) return null
    const p = hit.point.clone().divideScalar(0.75) // cube half size → [-1, 1]
    const dir = new THREE.Vector3(...p.toArray().map((v) => (Math.abs(v) > 0.55 ? Math.sign(v) : 0)))
    if (dir.lengthSq() === 0) return null
    return { dir: dir.normalize(), face: hit.object as THREE.Mesh }
  }

  // ---------------------------------------------------------------- content

  /** Replaces the displayed model. `colors` maps partId → hex color (fallbacks resolved by the caller). */
  setBuild(build: BuildResponse | null, colors: Map<string, string>, fit: boolean): void {
    this.clearModel()
    if (build) {
      const geoByPart = new Map<string, { geo: THREE.BufferGeometry; edges: THREE.BufferGeometry | null }>()
      for (const part of build.parts) {
        if (!part.mesh || part.mesh.triangles.length === 0) continue
        const geo = new THREE.BufferGeometry()
        geo.setAttribute('position', new THREE.BufferAttribute(part.mesh.vertices, 3))
        geo.setAttribute('normal', new THREE.BufferAttribute(part.mesh.normals, 3))
        geo.setIndex(new THREE.BufferAttribute(part.mesh.triangles, 1))
        geo.computeBoundingBox()
        geo.computeBoundingSphere()
        let edges: THREE.BufferGeometry | null = null
        if (part.mesh.edges.length >= 6) {
          edges = new THREE.BufferGeometry()
          edges.setAttribute('position', new THREE.BufferAttribute(part.mesh.edges, 3))
          this.geometries.push(edges)
        }
        this.geometries.push(geo)
        geoByPart.set(part.partId, { geo, edges })
      }
      const m = new THREE.Matrix4()
      for (const pl of build.placements) {
        const g = geoByPart.get(pl.partId)
        if (!g) continue
        const color = pl.color ?? colors.get(pl.partId) ?? '#9aa7b8'
        const material = new THREE.MeshStandardMaterial({
          color,
          metalness: 0.3,
          roughness: 0.45,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
          // Only active while the clipping view is on (renderer.localClippingEnabled).
          clippingPlanes: this.solidClip,
        })
        const mesh = new THREE.Mesh(g.geo, material)
        mesh.matrixAutoUpdate = false
        matrixFromRigid(pl.transform, m)
        mesh.matrix.copy(m)
        mesh.userData.instanceId = pl.instanceId
        this.root.add(mesh)
        const edgeMaterial = new THREE.LineBasicMaterial({ color: EDGE_COLOR, clippingPlanes: this.solidClip })
        let edges: THREE.LineSegments | null = null
        if (g.edges) {
          edges = new THREE.LineSegments(g.edges, edgeMaterial)
          edges.matrixAutoUpdate = false
          edges.matrix.copy(m)
          edges.visible = this.showEdges
          edges.raycast = () => {}
          this.root.add(edges)
        }
        this.instances.push({ instanceId: pl.instanceId, partId: pl.partId, mesh, edges, material, edgeMaterial, wire: null })
      }
    }
    if (this.clipOn) this.ensureWire()
    this.root.updateMatrixWorld(true)
    const box = this.modelBox()
    this.layoutGrid(box ?? new THREE.Box3(new THREE.Vector3(-50, -50, 0), new THREE.Vector3(50, 50, 20)))
    this.applySelection()
    if (fit && box) this.fit()
    this.requestRender()
  }

  private clearModel(): void {
    for (const iv of this.instances) {
      iv.material.dispose()
      iv.edgeMaterial.dispose()
      if (iv.wire) disposeWire(iv.wire)
    }
    for (const g of this.geometries) g.dispose()
    for (const p of this.wirePoints.values()) {
      p.points.dispose()
      p.corners.dispose()
    }
    this.wirePoints.clear()
    this.root.clear()
    this.instances = []
    this.geometries = []
  }

  private modelBox(): THREE.Box3 | null {
    const box = new THREE.Box3()
    if (this.fem) {
      this.fem.geo.computeBoundingBox()
      return this.fem.geo.boundingBox ? box.copy(this.fem.geo.boundingBox) : null
    }
    for (const iv of this.instances) {
      const b = iv.mesh.geometry.boundingBox
      if (b) box.union(b.clone().applyMatrix4(iv.mesh.matrixWorld))
    }
    if (this.refGroup.visible) {
      for (const g of this.refGeometries) if (g.boundingBox) box.union(g.boundingBox)
    }
    return box.isEmpty() ? null : box
  }

  /** Shows (or removes, with null) the reference geometry. */
  setReference(mesh: PartMesh | null, fit = false): void {
    for (const g of this.refGeometries) g.dispose()
    for (const m of this.refMaterials) m.dispose()
    if (this.refWire) disposeWire(this.refWire)
    this.refGroup.clear()
    this.refGeometries = []
    this.refMaterials = []
    this.refEdges = null
    this.refWire = null
    if (mesh && mesh.triangles.length > 0) {
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(mesh.vertices, 3))
      geo.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3))
      geo.setIndex(new THREE.BufferAttribute(mesh.triangles, 1))
      geo.computeBoundingBox()
      geo.computeBoundingSphere()
      const material = new THREE.MeshStandardMaterial({
        color: '#8f9bb0',
        metalness: 0.1,
        roughness: 0.7,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 2,
        polygonOffsetUnits: 2,
        clippingPlanes: this.solidClip,
      })
      const m = new THREE.Mesh(geo, material)
      m.raycast = () => {}
      m.renderOrder = 2
      this.refGroup.add(m)
      this.refGeometries.push(geo)
      this.refMaterials.push(material)
      if (mesh.edges.length >= 6) {
        const eg = new THREE.BufferGeometry()
        eg.setAttribute('position', new THREE.BufferAttribute(mesh.edges, 3))
        const em = new THREE.LineBasicMaterial({ color: '#56627a', transparent: true, opacity: 0.75, clippingPlanes: this.solidClip })
        const edges = new THREE.LineSegments(eg, em)
        edges.raycast = () => {}
        edges.visible = this.showEdges
        edges.renderOrder = 3
        this.refGroup.add(edges)
        this.refGeometries.push(eg)
        this.refMaterials.push(em)
        this.refEdges = edges
      }
    }
    if (this.clipOn) this.ensureWire()
    const box = this.modelBox()
    this.layoutGrid(box ?? new THREE.Box3(new THREE.Vector3(-50, -50, 0), new THREE.Vector3(50, 50, 20)))
    if (fit && box) this.fit()
    this.requestRender()
  }

  setReferenceVisible(visible: boolean): void {
    this.refVisible = visible
    this.refGroup.visible = visible && !this.fem
    this.requestRender()
  }

  private layoutGrid(box: THREE.Box3): void {
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    const extent = Math.max(size.x, size.y, size.z, 10)
    const cell = niceStep(extent / 10)
    const u = this.grid.material.uniforms
    u.uCell!.value = cell
    u.uFade!.value = extent * 3
    ;(u.uCenter!.value as THREE.Vector2).set(center.x, center.y)
    const span = extent * 8
    this.grid.scale.set(span, span, 1)
    this.grid.position.set(Math.round(center.x / cell) * cell, Math.round(center.y / cell) * cell, Math.min(0, box.min.z) - extent * 1e-4)
  }

  // ---------------------------------------------------------------- camera

  getProjection(): Projection {
    return this.projection
  }

  setProjection(p: Projection): void {
    if (p === this.projection) return
    const from = this.camera
    const target = this.controls.target
    const dist = from.position.distanceTo(target)
    const to = p === 'ortho' ? this.ortho : this.persp
    to.position.copy(from.position)
    to.quaternion.copy(from.quaternion)
    if (p === 'ortho') {
      // Match the visible height at the target distance.
      this.orthoHalf = dist * Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2))
      this.ortho.zoom = 1
      this.updateOrthoFrustum()
    } else {
      const visibleHalf = this.orthoHalf / this.ortho.zoom
      const d = visibleHalf / Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2))
      const dir = new THREE.Vector3().subVectors(from.position, target).normalize()
      to.position.copy(target).addScaledVector(dir, d)
      this.persp.near = Math.max(0.01, this.lastRadius / 200)
      this.persp.far = this.lastRadius * 400 + d
      this.persp.updateProjectionMatrix()
    }
    from.remove(this.keyLight)
    to.add(this.keyLight)
    this.camera = to
    this.projection = p
    this.controls.object = to
    this.controls.update()
    this.requestRender()
  }

  fit(): void {
    const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target)
    if (dir.lengthSq() < 1e-12) dir.copy(VIEW_DIRS.iso)
    this.frame3(dir.normalize())
  }

  view(name: ViewName): void {
    this.frame3(VIEW_DIRS[name].clone())
  }

  private frame3(dir: THREE.Vector3): void {
    const box = this.modelBox() ?? new THREE.Box3(new THREE.Vector3(-50, -50, 0), new THREE.Vector3(50, 50, 20))
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    const r = Math.max(sphere.radius, 1)
    this.lastRadius = r
    const center = sphere.center
    // Camera up stays +Z (OrbitControls caches it); straight top/bottom views get a tiny tilt so that
    // screen-up is +Y.
    if (Math.abs(dir.z) > 0.9999) dir.set(0, -1e-3, Math.sign(dir.z)).normalize()
    const vfov = THREE.MathUtils.degToRad(this.persp.fov)
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.persp.aspect)
    const dist = (r / Math.sin(Math.min(vfov, hfov) / 2)) * 1.05
    this.controls.target.copy(center)
    for (const cam of [this.persp, this.ortho]) {
      cam.position.copy(center).addScaledVector(dir, dist)
      cam.lookAt(center)
    }
    this.persp.near = Math.max(0.01, r / 200)
    this.persp.far = r * 400 + dist
    this.persp.updateProjectionMatrix()
    const s = this.size()
    const aspect = s.x / Math.max(1, s.y)
    this.orthoHalf = r * 1.12 * Math.max(1, 1 / aspect)
    this.ortho.zoom = 1
    this.ortho.near = -r * 50
    this.ortho.far = dist + r * 50
    this.updateOrthoFrustum()
    this.controls.minDistance = r * 0.02
    this.controls.maxDistance = r * 60
    this.controls.minZoom = 0.02
    this.controls.maxZoom = 60
    this.controls.update()
    this.requestRender()
  }

  // ---------------------------------------------------------------- options

  setOptions(o: { edges: boolean; grid: boolean; axes: boolean }): void {
    this.showEdges = o.edges
    this.showGrid = o.grid
    this.showAxes = o.axes
    for (const iv of this.instances) if (iv.edges) iv.edges.visible = o.edges
    if (this.refEdges) this.refEdges.visible = o.edges
    if (this.fem?.edges) this.fem.edges.visible = o.edges
    this.requestRender()
  }

  // ---------------------------------------------------------------- clipping view

  /**
   * Clipping view on/off and the screen position of the cut line (0 = left edge … 1 = right edge of the
   * view). Left of the line the parts and the reference are drawn as wireframe (edges and vertices), right
   * of it solid. Works with any camera: the plane is recomputed from the camera on every render.
   */
  setClip(enabled: boolean, x = this.clipX): void {
    this.clipX = Math.min(1, Math.max(0, x))
    if (enabled !== this.clipOn) {
      this.clipOn = enabled
      if (enabled) this.ensureWire()
      this.applyClip(enabled)
    }
    this.requestRender()
  }

  private applyClip(on: boolean): void {
    this.renderer.localClippingEnabled = on
    for (const iv of this.instances) if (iv.wire) iv.wire.group.visible = on
    if (this.refWire) this.refWire.group.visible = on
  }

  /** Round dot for the points of the wireframe (soft edge, coloured by the material). */
  private dot(): THREE.CanvasTexture {
    if (!this.dotTexture) {
      const c = document.createElement('canvas')
      c.width = c.height = 32
      const g = c.getContext('2d')!
      const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16)
      grad.addColorStop(0, 'rgba(255,255,255,1)')
      grad.addColorStop(0.62, 'rgba(255,255,255,1)')
      grad.addColorStop(1, 'rgba(255,255,255,0)')
      g.fillStyle = grad
      g.fillRect(0, 0, 32, 32)
      this.dotTexture = new THREE.CanvasTexture(c)
      this.dotTexture.colorSpace = THREE.SRGBColorSpace
    }
    return this.dotTexture
  }

  /** Wireframe layer (lines + polyline vertices + corners) for an edge geometry, clipped to the left side. */
  private makeWire(edges: THREE.BufferGeometry, opacity = 1): WireLayer {
    let pts = this.wirePoints.get(edges)
    if (!pts) {
      const ep = edgePoints(edges.getAttribute('position').array as Float32Array)
      const points = new THREE.BufferGeometry()
      points.setAttribute('position', new THREE.BufferAttribute(ep.points, 3))
      const corners = new THREE.BufferGeometry()
      corners.setAttribute('position', new THREE.BufferAttribute(ep.corners, 3))
      pts = { points, corners }
      this.wirePoints.set(edges, pts)
    }
    const transparent = opacity < 1
    const lineMaterial = new THREE.LineBasicMaterial({ clippingPlanes: this.wireClip, transparent, opacity })
    const common = { sizeAttenuation: false, map: this.dot(), transparent: true, depthWrite: false, clippingPlanes: this.wireClip, opacity }
    const pointMaterial = new THREE.PointsMaterial({ ...common, size: 3 })
    const cornerMaterial = new THREE.PointsMaterial({ ...common, size: 5.5 })
    const group = new THREE.Group()
    group.matrixAutoUpdate = false
    const line = new THREE.LineSegments(edges, lineMaterial)
    const points = new THREE.Points(pts.points, pointMaterial)
    const corners = new THREE.Points(pts.corners, cornerMaterial)
    for (const o of [line, points, corners]) {
      o.raycast = () => {}
      o.frustumCulled = false
      group.add(o)
    }
    corners.renderOrder = 1
    return { group, lineMaterial, pointMaterial, cornerMaterial }
  }

  /** Creates the wireframe layers that are still missing (parts and reference). */
  private ensureWire(): void {
    for (const iv of this.instances) {
      if (iv.wire || !iv.edges) continue
      iv.wire = this.makeWire(iv.edges.geometry)
      iv.wire.group.matrix.copy(iv.mesh.matrix)
      iv.wire.group.visible = this.clipOn
      this.root.add(iv.wire.group)
    }
    if (!this.refWire && this.refEdges) {
      this.refWire = this.makeWire(this.refEdges.geometry, 0.8)
      this.refWire.group.visible = this.clipOn
      this.refGroup.add(this.refWire.group)
      this.colorRefWire()
    }
    this.root.updateMatrixWorld(true)
    this.applySelection()
  }

  private colorRefWire(): void {
    if (!this.refWire) return
    const c = wireColors(new THREE.Color('#8f9bb0'), this.background === 'light', false)
    this.refWire.lineMaterial.color.copy(c.line)
    this.refWire.pointMaterial.color.copy(c.point)
    this.refWire.cornerMaterial.color.copy(c.corner)
  }

  /**
   * Background of the 3D view: 'dark' lets the container's CSS gradient show through (transparent clear);
   * 'light' paints a light studio gradient in the scene and darkens the grid so it stays readable.
   */
  setBackground(mode: 'dark' | 'light'): void {
    if (mode === this.background) return
    this.background = mode
    const u = this.grid.material.uniforms
    if (mode === 'light') {
      if (!this.lightBg) {
        const c = document.createElement('canvas')
        c.width = 4
        c.height = 256
        const g = c.getContext('2d')!
        const grad = g.createLinearGradient(0, 0, 0, 256)
        grad.addColorStop(0, '#f3f5f8')
        grad.addColorStop(0.55, '#e2e6ec')
        grad.addColorStop(1, '#c9d0da')
        g.fillStyle = grad
        g.fillRect(0, 0, 4, 256)
        this.lightBg = new THREE.CanvasTexture(c)
        this.lightBg.colorSpace = THREE.SRGBColorSpace
      }
      this.scene.background = this.lightBg
      ;(u.uMinorColor!.value as THREE.Color).set('#9aa3b1')
      ;(u.uMajorColor!.value as THREE.Color).set('#6c7787')
      ;(u.uAxisX!.value as THREE.Color).set('#c8403f')
      ;(u.uAxisY!.value as THREE.Color).set('#2f9a55')
    } else {
      this.scene.background = null
      ;(u.uMinorColor!.value as THREE.Color).set('#465063')
      ;(u.uMajorColor!.value as THREE.Color).set('#65728a')
      ;(u.uAxisX!.value as THREE.Color).setRGB(0.86, 0.36, 0.36)
      ;(u.uAxisY!.value as THREE.Color).setRGB(0.36, 0.78, 0.48)
    }
    this.applySelection()
    this.colorRefWire()
    this.requestRender()
  }

  /** Shows (or clears, with null / []) the 3D annotations over the model. */
  setAnnotations(items: ViewerAnnotation[] | null): void {
    for (const a of this.annoItems) {
      a.el.remove()
      a.lines.forEach((l) => l.remove())
    }
    this.annoItems = []
    if (!items || items.length === 0) {
      this.annoLayer?.classList.add('hidden')
      this.requestRender()
      return
    }
    if (!this.annoLayer) {
      const layer = document.createElement('div')
      layer.className = 'anno-layer'
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.classList.add('anno-svg')
      layer.appendChild(svg)
      this.container.appendChild(layer)
      this.annoLayer = layer
      this.annoSvg = svg
    }
    this.annoLayer.classList.remove('hidden')
    const ns = 'http://www.w3.org/2000/svg'
    for (const item of items) {
      const el = document.createElement('div')
      el.className = `anno-label ${item.kind === 'dim' ? 'dim' : ''}`
      el.textContent = item.kind === 'dim' ? item.text : item.lines.join('\n')
      this.annoLayer.appendChild(el)
      const lines: SVGElement[] = []
      if (item.kind === 'label') {
        const leader = document.createElementNS(ns, 'polyline')
        leader.setAttribute('class', 'anno-leader')
        const dot = document.createElementNS(ns, 'circle')
        dot.setAttribute('class', 'anno-dot')
        dot.setAttribute('r', '2.5')
        lines.push(leader, dot)
      } else {
        const line = document.createElementNS(ns, 'line')
        line.setAttribute('class', 'anno-dim')
        const t1 = document.createElementNS(ns, 'circle')
        const t2 = document.createElementNS(ns, 'circle')
        for (const t of [t1, t2]) {
          t.setAttribute('class', 'anno-dot')
          t.setAttribute('r', '2')
        }
        lines.push(line, t1, t2)
      }
      lines.forEach((l) => this.annoSvg!.appendChild(l))
      this.annoItems.push({ item, el, lines })
    }
    this.requestRender()
  }

  private updateAnnotations(): void {
    if (!this.annoItems.length || !this.annoLayer) return
    const w = this.container.clientWidth
    const h = this.container.clientHeight
    const v = new THREE.Vector3()
    const toScreen = (p: [number, number, number]): [number, number] => {
      v.set(p[0], p[1], p[2]).project(this.camera)
      return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h]
    }
    for (const { item, el, lines } of this.annoItems) {
      if (item.kind === 'label') {
        const [x, y] = toScreen(item.anchor)
        const lx = x + 34
        const ly = y - 34
        el.style.transform = `translate(${lx + 4}px, ${ly - 9}px)`
        lines[0]!.setAttribute('points', `${x},${y} ${lx},${ly} ${lx + 4},${ly}`)
        lines[1]!.setAttribute('cx', String(x))
        lines[1]!.setAttribute('cy', String(y))
      } else {
        const [ax, ay] = toScreen(item.a)
        const [bx, by] = toScreen(item.b)
        lines[0]!.setAttribute('x1', String(ax))
        lines[0]!.setAttribute('y1', String(ay))
        lines[0]!.setAttribute('x2', String(bx))
        lines[0]!.setAttribute('y2', String(by))
        lines[1]!.setAttribute('cx', String(ax))
        lines[1]!.setAttribute('cy', String(ay))
        lines[2]!.setAttribute('cx', String(bx))
        lines[2]!.setAttribute('cy', String(by))
        el.style.transform = `translate(calc(${(ax + bx) / 2}px - 50%), calc(${(ay + by) / 2}px - 50%))`
      }
    }
  }

  setSelected(instanceId: string | null): void {
    this.selected = instanceId
    this.applySelection()
    this.requestRender()
  }

  private applySelection(): void {
    for (const iv of this.instances) {
      const sel = iv.instanceId === this.selected
      iv.material.emissive.copy(sel ? SELECT_COLOR : new THREE.Color(0, 0, 0))
      iv.material.emissiveIntensity = sel ? 0.42 : 0
      iv.edgeMaterial.color.copy(sel ? new THREE.Color('#9cc0ff') : EDGE_COLOR)
      if (iv.wire) {
        const c = wireColors(iv.material.color, this.background === 'light', sel)
        iv.wire.lineMaterial.color.copy(c.line)
        iv.wire.pointMaterial.color.copy(c.point)
        iv.wire.cornerMaterial.color.copy(c.corner)
      }
    }
  }

  /** PNG data URL of the model alone (no HUD), downscaled to the given width. */
  snapshot(width = 160, height = 112): string | null {
    if (!this.instances.length) return null
    const showGrid = this.showGrid
    this.showGrid = false
    // Thumbnails always show the whole solid, with the normal look.
    if (this.clipOn) this.applyClip(false)
    const fem = this.fem
    if (fem) {
      fem.group.visible = false
      this.root.visible = true
    }
    this.render(false)
    if (fem) {
      fem.group.visible = true
      this.root.visible = false
      this.updateFemMarkers()
    }
    if (this.clipOn) this.applyClip(true)
    this.showGrid = showGrid
    const src = this.renderer.domElement
    const c = document.createElement('canvas')
    c.width = width
    c.height = height
    const g = c.getContext('2d')
    if (!g) return null
    const scale = Math.max(width / src.width, height / src.height) * 1.15
    const w = src.width * scale
    const h = src.height * scale
    g.drawImage(src, (width - w) / 2, (height - h) / 2, w, h)
    this.requestRender()
    try {
      return c.toDataURL('image/png')
    } catch {
      return null
    }
  }

  // ---------------------------------------------------------------- FEM layer

  /**
   * Shows one part alone for the FEM study (its own coordinates; the normal model and the reference are
   * hidden), or the normal display again with null. `fit` frames the part when it is new.
   */
  setFemPart(mesh: PartMesh | null, opts: { fit?: boolean; color?: string } = {}): void {
    if (mesh && this.fem?.mesh === mesh) return
    const prevBox = this.fem ? this.modelBox() : null
    if (this.fem) this.disposeFem()
    if (!mesh || mesh.triangles.length === 0) {
      this.root.visible = true
      this.refGroup.visible = this.refVisible
      this.femPicking = false
      this.setFemMarkers(null)
      this.renderer.domElement.style.cursor = ''
      const box = this.modelBox()
      this.layoutGrid(box ?? new THREE.Box3(new THREE.Vector3(-50, -50, 0), new THREE.Vector3(50, 50, 20)))
      this.requestRender()
      return
    }
    const base = Float32Array.from(mesh.vertices)
    const baseNormals = Float32Array.from(mesh.normals)
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(base), 3))
    geo.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(baseNormals), 3))
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((base.length / 3) * 2).fill(0.5), 2))
    geo.setIndex(new THREE.BufferAttribute(mesh.triangles, 1))
    geo.computeBoundingBox()
    geo.computeBoundingSphere()
    const color = new THREE.Color(opts.color ?? '#aab4c2')
    const material = new THREE.MeshStandardMaterial({
      color,
      metalness: 0.15,
      roughness: 0.6,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    })
    const surface = new THREE.Mesh(geo, material)
    const group = new THREE.Group()
    group.add(surface)
    // Faces: triangle → face id (kernel face groups are in index units; triangle units are accepted too).
    const nTri = mesh.triangles.length / 3
    const total = mesh.faceGroups.reduce((s, g) => s + g.count, 0)
    const unit = total === nTri && total !== mesh.triangles.length ? 1 : 3
    const triFace = new Int32Array(nTri).fill(-1)
    const faceTris = new Map<number, number[]>()
    for (const g of mesh.faceGroups) {
      const list = faceTris.get(g.faceId) ?? []
      for (let t = Math.floor(g.start / unit); t < Math.floor((g.start + g.count) / unit) && t < nTri; t++) {
        triFace[t] = g.faceId
        list.push(t)
      }
      faceTris.set(g.faceId, list)
    }
    let edges: THREE.LineSegments | null = null
    let ghost: THREE.LineSegments | null = null
    let edgeBase: Float32Array | null = null
    if (mesh.edges.length >= 6) {
      edgeBase = Float32Array.from(mesh.edges)
      const eg = new THREE.BufferGeometry()
      eg.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(edgeBase), 3))
      edges = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: EDGE_COLOR }))
      edges.raycast = () => {}
      edges.visible = this.showEdges
      group.add(edges)
      const gg = new THREE.BufferGeometry()
      gg.setAttribute('position', new THREE.BufferAttribute(edgeBase, 3))
      ghost = new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: '#9aa6b8', transparent: true, opacity: 0.35, depthWrite: false }))
      ghost.raycast = () => {}
      ghost.visible = false
      group.add(ghost)
    }
    const overlays = new THREE.Group()
    const arrows = new THREE.Group()
    group.add(overlays, arrows)
    this.fem = { mesh, group, geo, base, baseNormals, surface, edges, edgeBase, ghost, triFace, faceTris, overlays, hover: null, hoverFace: -1, arrows, texture: null, color }
    this.scene.add(group)
    this.root.visible = false
    this.refGroup.visible = false
    const box = this.modelBox()
    if (box) this.layoutGrid(box)
    const moved = !prevBox || !box || prevBox.min.distanceTo(box.min) + prevBox.max.distanceTo(box.max) > 1e-3 * box.getSize(new THREE.Vector3()).length()
    if (opts.fit && moved) this.fit()
    this.requestRender()
  }

  private disposeFem(): void {
    const f = this.fem
    if (!f) return
    this.clearFemOverlays()
    this.clearFemArrows()
    if (f.hover) {
      f.hover.geometry.dispose()
      ;(f.hover.material as THREE.Material).dispose()
    }
    f.geo.dispose()
    f.surface.material.dispose()
    f.texture?.dispose()
    for (const l of [f.edges, f.ghost]) {
      if (!l) continue
      l.geometry.dispose()
      ;(l.material as THREE.Material).dispose()
    }
    this.scene.remove(f.group)
    this.fem = null
  }

  /** Face picking on/off (hover highlight; clicks call onFemPick). */
  setFemPicking(on: boolean): void {
    this.femPicking = on
    if (!on) this.setFemHover(-1)
    this.requestRender()
  }

  /** Face id under a screen point (−1 = none). */
  private femFaceAt(clientX: number, clientY: number): number {
    const f = this.fem
    if (!f) return -1
    const rect = this.renderer.domElement.getBoundingClientRect()
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    this.raycaster.setFromCamera(ndc, this.camera)
    const hit = this.raycaster.intersectObject(f.surface, false)[0]
    if (!hit || hit.faceIndex == null) return -1
    return f.triFace[hit.faceIndex] ?? -1
  }

  /** Non-indexed copy of the (undeformed) triangles of some faces. */
  private femFaceGeometry(faceIds: Iterable<number>): THREE.BufferGeometry | null {
    const f = this.fem
    if (!f) return null
    const T = f.mesh.triangles
    const pos: number[] = []
    for (const id of faceIds) {
      for (const t of f.faceTris.get(id) ?? []) {
        for (let k = 0; k < 3; k++) {
          const v = 3 * T[3 * t + k]!
          pos.push(f.base[v]!, f.base[v + 1]!, f.base[v + 2]!)
        }
      }
    }
    if (pos.length === 0) return null
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(pos), 3))
    return g
  }

  private setFemHover(faceId: number): void {
    const f = this.fem
    if (!f || f.hoverFace === faceId) return
    f.hoverFace = faceId
    if (f.hover) {
      f.group.remove(f.hover)
      f.hover.geometry.dispose()
      ;(f.hover.material as THREE.Material).dispose()
      f.hover = null
    }
    const g = faceId >= 0 ? this.femFaceGeometry([faceId]) : null
    if (g) {
      f.hover = new THREE.Mesh(
        g,
        new THREE.MeshBasicMaterial({
          color: '#ffd54a',
          transparent: true,
          opacity: 0.55,
          depthWrite: false,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -3,
        }),
      )
      f.hover.raycast = () => {}
      f.hover.renderOrder = 4
      f.group.add(f.hover)
    }
    this.requestRender()
  }

  private clearFemOverlays(): void {
    const f = this.fem
    if (!f) return
    for (const o of f.overlays.children as THREE.Mesh[]) {
      o.geometry.dispose()
      ;(o.material as THREE.Material).dispose()
    }
    f.overlays.clear()
  }

  /** Tinted faces (boundary conditions): one entry per colour. */
  setFemFaces(sets: Array<{ faceIds: number[]; color: string; opacity?: number }>): void {
    const f = this.fem
    if (!f) return
    this.clearFemOverlays()
    for (const s of sets) {
      const g = this.femFaceGeometry(s.faceIds)
      if (!g) continue
      const m = new THREE.Mesh(
        g,
        new THREE.MeshBasicMaterial({
          color: s.color,
          transparent: true,
          opacity: s.opacity ?? 0.6,
          depthWrite: false,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        }),
      )
      m.raycast = () => {}
      m.renderOrder = 3
      f.overlays.add(m)
    }
    this.requestRender()
  }

  private clearFemArrows(): void {
    const f = this.fem
    if (!f) return
    const mats = new Set<THREE.Material>()
    f.arrows.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined
      if (m) mats.add(m)
    })
    mats.forEach((m) => m.dispose())
    f.arrows.clear()
  }

  /** Load arrows (`length` = arrow length in mm). */
  setFemArrows(arrows: FemArrow[], length: number): void {
    const f = this.fem
    if (!f) return
    this.clearFemArrows()
    if (!this.femArrowGeo) {
      // Unit arrow along +Y: shaft 0..0.72, head 0.72..1.
      const shaft = new THREE.CylinderGeometry(0.022, 0.022, 0.72, 12)
      shaft.translate(0, 0.36, 0)
      const head = new THREE.ConeGeometry(0.075, 0.28, 18)
      head.translate(0, 0.86, 0)
      this.femArrowGeo = { shaft, head }
    }
    const materials = new Map<string, THREE.MeshStandardMaterial>()
    const up = new THREE.Vector3(0, 1, 0)
    for (const a of arrows) {
      let mat = materials.get(a.color)
      if (!mat) {
        mat = new THREE.MeshStandardMaterial({ color: a.color, emissive: a.color, emissiveIntensity: 0.35, metalness: 0, roughness: 0.5 })
        materials.set(a.color, mat)
      }
      const dir = new THREE.Vector3(...a.dir).normalize()
      const g = new THREE.Group()
      const shaft = new THREE.Mesh(this.femArrowGeo.shaft, mat)
      const head = new THREE.Mesh(this.femArrowGeo.head, mat)
      shaft.raycast = () => {}
      head.raycast = () => {}
      g.add(shaft, head)
      g.quaternion.setFromUnitVectors(up, dir)
      g.scale.setScalar(length)
      const at = new THREE.Vector3(...a.at)
      g.position.copy(a.tipAtPoint ? at.addScaledVector(dir, -length) : at)
      f.arrows.add(g)
    }
    this.requestRender()
  }

  /** Result colour map and deformed shape, or the plain part again (null). */
  setFemResult(r: FemResultDisplay | null): void {
    const f = this.fem
    if (!f) return
    const mat = f.surface.material
    const pos = f.geo.getAttribute('position') as THREE.BufferAttribute
    const nrm = f.geo.getAttribute('normal') as THREE.BufferAttribute
    const nv = f.base.length / 3
    if (!r || r.values.length !== nv) {
      if (mat.map) {
        mat.map = null
        mat.color.copy(f.color)
        mat.metalness = 0.15
        mat.roughness = 0.6
        mat.needsUpdate = true
      }
      ;(pos.array as Float32Array).set(f.base)
      pos.needsUpdate = true
      ;(nrm.array as Float32Array).set(f.baseNormals)
      nrm.needsUpdate = true
      if (f.edges && f.edgeBase) {
        const ep = f.edges.geometry.getAttribute('position') as THREE.BufferAttribute
        ;(ep.array as Float32Array).set(f.edgeBase)
        ep.needsUpdate = true
      }
      if (f.ghost) f.ghost.visible = false
      f.geo.computeBoundingSphere()
      this.requestRender()
      return
    }
    const uv = f.geo.getAttribute('uv') as THREE.BufferAttribute
    const uva = uv.array as Float32Array
    for (let i = 0; i < nv; i++) {
      uva[2 * i] = Math.min(1, Math.max(0, r.values[i]!))
      uva[2 * i + 1] = 0.5
    }
    uv.needsUpdate = true
    const key = `fem-${r.scale}`
    if (!f.texture || f.texture.name !== key) {
      f.texture?.dispose()
      const tex = new THREE.DataTexture(scaleTexels(r.scale), 256, 1, THREE.RGBAFormat)
      tex.name = key
      tex.colorSpace = THREE.SRGBColorSpace
      tex.magFilter = THREE.LinearFilter
      tex.minFilter = THREE.LinearFilter
      tex.wrapS = THREE.ClampToEdgeWrapping
      tex.wrapT = THREE.ClampToEdgeWrapping
      tex.needsUpdate = true
      f.texture = tex
    }
    if (mat.map !== f.texture) {
      mat.map = f.texture
      mat.color.set('#ffffff')
      mat.metalness = 0
      mat.roughness = 0.85
      mat.needsUpdate = true
    }
    const s = r.disp && r.factor > 0 ? r.factor : 0
    const pa = pos.array as Float32Array
    for (let i = 0; i < pa.length; i++) pa[i] = f.base[i]! + (s ? s * r.disp![i]! : 0)
    pos.needsUpdate = true
    if (s) f.geo.computeVertexNormals()
    else {
      ;(nrm.array as Float32Array).set(f.baseNormals)
      nrm.needsUpdate = true
    }
    f.geo.computeBoundingSphere()
    if (f.edges && f.edgeBase) {
      const ep = f.edges.geometry.getAttribute('position') as THREE.BufferAttribute
      const ea = ep.array as Float32Array
      const ed = r.edgeDisp && r.edgeDisp.length === ea.length ? r.edgeDisp : null
      for (let i = 0; i < ea.length; i++) ea[i] = f.edgeBase[i]! + (s && ed ? s * ed[i]! : 0)
      ep.needsUpdate = true
      f.edges.geometry.computeBoundingSphere()
    }
    if (f.ghost) f.ghost.visible = s > 0
    this.requestRender()
  }

  /** Labelled points over the FEM view (maximum stress, maximum displacement...). */
  setFemMarkers(items: FemMarker[] | null): void {
    for (const m of this.femMarkers) m.el.remove()
    this.femMarkers = []
    if (!items || items.length === 0) {
      this.femMarkerLayer?.classList.add('hidden')
      this.requestRender()
      return
    }
    if (!this.femMarkerLayer) {
      const layer = document.createElement('div')
      layer.className = 'fem-marker-layer'
      this.container.appendChild(layer)
      this.femMarkerLayer = layer
    }
    this.femMarkerLayer.classList.remove('hidden')
    for (const item of items) {
      const el = document.createElement('div')
      el.className = `fem-marker ${item.tone}`
      const dot = document.createElement('span')
      dot.className = 'fem-marker-dot'
      const label = document.createElement('span')
      label.className = 'fem-marker-label'
      label.textContent = item.text
      el.append(dot, label)
      this.femMarkerLayer.appendChild(el)
      this.femMarkers.push({ item, el })
    }
    this.requestRender()
  }

  private updateFemMarkers(): void {
    if (!this.femMarkers.length) return
    const w = this.container.clientWidth
    const h = this.container.clientHeight
    const v = new THREE.Vector3()
    for (const { item, el } of this.femMarkers) {
      v.set(item.at[0], item.at[1], item.at[2]).project(this.camera)
      el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px)`
    }
  }

  // ---------------------------------------------------------------- picking

  private onPointerDown = (e: PointerEvent): void => {
    this.down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null
    // Clicks on the ViewCube must not start an orbit.
    if (e.button === 0 && this.cubeHit(e.clientX, e.clientY)) e.stopImmediatePropagation()
  }

  private onPointerMove = (e: PointerEvent): void => {
    if (e.buttons) return
    const hit = this.cubeHit(e.clientX, e.clientY)
    const face = hit?.face ?? null
    if (face !== this.hoveredFace) {
      if (this.hoveredFace) ((this.hoveredFace as THREE.Mesh).material as THREE.MeshBasicMaterial).color.set(0xffffff)
      if (face) (face.material as THREE.MeshBasicMaterial).color.set(0x9cc0ff)
      this.hoveredFace = face
      this.requestRender()
    }
    // Face picking of the FEM set-up: highlight the B-rep face under the cursor.
    const femFace = this.fem && this.femPicking && !face ? this.femFaceAt(e.clientX, e.clientY) : -1
    if (this.fem && this.femPicking) this.setFemHover(femFace)
    this.renderer.domElement.style.cursor = face ? 'pointer' : femFace >= 0 ? 'crosshair' : ''
  }

  private onPointerLeave = (): void => {
    if (this.fem) this.setFemHover(-1)
    if (this.hoveredFace) {
      ;(this.hoveredFace.material as THREE.MeshBasicMaterial).color.set(0xffffff)
      this.hoveredFace = null
      this.requestRender()
    }
    this.renderer.domElement.style.cursor = ''
  }

  private onPointerUp = (e: PointerEvent): void => {
    const d = this.down
    this.down = null
    if (!d || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return
    const cube = this.cubeHit(e.clientX, e.clientY)
    if (cube) {
      this.frame3(cube.dir)
      return
    }
    if (this.fem) {
      // FEM layer: clicks pick faces (only while picking), never instances.
      if (this.femPicking) {
        const f = this.femFaceAt(e.clientX, e.clientY)
        if (f >= 0) this.onFemPick?.(f)
      }
      return
    }
    const rect = this.renderer.domElement.getBoundingClientRect()
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
    this.raycaster.setFromCamera(ndc, this.camera)
    const hit = this.raycaster.intersectObjects(
      this.instances.map((i) => i.mesh),
      false,
    )[0]
    this.onSelect?.((hit?.object.userData.instanceId as string | undefined) ?? null)
  }

  // ---------------------------------------------------------------- lifecycle

  dispose(): void {
    this.disposed = true
    if (this.frame) cancelAnimationFrame(this.frame)
    this.resizeObserver.disconnect()
    const canvas = this.renderer.domElement
    canvas.removeEventListener('pointerdown', this.onPointerDown, true)
    canvas.removeEventListener('pointerup', this.onPointerUp)
    canvas.removeEventListener('pointermove', this.onPointerMove)
    canvas.removeEventListener('pointerleave', this.onPointerLeave)
    this.controls.dispose()
    this.setFemPart(null)
    this.femArrowGeo?.shaft.dispose()
    this.femArrowGeo?.head.dispose()
    this.femMarkerLayer?.remove()
    this.clearModel()
    this.setReference(null)
    this.setAnnotations(null)
    this.annoLayer?.remove()
    this.grid.geometry.dispose()
    this.grid.material.dispose()
    this.envTexture.dispose()
    this.lightBg?.dispose()
    this.dotTexture?.dispose()
    for (const s of [this.triadScene, this.cubeScene]) {
      s.traverse((o) => {
        const m = o as THREE.Mesh
        m.geometry?.dispose()
        const mat = m.material as THREE.Material | undefined
        if (mat && 'map' in mat) (mat as THREE.MeshBasicMaterial).map?.dispose()
        mat?.dispose()
      })
    }
    this.renderer.dispose()
    canvas.remove()
  }
}
