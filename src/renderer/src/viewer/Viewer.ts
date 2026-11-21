/**
 * Plain three.js CAD viewer (Z-up world, render on demand).
 * One THREE.Mesh per placement; geometry is shared between the placements of the same part.
 */
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { BuildResponse } from '../kernel/protocol'
import type { RigidTransform } from '@shared/model/geometry'
import { niceStep } from '../lib/params'

export type ViewName = 'iso' | 'front' | 'top' | 'right'

const BG = new THREE.Color('#15181e')
const EDGE_COLOR = new THREE.Color('#05070a')
const SELECT_COLOR = new THREE.Color('#4f8cff')

const VIEW_DIRS: Record<ViewName, THREE.Vector3> = {
  iso: new THREE.Vector3(1, 1, 0.85).normalize(),
  front: new THREE.Vector3(1, 0, 0.0001).normalize(),
  right: new THREE.Vector3(0, 1, 0.0001).normalize(),
  top: new THREE.Vector3(0, -0.0001, 1).normalize(),
}

interface InstanceView {
  instanceId: string
  partId: string
  mesh: THREE.Mesh
  edges: THREE.LineSegments | null
  material: THREE.MeshStandardMaterial
  edgeMaterial: THREE.LineBasicMaterial
}

/** Builds a Matrix4 from a row-major 3x3 rotation + translation (world = R * local + t). */
export function matrixFromRigid(T: RigidTransform, out = new THREE.Matrix4()): THREE.Matrix4 {
  const R = T.R
  // Matrix4.set takes its arguments in row-major order.
  return out.set(R[0], R[1], R[2], T.t[0], R[3], R[4], R[5], T.t[1], R[6], R[7], R[8], T.t[2], 0, 0, 0, 1)
}

function makeLabel(text: string, color: string): THREE.Sprite {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  g.font = 'bold 44px Segoe UI, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = color
  g.fillText(text, 32, 34)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }))
  s.scale.setScalar(0.55)
  return s
}

