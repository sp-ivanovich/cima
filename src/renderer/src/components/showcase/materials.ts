/**
 * Line-art materials of the showcase (custom shaders, colours given in sRGB and written as is):
 * - fill: the mesh painted with the background colour plus a fresnel rim, so B-rep edges behind it are hidden
 *   and curved silhouettes still read;
 * - edge: B-rep edges and silhouettes, with an accent-coloured "pen tip" while they draw on.
 * Both share the reveal field (linear or angular sweep), the global alpha and an optional radial deformation of
 * one step of a revolved part (used to animate a diameter). Output is premultiplied alpha.
 */
import * as THREE from 'three'

/** Background of the stages; keep in sync with --sc-bg in styles/showcase.css. */
export const STAGE_BG = '#0b0c0e'

export interface Palette {
  bg: THREE.Vector3
  line: THREE.Vector3
  rim: THREE.Vector3
  accent: THREE.Vector3
  refLine: THREE.Vector3
  refTint: THREE.Vector3
  /** CSS colours for the 2D overlays. */
  css: { accent: string; accentText: string; text: string; dim: string; faint: string; bg: string }
}

export function srgb(hex: string, out = new THREE.Vector3()): THREE.Vector3 {
  let h = hex.trim().replace('#', '')
  if (h.length === 3) h = h.replace(/./g, (c) => c + c)
  const n = /^[0-9a-f]{6}$/i.test(h) ? parseInt(h, 16) : 0xffffff
  return out.set(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}

function cssVar(name: string, fallback: string): string {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    return /^#[0-9a-f]{3,6}$/i.test(v) ? v : fallback
  } catch {
    return fallback
  }
}

/** Palette with the app accent (CSS --accent / --accent-3). */
export function makePalette(): Palette {
  const accent = cssVar('--accent', '#4c8dff')
  const accentText = cssVar('--accent-3', '#9cc0ff')
  return {
    bg: srgb(STAGE_BG),
    line: srgb('#e9ecf0'),
    rim: srgb('#a9b6c8'),
    accent: srgb(accent),
    refLine: srgb('#7b8491'),
    refTint: srgb('#8f9bb0'),
    css: { accent, accentText, text: '#e6e8eb', dim: '#8a9099', faint: '#5d636c', bg: STAGE_BG },
  }
}

export interface RevealUniforms {
  [k: string]: THREE.IUniform
  /** Reveal threshold: fragments whose field value is above it are not drawn (>= 1 + uTip: all drawn). */
  uProgress: THREE.IUniform<number>
  /** 0 none, 1 linear along uFieldD, 2 angular around the Z axis through uFieldO. */
  uFieldMode: THREE.IUniform<number>
  uFieldO: THREE.IUniform<THREE.Vector3>
  uFieldD: THREE.IUniform<THREE.Vector3>
  /** Linear: [min, max] along uFieldD. Angular: [start angle (rad), height of the z ramp]. */
  uFieldR: THREE.IUniform<THREE.Vector2>
  uTip: THREE.IUniform<number>
  uAlpha: THREE.IUniform<number>
  /** zMax, rMax, scale, enabled (part coordinates): xy of the points with z <= zMax and r <= rMax are scaled. */
  uDeform: THREE.IUniform<THREE.Vector4>
  /** Highlight (accent) of the deformed region. */
  uHi: THREE.IUniform<number>
  uAccent: THREE.IUniform<THREE.Vector3>
}

export function revealUniforms(p: Palette): RevealUniforms {
  return {
    uProgress: { value: 2 },
    uFieldMode: { value: 0 },
    uFieldO: { value: new THREE.Vector3() },
    uFieldD: { value: new THREE.Vector3(0, 0, 1) },
    uFieldR: { value: new THREE.Vector2(0, 1) },
    uTip: { value: 0.07 },
    uAlpha: { value: 1 },
    uDeform: { value: new THREE.Vector4(0, 0, 1, 0) },
    uHi: { value: 0 },
    uAccent: { value: p.accent.clone() },
  }
}

const DEFORM = /* glsl */ `
uniform vec4 uDeform;
float inDeform(vec3 p) {
  return (uDeform.w > 0.5 && p.z <= uDeform.x + 0.01 && length(p.xy) <= uDeform.y + 0.01) ? 1.0 : 0.0;
}
vec3 deform(vec3 p) {
  if (inDeform(p) > 0.5) p.xy *= uDeform.z;
  return p;
}`

