/** Summary of the FEM results: verdict, extremes, reactions, mesh and solve data, display options. */
import { useMemo } from 'react'
import { pointTriangleDist2 } from '@shared/fem/bc'
import { triangleFaces } from '@shared/fem/geometry'
import type { FemStudySetup, Vec3 } from '@shared/fem/types'
import type { PartMesh } from '../../kernel/protocol'
import { useModel } from '../../store/model'
import { femPart, isFresh, resolveFaces, useFem, type FemField } from '../../store/fem'
import { autoFactor, FIELD_LABELS, verdict } from '../../fem/display'
import { duration, int, num, sig } from '../../fem/format'
import { Icon } from '../Icon'

const VERDICT = {
  ok: { icon: 'check', text: 'Aguanta con margen' },
  tight: { icon: 'warn', text: 'Margen escaso' },
  fail: { icon: 'error', text: 'Supera el límite elástico' },
}

/** Boundary condition whose faces are nearest to a point (to say where the maximum is). */
function nearBoundary(mesh: PartMesh, setup: FemStudySetup, p: Vec3): string | null {
  const V = mesh.vertices
  const T = mesh.triangles
  const faces = triangleFaces(mesh)
  let best = Infinity
  let face = -1
  for (let t = 0; t < faces.length; t++) {
    const a = 3 * T[3 * t]!, b = 3 * T[3 * t + 1]!, c = 3 * T[3 * t + 2]!
    const d = pointTriangleDist2(p[0], p[1], p[2], V[a]!, V[a + 1]!, V[a + 2]!, V[b]!, V[b + 1]!, V[b + 2]!, V[c]!, V[c + 1]!, V[c + 2]!)
    if (d < best) {
      best = d
      face = faces[t]!
    }
  }
  if (face < 0) return null
  const fi = setup.fixtures.findIndex((f) => resolveFaces(f.faces, mesh).ids.includes(face))
  if (fi >= 0) return `junto a la fijación ${fi + 1}`
  const li = setup.loads.findIndex((l) => resolveFaces(l.faces, mesh).ids.includes(face))
  if (li >= 0) return `en la cara de la carga ${li + 1}`
  return null
}

const xyz = (p: Vec3) => `(${num(p[0], 1)}; ${num(p[1], 1)}; ${num(p[2], 1)}) mm`

export function FemResults() {
  const view = useFem((s) => s.result)
  const setup = useFem((s) => s.setup)
  const field = useFem((s) => s.field)
  const deformed = useFem((s) => s.deformed)
  const scaleMul = useFem((s) => s.scaleMul)
  const picking = useFem((s) => s.picking)
  useModel((s) => s.model)
  useModel((s) => s.overrides)
  useModel((s) => s.build.result)
  const fresh = isFresh(view)
  const part = femPart()
  const where = useMemo(
    () => (view && setup && part && fresh ? nearBoundary(part.mesh, setup, view.result.maxVonMises.at) : null),
    // Only when the result changes.
    [view, fresh],
  )
  if (!view) return null
  const r = view.result
  const v = verdict(r.minSafetyFactor)
  const total = Math.hypot(...r.applied)
  const reaction = Math.hypot(...r.reaction)
  const auto = autoFactor(r)
  const fem = useFem.getState()

  return (
    <section className={`fem-results ${fresh ? '' : 'stale'}`} aria-label="Resultados">
      <div className="fem-sec-head">
        <Icon name="sparkle" size={13} /> Resultados
        {!fresh && <span className="fem-stale-tag">desactualizados</span>}
      </div>

      <div className={`fem-verdict ${v}`}>
        <Icon name={VERDICT[v].icon} size={16} />
        <div>
          <div className="fem-verdict-main">
            Coeficiente de seguridad mínimo <strong>{Number.isFinite(r.minSafetyFactor) ? num(r.minSafetyFactor, 2) : '—'}</strong>
          </div>
          <div className="small">
            {VERDICT[v].text} · límite elástico {num(view.material.yield, 0)} MPa ({view.material.name})
          </div>
        </div>
      </div>

      <dl className="fem-kv">
        <dt>Von Mises máx.</dt>
        <dd>
          <strong>{sig(r.maxVonMises.value, 3)} MPa</strong>
          <span className="muted small">
            {where ? `${where} · ` : ''}
            {xyz(r.maxVonMises.at)}
          </span>
        </dd>
        <dt>Desplazamiento máx.</dt>
        <dd>
          <strong>{sig(r.maxDisplacement.value, 3)} mm</strong>
          <span className="muted small">{xyz(r.maxDisplacement.at)}</span>
        </dd>
        <dt>Reacciones</dt>
        <dd>
          <strong>{sig(reaction, 4)} N</strong>
          <span className="muted small">
            carga aplicada {sig(total, 4)} N
            {total > 0 ? ` · equilibrio ${r.equilibriumError < 1e-4 ? '< 0,01' : num(r.equilibriumError * 100, 2)} %` : ''}
          </span>
        </dd>
        <dt>Malla</dt>
        <dd>
          <strong>{int(r.elements)} elementos</strong>
          <span className="muted small">
            {num(Math.cbrt(r.grid.h[0] * r.grid.h[1] * r.grid.h[2]), 2)} mm · {int(r.dofs)} grados de libertad
          </span>
        </dd>
        <dt>Cálculo</dt>
        <dd>
          <strong>{duration(r.timings.totalMs)}</strong>
          <span className="muted small">
            {int(r.iterations)} iteraciones{r.converged ? '' : ' (sin converger)'}
          </span>
        </dd>
      </dl>

      {fresh && (
        <div className="fem-display">
          <div className="seg fem-seg" role="tablist" aria-label="Mapa de resultados">
            {(Object.keys(FIELD_LABELS) as FemField[]).map((f) => (
              <button key={f} className={field === f ? 'on' : ''} onClick={() => fem.setField(f)} disabled={!!picking}>
                {FIELD_LABELS[f].label}
              </button>
            ))}
          </div>
          <div className="fem-deform">
            <label className="check">
              <input type="checkbox" checked={deformed} onChange={(e) => fem.setDeformed(e.target.checked)} />
              Deformada
            </label>
            <input
              type="range"
              min={-2}
              max={2}
              step={0.05}
              value={Math.log2(scaleMul)}
              disabled={!deformed || auto === 0}
              onChange={(e) => fem.setScaleMul(2 ** Number(e.target.value))}
              style={{ ['--pct' as string]: `${((Math.log2(scaleMul) + 2) / 4) * 100}%` }}
              aria-label="Exageración de la deformada"
            />
            <span className="mono small fem-scale">×{auto > 0 ? sig(auto * scaleMul, 2) : '—'}</span>
            {scaleMul !== 1 && (
              <button className="icon-btn ghost xs" onClick={() => fem.setScaleMul(1)} data-tip="Escala automática" aria-label="Escala automática">
                <Icon name="reset" size={11} />
              </button>
            )}
          </div>
        </div>
      )}

      {r.warnings.length > 0 && (
        <ul className="fem-warnings">
          {r.warnings.map((w) => (
            <li key={w}>
              <Icon name="warn" size={12} /> {w}
            </li>
          ))}
        </ul>
      )}
      <p className="small muted fem-note">
        Cálculo lineal con malla de vóxeles: las tensiones junto a aristas vivas, redondeos y apoyos son aproximadas. Úsalo para predimensionar, no para
        certificar.
      </p>
    </section>
  )
}