export class Viewer {
  readonly renderer: THREE.WebGLRenderer
  readonly scene = new THREE.Scene()
  readonly camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100000)
  readonly controls: OrbitControls
  onSelect: ((instanceId: string | null) => void) | null = null

  private readonly root = new THREE.Group()
  private readonly gridGroup = new THREE.Group()
  private readonly gizmoScene = new THREE.Scene()
  private readonly gizmoCamera = new THREE.OrthographicCamera(-1.6, 1.6, 1.6, -1.6, 0.1, 10)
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

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.autoClear = false
    this.renderer.setClearColor(BG, 1)
    const canvas = this.renderer.domElement
    canvas.className = 'viewport-canvas'
    container.appendChild(canvas)

    this.camera.up.set(0, 0, 1)
    this.camera.position.set(200, 200, 170)
    this.scene.add(this.camera)

    // Lighting: sky/ground fill + a head light following the camera + a fixed rim light.
    this.scene.add(new THREE.HemisphereLight(0xeef2ff, 0x30343c, 1.4))
    const key = new THREE.DirectionalLight(0xffffff, 1.9)
    key.position.set(0.6, 0.9, 1)
    this.camera.add(key)
    const rim = new THREE.DirectionalLight(0xbfd4ff, 0.55)
    rim.position.set(-1, -1.2, -0.6)
    this.scene.add(rim)

    this.scene.add(this.gridGroup)
    this.scene.add(this.root)

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = false
    this.controls.zoomToCursor = true
    this.controls.screenSpacePanning = true
    this.controls.addEventListener('change', () => this.requestRender())

    this.buildGizmo()
    this.rebuildGrid(new THREE.Box3(new THREE.Vector3(-50, -50, 0), new THREE.Vector3(50, 50, 20)))

    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointerup', this.onPointerUp)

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

  private render(): void {
    const r = this.renderer
    const size = r.getSize(new THREE.Vector2())
    r.setScissorTest(false)
    r.setViewport(0, 0, size.x, size.y)
    r.clear()
    r.render(this.scene, this.camera)
    if (this.showAxes) {
      const s = Math.min(110, Math.floor(Math.min(size.x, size.y) / 3))
      const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target).normalize()
      this.gizmoCamera.position.copy(dir.multiplyScalar(4))
      this.gizmoCamera.up.copy(this.camera.up)
      this.gizmoCamera.lookAt(0, 0, 0)
      r.setScissorTest(true)
      r.setScissor(8, 8, s, s)
      r.setViewport(8, 8, s, s)
      r.clearDepth()
      r.render(this.gizmoScene, this.gizmoCamera)
      r.setScissorTest(false)
    }
  }

  private resize(): void {
    const w = Math.max(1, this.container.clientWidth)
    const h = Math.max(1, this.container.clientHeight)
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.render()
  }

  private buildGizmo(): void {
    const axes: Array<[THREE.Vector3, string, string]> = [
      [new THREE.Vector3(1, 0, 0), '#ff5c5c', 'X'],
      [new THREE.Vector3(0, 1, 0), '#5cd67a', 'Y'],
      [new THREE.Vector3(0, 0, 1), '#5c9cff', 'Z'],
    ]
    for (const [dir, color, label] of axes) {
      const arrow = new THREE.ArrowHelper(dir, new THREE.Vector3(), 1, new THREE.Color(color).getHex(), 0.28, 0.14)
      this.gizmoScene.add(arrow)
      const s = makeLabel(label, color)
      s.position.copy(dir).multiplyScalar(1.38)
      this.gizmoScene.add(s)
    }
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), new THREE.MeshBasicMaterial({ color: 0xc9ced6 }))
    this.gizmoScene.add(dot)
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
        const color = pl.color ?? colors.get(pl.partId) ?? '#8fa3b8'
        const material = new THREE.MeshStandardMaterial({
          color,
          metalness: 0.12,
          roughness: 0.52,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
        })
        const mesh = new THREE.Mesh(g.geo, material)
        mesh.matrixAutoUpdate = false
        matrixFromRigid(pl.transform, m)
        mesh.matrix.copy(m)
        mesh.userData.instanceId = pl.instanceId
        this.root.add(mesh)
        const edgeMaterial = new THREE.LineBasicMaterial({ color: EDGE_COLOR, transparent: true, opacity: 1 })
        let edges: THREE.LineSegments | null = null
        if (g.edges) {
          edges = new THREE.LineSegments(g.edges, edgeMaterial)
          edges.matrixAutoUpdate = false
          edges.matrix.copy(m)
          edges.visible = this.showEdges
          edges.raycast = () => {}
          this.root.add(edges)
        }
        this.instances.push({ instanceId: pl.instanceId, partId: pl.partId, mesh, edges, material, edgeMaterial })
      }
    }
    this.root.updateMatrixWorld(true)
    const box = this.modelBox()
    this.rebuildGrid(box ?? new THREE.Box3(new THREE.Vector3(-50, -50, 0), new THREE.Vector3(50, 50, 20)))
    this.applySelection()
    if (fit && box) this.fit()
    this.requestRender()
  }

  private clearModel(): void {
    for (const iv of this.instances) {
      iv.material.dispose()
      iv.edgeMaterial.dispose()
    }
    for (const g of this.geometries) g.dispose()
    this.root.clear()
    this.instances = []
    this.geometries = []
  }

  private modelBox(): THREE.Box3 | null {
    if (!this.instances.length) return null
    const box = new THREE.Box3()
    for (const iv of this.instances) {
      const b = iv.mesh.geometry.boundingBox
      if (b) box.union(b.clone().applyMatrix4(iv.mesh.matrixWorld))
    }
    return box.isEmpty() ? null : box
  }

  private disposeGrid(): void {
    for (const c of this.gridGroup.children) {
      const o = c as THREE.LineSegments
      o.geometry?.dispose()
      const mat = o.material as THREE.Material | THREE.Material[]
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose())
      else mat?.dispose()
    }
    this.gridGroup.clear()
  }

  private rebuildGrid(box: THREE.Box3): void {
    this.disposeGrid()
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    const extent = Math.max(size.x, size.y, size.z, 10)
    const cell = niceStep(extent / 8)
    const half = Math.ceil((extent * 1.6) / cell) * cell
    const divisions = Math.round((2 * half) / cell)
    const minor = new THREE.GridHelper(2 * half, divisions, 0x3a414d, 0x2a2f38)
    const minorMat = minor.material as THREE.LineBasicMaterial
    minorMat.transparent = true
    minorMat.opacity = 0.75
    minor.rotation.x = Math.PI / 2
    const cx = Math.round(center.x / cell) * cell
    const cy = Math.round(center.y / cell) * cell
    const z = Math.min(0, box.min.z)
    minor.position.set(cx, cy, z)
    this.gridGroup.add(minor)
    // Origin axes on the grid plane.
    const pts = [cx - half, 0, z, cx + half, 0, z, 0, cy - half, z, 0, cy + half, z]
    const axisGeo = new THREE.BufferGeometry()
    axisGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
    axisGeo.setAttribute(
      'color',
      new THREE.Float32BufferAttribute([0.75, 0.3, 0.3, 0.75, 0.3, 0.3, 0.3, 0.65, 0.4, 0.3, 0.65, 0.4], 3),
    )
    const axes = new THREE.LineSegments(axisGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8 }))
    this.gridGroup.add(axes)
    this.gridGroup.visible = this.showGrid
    this.gridGroup.traverse((o) => (o.raycast = () => {}))
  }

  // ---------------------------------------------------------------- camera

  fit(): void {
    const box = this.modelBox() ?? new THREE.Box3(new THREE.Vector3(-50, -50, 0), new THREE.Vector3(50, 50, 20))
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    const r = Math.max(sphere.radius, 1)
    const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target)
    if (dir.lengthSq() < 1e-12) dir.copy(VIEW_DIRS.iso)
    dir.normalize()
    this.frameSphere(sphere.center, r, dir)
  }

  view(name: ViewName): void {
    const box = this.modelBox() ?? new THREE.Box3(new THREE.Vector3(-50, -50, 0), new THREE.Vector3(50, 50, 20))
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    this.frameSphere(sphere.center, Math.max(sphere.radius, 1), VIEW_DIRS[name].clone())
  }

  private frameSphere(center: THREE.Vector3, r: number, dir: THREE.Vector3): void {
    const vfov = THREE.MathUtils.degToRad(this.camera.fov)
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect)
    const dist = (r / Math.sin(Math.min(vfov, hfov) / 2)) * 1.08
    this.camera.near = Math.max(0.01, r / 200)
    this.camera.far = r * 400 + dist
    this.camera.updateProjectionMatrix()
    this.controls.target.copy(center)
    this.camera.position.copy(center).addScaledVector(dir, dist)
    this.controls.minDistance = r * 0.02
    this.controls.maxDistance = r * 60
    this.controls.update()
    this.requestRender()
  }

  // ---------------------------------------------------------------- options

  setOptions(o: { edges: boolean; grid: boolean; axes: boolean }): void {
    this.showEdges = o.edges
    this.showGrid = o.grid
    this.showAxes = o.axes
    for (const iv of this.instances) if (iv.edges) iv.edges.visible = o.edges
    this.gridGroup.visible = o.grid
    this.requestRender()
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
      iv.material.emissiveIntensity = sel ? 0.35 : 0
      iv.edgeMaterial.color.copy(sel ? SELECT_COLOR : EDGE_COLOR)
      iv.edgeMaterial.opacity = sel ? 1 : 0.85
    }
  }

  // ---------------------------------------------------------------- picking

  private onPointerDown = (e: PointerEvent): void => {
    this.down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null
  }

  private onPointerUp = (e: PointerEvent): void => {
    const d = this.down
    this.down = null
    if (!d || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return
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
    canvas.removeEventListener('pointerdown', this.onPointerDown)
    canvas.removeEventListener('pointerup', this.onPointerUp)
    this.controls.dispose()
    this.clearModel()
    this.disposeGrid()
    this.gizmoScene.traverse((o) => {
      const m = o as THREE.Mesh
      m.geometry?.dispose()
      const mat = m.material as THREE.Material | undefined
      if (mat && 'map' in mat) (mat as THREE.SpriteMaterial).map?.dispose()
      mat?.dispose()
    })
    this.renderer.dispose()
    canvas.remove()
  }
}