const FIELD = /* glsl */ `
uniform float uProgress;
uniform int uFieldMode;
uniform vec3 uFieldO;
uniform vec3 uFieldD;
uniform vec2 uFieldR;
float field(vec3 p) {
  if (uFieldMode == 1) return (dot(p - uFieldO, uFieldD) - uFieldR.x) / max(uFieldR.y - uFieldR.x, 1e-4);
  if (uFieldMode == 2) {
    vec2 d = p.xy - uFieldO.xy;
    float a = atan(d.y, d.x);
    float zt = clamp((p.z - uFieldO.z) / max(uFieldR.y, 1e-4), 0.0, 1.0);
    return fract((a - uFieldR.x) / 6.28318530718) * 0.9 + 0.1 * zt;
  }
  return 0.0;
}`

const FILL_VERT = /* glsl */ `
${DEFORM}
varying vec3 vWorld;
varying vec3 vN;
varying float vHi;
void main() {
  vHi = inDeform(position);
  vec4 w = modelMatrix * vec4(deform(position), 1.0);
  vWorld = w.xyz;
  vN = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`

const FILL_FRAG = /* glsl */ `
${FIELD}
uniform vec3 uBg;
uniform vec3 uRimColor;
uniform float uRim;
uniform vec3 uTint;
uniform float uTintAmt;
uniform float uBody;
uniform float uAlpha;
uniform vec3 uAccent;
uniform float uHi;
varying vec3 vWorld;
varying vec3 vN;
varying float vHi;
void main() {
  if (field(vWorld) > uProgress) discard;
  vec3 n = normalize(vN);
  float f = 1.0 - abs(n.z);
  float rim = pow(f, 2.2) * uRim;
  vec3 col = mix(mix(uBg, uTint, uTintAmt), uRimColor, rim);
  col = mix(col, uAccent, vHi * uHi * (0.06 + 0.7 * rim));
  float a = uAlpha * uBody;
  gl_FragColor = vec4(col * a, a);
}`

const EDGE_VERT = /* glsl */ `
${DEFORM}
varying vec3 vWorld;
varying float vHi;
void main() {
  vHi = inDeform(position);
  vec4 w = modelMatrix * vec4(deform(position), 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`

const EDGE_FRAG = /* glsl */ `
${FIELD}
uniform vec3 uColor;
uniform vec3 uAccent;
uniform float uAlpha;
uniform float uLine;
uniform float uHi;
uniform float uTip;
varying vec3 vWorld;
varying float vHi;
void main() {
  float r = field(vWorld);
  if (r > uProgress) discard;
  float tip = 1.0 - smoothstep(0.0, uTip, uProgress - r);
  vec3 c = mix(uColor, uAccent, max(tip, vHi * uHi));
  float a = uAlpha * uLine;
  gl_FragColor = vec4(c * a, a);
}`

function premultiplied(m: THREE.ShaderMaterial): THREE.ShaderMaterial {
  m.blending = THREE.CustomBlending
  m.blendEquation = THREE.AddEquation
  m.blendSrc = THREE.OneFactor
  m.blendDst = THREE.OneMinusSrcAlphaFactor
  m.blendSrcAlpha = THREE.OneFactor
  m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor
  return m
}

export function fillMaterial(
  U: RevealUniforms,
  p: Palette,
  o: { rim?: number; tint?: THREE.Vector3; tintAmt?: number; body?: number; translucent?: boolean } = {},
): THREE.ShaderMaterial {
  const m = new THREE.ShaderMaterial({
    vertexShader: FILL_VERT,
    fragmentShader: FILL_FRAG,
    uniforms: {
      ...U,
      uBg: { value: p.bg.clone() },
      uRimColor: { value: p.rim.clone() },
      uRim: { value: o.rim ?? 0.24 },
      uTint: { value: (o.tint ?? p.bg).clone() },
      uTintAmt: { value: o.tintAmt ?? 0 },
      uBody: { value: o.body ?? 1 },
    },
    side: THREE.DoubleSide,
    // Opaque bodies stay in the opaque pass (drawn first, write depth); translucent ones are drawn after their edges.
    transparent: !!o.translucent,
    depthWrite: !o.translucent,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })
  return premultiplied(m)
}

export function edgeMaterial(U: RevealUniforms, p: Palette, o: { color?: THREE.Vector3; alpha?: number; depthWrite?: boolean } = {}): THREE.ShaderMaterial {
  const m = new THREE.ShaderMaterial({
    vertexShader: EDGE_VERT,
    fragmentShader: EDGE_FRAG,
    uniforms: {
      ...U,
      uColor: { value: (o.color ?? p.line).clone() },
      uLine: { value: o.alpha ?? 0.95 },
    },
    transparent: true,
    depthWrite: !!o.depthWrite,
    depthTest: true,
  })
  return premultiplied(m)
}
