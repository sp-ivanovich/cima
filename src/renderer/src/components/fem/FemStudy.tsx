/**
 * FEM study of the current part (linear static, voxel mesh): material, fixtures and loads picked on the 3D
 * view, mesh preset, solve with progress, and the summary of the results.
 */
import { useEffect, useMemo, useState } from 'react'
import { MATERIALS, matchMaterial } from '@shared/fem/materials'
import { MESH_PRESETS } from '@shared/fem/study'
import type { FemFixture, FemLoad, FemMaterial, FixtureKind, LoadDirection } from '@shared/fem/types'
import { useModel } from '../../store/model'
import { FIXTURE_LABELS, femPart, femParts, isFresh, resolveFaces, useFem, type BcTarget } from '../../store/fem'
import { int, num } from '../../fem/format'
import { Icon } from '../Icon'
import { FEM_COLORS } from './FemViewport'
import { FemResults } from './FemResults'
import { NumField } from './NumField'
import '../../styles/fem.css'

const DIRECTIONS: Array<{ id: LoadDirection; label: string }> = [
  { id: 'normal', label: 'Normal a la cara' },
  { id: '-Z', label: '−Z (abajo)' },
  { id: '+Z', label: '+Z (arriba)' },
  { id: '-X', label: '−X' },
  { id: '+X', label: '+X' },
  { id: '-Y', label: '−Y' },
  { id: '+Y', label: '+Y' },
]

const GROUPS = [...new Set(MATERIALS.map((m) => m.group))]

