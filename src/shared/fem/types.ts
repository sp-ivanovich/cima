/**
 * FEM module (linear static structural analysis of one part): study set-up saved with the project, solver
 * input/output and progress messages. Units everywhere: mm, N, MPa (N/mm²), kg/m³ for densities.
 */

export type Vec3 = [number, number, number]

/** Isotropic linear-elastic material. */
export interface FemMaterial {
  /** Library id (absent once the user edits the values). */
  id?: string
  name: string
  /** Young's modulus (MPa). */
  E: number
  /** Poisson's ratio. */
  nu: number
  /** Yield strength Rp0.2 (MPa), used for the safety factor. */
  yield: number
  /** Density (kg/m³), used for the own weight. */
  density: number
}

/**
 * A B-rep face of the analysed part: its index in shape.faces plus a geometric signature, so the face can be
 * found again after the model changes (face ids are not stable across rebuilds).
 */
export interface FaceRef {
  faceId: number
  /** Area-weighted centroid (mm). */
  centroid: Vec3
  /** Area-weighted mean outward normal: length 1 for a plane, shorter for a curved face. */
  normal: Vec3
  /** Area (mm²). */
  area: number
}

export type FixtureKind = 'fixed' | 'sliding'
export type LoadKind = 'force' | 'pressure'
/** "normal" = along the face normal, pointing into the part; the rest are global directions. */
export type LoadDirection = 'normal' | '+X' | '-X' | '+Y' | '-Y' | '+Z' | '-Z'
export type MeshPreset = 'coarse' | 'medium' | 'fine'

export interface FemFixture {
  id: string
  /** fixed = every displacement zero; sliding = zero displacement normal to the face (slides on it). */
  kind: FixtureKind
  faces: FaceRef[]
}

export interface FemLoad {
  id: string
  /** force = total force (N) spread over the faces by area; pressure = MPa normal to the faces. */
  kind: LoadKind
  value: number
  /** Ignored for pressures (always normal; a positive pressure pushes into the part). */
  direction: LoadDirection
  faces: FaceRef[]
}

/** Study set-up saved with the project (CimaProject.fem). */
export interface FemStudySetup {
  /** Analysed part (assemblies: one part at a time). Absent = the first part. */
  partId?: string
  material: FemMaterial
  fixtures: FemFixture[]
  loads: FemLoad[]
  /** Own weight (density × g, along -Z). */
  gravity?: boolean
  mesh: MeshPreset
}

/** Triangle surface of the part as the geometry worker meshes it. */
export interface SurfaceMesh {
  vertices: ArrayLike<number>
  triangles: ArrayLike<number>
  /** Triangle ranges per B-rep face (as PartMesh.faceGroups). */
  faceGroups: ReadonlyArray<{ start: number; count: number; faceId: number }>
}

/** Boundary conditions resolved to the face ids of the current mesh. */
export interface SolveFixture {
  kind: FixtureKind
  faces: number[]
}
export interface SolveLoad {
  kind: LoadKind
  value: number
  direction: LoadDirection
  faces: number[]
}

export interface FemSolveInput {
  mesh: SurfaceMesh
  material: FemMaterial
  fixtures: SolveFixture[]
  loads: SolveLoad[]
  gravity?: boolean
  /** Target number of elements (the mesh presets). */
  targetElements?: number
  /** Explicit element size (mm, one value or per axis): overrides targetElements (tests). */
  h?: number | Vec3
  /** Points where the result fields are sampled (xyz triples: surface vertices, edge points). */
  samplePoints?: Float32Array
  /** Relative residual of the conjugate gradient (default 1e-6). */
  tolerance?: number
  maxIterations?: number
}

export type FemPhase = 'mesh' | 'setup' | 'solve' | 'post'

export interface FemProgress {
  phase: FemPhase
  /** Conjugate-gradient iteration and smallest relative residual so far (solve phase). */
  iteration?: number
  residual?: number
  /** Elements of the voxel mesh (once known). */
  elements?: number
}

/** Uniform voxel grid: cell (i, j, k) spans origin + [i, i+1]·h along each axis. */
export interface GridSpec {
  origin: Vec3
  h: Vec3
  n: [number, number, number]
}

/** Element size chosen for a target element count. */
export interface MeshPlan {
  grid: GridSpec
  /** Solid elements of the voxel mesh. */
  elements: number
  /** Estimated thinnest wall (mm) and how many elements it gets. */
  wall: number | null
  wallElements: number | null
  /** Mean element size (mm). */
  size: number
  warnings: string[]
}

export interface FemExtreme {
  value: number
  /** Location (mm, part coordinates) and the displacement there. */
  at: Vec3
  disp: Vec3
}

export interface FemResult {
  grid: GridSpec
  elements: number
  nodes: number
  dofs: number
  wall: number | null
  wallElements: number | null
  converged: boolean
  iterations: number
  residual: number
  maxVonMises: FemExtreme
  minVonMises: number
  maxDisplacement: FemExtreme
  /** yield / max von Mises. */
  minSafetyFactor: number
  /** Sum of the applied loads and of the support reactions (N). */
  applied: Vec3
  reaction: Vec3
  /** |applied + reaction| / |applied| (0 = perfect equilibrium). */
  equilibriumError: number
  /** Fields at the sample points: displacement (xyz triples, mm) and nodal-averaged von Mises (MPa). */
  samples: { disp: Float32Array; vonMises: Float32Array } | null
  warnings: string[]
  /** Boundary conditions whose faces got no node of the voxel mesh (index in the fixtures / loads lists). */
  emptyFixtures: number[]
  emptyLoads: number[]
  timings: { meshMs: number; setupMs: number; solveMs: number; postMs: number; totalMs: number }
}