export function FemStudy() {
  const model = useModel((s) => s.model)
  useModel((s) => s.overrides)
  const build = useModel((s) => s.build.result)
  const setup = useFem((s) => s.setup)
  const picking = useFem((s) => s.picking)
  const status = useFem((s) => s.status)
  const error = useFem((s) => s.error)
  const view = useFem((s) => s.result)
  const plans = useFem((s) => s.plans)
  const fem = useFem.getState()
  const parts = useMemo(() => femParts(), [model, build])
  const part = femPart()

  useEffect(() => {
    fem.ensureSetup()
  }, [part?.mesh])
  useEffect(() => {
    if (part) useFem.getState().requestPlans()
  }, [part?.mesh, plans?.key])

  if (!part || !setup) {
    return (
      <div className="stage-panel fem-study" data-tour="fem-panel">
        <h3>FEM · Cálculo estructural</h3>
        <p className="small muted">{build ? 'El modelo no tiene ninguna pieza sólida que calcular.' : 'Construyendo el modelo…'}</p>
      </div>
    )
  }

  const running = status === 'running'
  const fixturesReady = setup.fixtures.some((f) => resolveFaces(f.faces, part.mesh).ids.length > 0)
  const loadsReady = setup.gravity || setup.loads.some((l) => resolveFaces(l.faces, part.mesh).ids.length > 0 && l.value !== 0)
  const missing = [...setup.fixtures, ...setup.loads].some((b) => resolveFaces(b.faces, part.mesh).missing > 0)
  const blocker = !fixturesReady
    ? 'Añade una fijación y elige sus caras en la vista 3D.'
    : !loadsReady
      ? 'Añade una carga (y elige sus caras) o activa el peso propio.'
      : missing
        ? 'Hay caras que ya no existen en el modelo (marcadas en rojo): vuelve a elegirlas.'
        : null
  const plan = plans?.plans?.[setup.mesh] ?? null
  const fresh = isFresh(view)
  const partInfo = matchMaterial(part.material)

  return (
    <div className="stage-panel fem-study" data-tour="fem-panel">
      <div className="fem-head">
        <h3>FEM · Cálculo estructural</h3>
        <span className="fem-tag" data-tip="Estático lineal, material elástico isótropo, pequeñas deformaciones. Malla de vóxeles." data-tip-pos="bottom-end">
          Estático lineal
        </span>
      </div>
      <p className="small muted fem-intro">
        Fija las caras que están sujetas, aplica las cargas y calcula. Para predimensionar, no para certificar.
      </p>

      {parts.length > 1 && (
        <label className="fem-row">
          <span className="fem-label">Pieza</span>
          <select value={part.partId} onChange={(e) => fem.setPart(e.target.value)} disabled={running}>
            {parts.map((p) => (
              <option key={p.partId} value={p.partId}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}

      {/* 1 · Material */}
      <section className="fem-sec">
        <div className="fem-sec-head">
          <span className="fem-step">1</span> Material
        </div>
        <MaterialEditor material={setup.material} disabled={running} onChange={fem.setMaterial} />
        <div className="small muted">
          {part.material
            ? partInfo.matched
              ? `Según el material de la pieza: «${part.material}».`
              : `La pieza indica «${part.material}», que no está en la biblioteca: revisa los valores.`
            : 'La pieza no indica material: elige uno o escribe sus valores.'}
        </div>
      </section>

      {/* 2 · Fixtures */}
      <section className="fem-sec">
        <div className="fem-sec-head">
          <span className="fem-step">2</span> Fijaciones
          <div className="fem-sec-actions">
            <button className="btn btn-xs" onClick={() => fem.addFixture('fixed')} disabled={running} data-tip="Caras sujetas del todo (atornilladas, soldadas…)">
              <Icon name="plus" size={11} /> Empotramiento
            </button>
            <button className="btn btn-xs ghost" onClick={() => fem.addFixture('sliding')} disabled={running} data-tip="La cara puede deslizar sobre su plano, pero no separarse ni penetrar">
              <Icon name="plus" size={11} /> Deslizante
            </button>
          </div>
        </div>
        {setup.fixtures.length === 0 ? (
          <div className="fem-empty">
            <Icon name="info" size={13} />
            <span>
              Pulsa <strong>Empotramiento</strong> y elige en la vista 3D las caras sujetas de la pieza (por ejemplo, la base atornillada).
            </span>
          </div>
        ) : (
          setup.fixtures.map((f, i) => <FixtureRow key={f.id} f={f} index={i} picking={picking} disabled={running} />)
        )}
      </section>

      {/* 3 · Loads */}
      <section className="fem-sec">
        <div className="fem-sec-head">
          <span className="fem-step">3</span> Cargas
          <div className="fem-sec-actions">
            <button className="btn btn-xs" onClick={() => fem.addLoad('force')} disabled={running} data-tip="Fuerza total en newtons repartida por área">
              <Icon name="plus" size={11} /> Fuerza
            </button>
            <button className="btn btn-xs ghost" onClick={() => fem.addLoad('pressure')} disabled={running} data-tip="Presión en MPa, perpendicular a la cara">
              <Icon name="plus" size={11} /> Presión
            </button>
          </div>
        </div>
        {setup.loads.length === 0 && (
          <div className="fem-empty">
            <Icon name="info" size={13} />
            <span>
              Pulsa <strong>Fuerza</strong> o <strong>Presión</strong> y elige las caras donde actúa.
            </span>
          </div>
        )}
        {setup.loads.map((l, i) => (
          <LoadRow key={l.id} l={l} index={i} picking={picking} disabled={running} />
        ))}
        <label className={`check fem-gravity ${running ? 'disabled' : ''}`}>
          <input type="checkbox" checked={!!setup.gravity} disabled={running} onChange={(e) => fem.setGravity(e.target.checked)} />
          Peso propio (densidad × g, hacia −Z)
        </label>
      </section>

      {/* 4 · Mesh */}
      <section className="fem-sec">
        <div className="fem-sec-head">
          <span className="fem-step">4</span> Malla
        </div>
        <div className="seg fem-seg">
          {MESH_PRESETS.map((p) => (
            <button key={p.id} className={setup.mesh === p.id ? 'on' : ''} onClick={() => fem.setMesh(p.id)} disabled={running}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="small fem-plan">
          {plan ? (
            <>
              <span>
                Elemento ≈ <strong>{num(plan.size, 2)} mm</strong> · <strong>{int(plan.elements)}</strong> elementos
              </span>
              {plan.wall && plan.wallElements !== null && (
                <span className="muted">
                  Pared más fina ≈ {num(plan.wall, 1)} mm · {Math.max(1, Math.round(plan.wallElements))} elementos en el espesor
                </span>
              )}
              {plan.warnings.map((w) => (
                <span key={w} className="warn-text">
                  {w}
                </span>
              ))}
            </>
          ) : plans?.error ? (
            <span className="warn-text">No se pudo preparar la malla: {plans.error}</span>
          ) : (
            <span className="muted">Calculando el tamaño de elemento…</span>
          )}
        </div>
      </section>

      {/* Solve */}
      <div className="fem-solve">
        {running ? (
          <Progress />
        ) : (
          <>
            <button className="btn btn-big btn-primary" onClick={() => void fem.solve()} disabled={!!blocker} data-tip={blocker ?? undefined}>
              <Icon name="play" size={14} /> {view && !fresh ? 'Volver a calcular' : 'Calcular'}
            </button>
            {blocker && <div className="small muted fem-blocker">{blocker}</div>}
          </>
        )}
        {status === 'error' && error && (
          <div className="fem-error">
            <Icon name="error" size={14} />
            <span>{error}</span>
          </div>
        )}
      </div>

      {view && <FemResults />}
    </div>
  )
}

function MaterialEditor({ material, onChange, disabled }: { material: FemMaterial; onChange: (m: FemMaterial) => void; disabled: boolean }) {
  const set = (patch: Partial<FemMaterial>) => {
    const { id: _id, ...rest } = material
    void _id
    onChange({ ...rest, ...patch, name: material.id ? `${material.name} (modificado)` : material.name })
  }
  return (
    <div className="fem-mat">
      <select
        value={material.id ?? 'custom'}
        disabled={disabled}
        onChange={(e) => {
          const m = MATERIALS.find((x) => x.id === e.target.value)
          if (m) onChange({ id: m.id, name: m.name, E: m.E, nu: m.nu, yield: m.yield, density: m.density })
        }}
      >
        {!material.id && <option value="custom">{material.name || 'Personalizado'}</option>}
        {GROUPS.map((g) => (
          <optgroup key={g} label={g}>
            {MATERIALS.filter((m) => m.group === g).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <div className="fem-mat-grid">
        <label data-tip="Módulo de Young">
          <span>E</span>
          <NumField value={material.E} unit="MPa" digits={0} min={1} onChange={(E) => set({ E })} label="Módulo de Young" />
        </label>
        <label data-tip="Coeficiente de Poisson">
          <span>ν</span>
          <NumField value={material.nu} digits={3} min={0} max={0.499} onChange={(nu) => set({ nu })} label="Coeficiente de Poisson" />
        </label>
        <label data-tip="Límite elástico Rp0,2: el coeficiente de seguridad se calcula con él">
          <span>Re</span>
          <NumField value={material.yield} unit="MPa" digits={0} min={1} onChange={(v) => set({ yield: v })} label="Límite elástico" />
        </label>
        <label data-tip="Densidad (para el peso propio)">
          <span>ρ</span>
          <NumField value={material.density} unit="kg/m³" digits={0} min={0} onChange={(density) => set({ density })} label="Densidad" />
        </label>
      </div>
    </div>
  )
}

function useFaceCount(faces: FemFixture['faces']): { found: number; missing: number } {
  useModel((s) => s.build.result)
  const part = femPart()
  if (!part) return { found: 0, missing: faces.length }
  const r = resolveFaces(faces, part.mesh)
  return { found: r.ids.length, missing: r.missing }
}

function facesText(found: number, missing: number): string {
  const a = found === 0 ? 'Sin caras' : `${found} cara${found === 1 ? '' : 's'}`
  return missing ? `${a} · ${missing} no encontrada${missing === 1 ? '' : 's'}` : a
}

function PickButton({ target, picking, disabled, found }: { target: BcTarget; picking: BcTarget | null; disabled: boolean; found: number }) {
  const on = picking?.id === target.id
  return (
    <button
      className={`btn btn-xs ${on ? 'btn-primary' : ''}`}
      disabled={disabled}
      onClick={() => useFem.getState().setPicking(on ? null : target)}
      data-tip={on ? 'Terminar de elegir caras (Esc)' : 'Elegir caras en la vista 3D'}
    >
      <Icon name={on ? 'check' : 'cube'} size={11} /> {on ? 'Listo' : found ? 'Caras' : 'Elegir caras'}
    </button>
  )
}

function FixtureRow({ f, index, picking, disabled }: { f: FemFixture; index: number; picking: BcTarget | null; disabled: boolean }) {
  const { found, missing } = useFaceCount(f.faces)
  const target: BcTarget = { kind: 'fixture', id: f.id }
  const on = picking?.id === f.id
  return (
    <div className={`fem-bc ${on ? 'picking' : ''} ${missing ? 'missing' : ''}`}>
      <span className="fem-bc-swatch" style={{ background: FEM_COLORS[f.kind] }} />
      <div className="fem-bc-main">
        <div className="fem-bc-title">
          <strong>Fijación {index + 1}</strong>
          <select
            className="fem-inline-select"
            value={f.kind}
            disabled={disabled}
            onChange={(e) => useFem.getState().updateFixture(f.id, { kind: e.target.value as FixtureKind })}
          >
            {(Object.keys(FIXTURE_LABELS) as FixtureKind[]).map((k) => (
              <option key={k} value={k}>
                {FIXTURE_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
        <div className={`fem-bc-sub ${missing ? 'warn' : found ? '' : 'muted'}`}>{facesText(found, missing)}</div>
      </div>
      <PickButton target={target} picking={picking} disabled={disabled} found={found} />
      <button className="icon-btn ghost xs" onClick={() => useFem.getState().remove(target)} disabled={disabled} data-tip="Quitar" aria-label="Quitar fijación">
        <Icon name="trash" size={12} />
      </button>
    </div>
  )
}

function LoadRow({ l, index, picking, disabled }: { l: FemLoad; index: number; picking: BcTarget | null; disabled: boolean }) {
  const { found, missing } = useFaceCount(l.faces)
  const target: BcTarget = { kind: 'load', id: l.id }
  const on = picking?.id === l.id
  const update = (patch: Partial<FemLoad>) => useFem.getState().updateLoad(l.id, patch)
  return (
    <div className={`fem-bc ${on ? 'picking' : ''} ${missing ? 'missing' : ''}`}>
      <span className="fem-bc-swatch" style={{ background: FEM_COLORS.load }} />
      <div className="fem-bc-main">
        <div className="fem-bc-title">
          <strong>
            {l.kind === 'force' ? 'Fuerza' : 'Presión'} {index + 1}
          </strong>
          <span className={`fem-bc-sub ${missing ? 'warn' : found ? '' : 'muted'}`}>{facesText(found, missing)}</span>
        </div>
        <div className="fem-load-edit">
          <NumField
            value={l.value}
            unit={l.kind === 'force' ? 'N' : 'MPa'}
            digits={3}
            onChange={(value) => update({ value })}
            label={l.kind === 'force' ? 'Fuerza total' : 'Presión'}
          />
          {l.kind === 'force' ? (
            <select
              className="fem-dir"
              value={l.direction}
              disabled={disabled}
              onChange={(e) => update({ direction: e.target.value as LoadDirection })}
              data-tip="Dirección de la fuerza: normal a la cara (empuja hacia la pieza) o una dirección global"
            >
              {DIRECTIONS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          ) : (
            <span className="small muted">perpendicular, hacia la pieza</span>
          )}
        </div>
      </div>
      <div className="fem-bc-actions">
        <PickButton target={target} picking={picking} disabled={disabled} found={found} />
        <button className="icon-btn ghost xs" onClick={() => useFem.getState().remove(target)} disabled={disabled} data-tip="Quitar" aria-label="Quitar carga">
          <Icon name="trash" size={12} />
        </button>
      </div>
    </div>
  )
}

const PHASES: Record<string, string> = {
  mesh: 'Mallando la pieza en vóxeles…',
  setup: 'Aplicando fijaciones y cargas…',
  solve: 'Resolviendo el sistema…',
  post: 'Calculando tensiones…',
}

function Progress() {
  const progress = useFem((s) => s.progress)
  const startedAt = useFem((s) => s.startedAt)
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 500)
    return () => clearInterval(t)
  }, [])
  const tol = 1e-6
  const frac =
    progress?.phase === 'solve' && progress.residual && progress.residual < 1
      ? Math.min(0.98, Math.max(0.02, Math.log(progress.residual) / Math.log(tol)))
      : progress?.phase === 'post'
        ? 1
        : null
  const elapsed = Math.max(0, (Date.now() - startedAt) / 1000)
  return (
    <div className="fem-progress" role="status">
      <div className="fem-progress-head">
        <div className="spinner sm" />
        <span>{PHASES[progress?.phase ?? 'mesh']}</span>
        <button className="btn btn-xs" onClick={() => useFem.getState().cancel()}>
          <Icon name="stop" size={11} /> Cancelar
        </button>
      </div>
      <div className={`fem-bar ${frac === null ? 'indeterminate' : ''}`}>
        <div style={{ width: frac === null ? undefined : `${frac * 100}%` }} />
      </div>
      <div className="small muted fem-progress-meta">
        {progress?.elements ? `${int(progress.elements)} elementos` : ''}
        {progress?.phase === 'solve' && progress.iteration ? ` · iteración ${int(progress.iteration)} · residuo ${(progress.residual ?? 1).toExponential(1).replace('.', ',')}` : ''}
        {` · ${num(elapsed, 0)} s`}
      </div>
    </div>
  )
}
