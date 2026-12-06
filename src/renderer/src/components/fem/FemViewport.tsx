/**
 * FEM on the 3D view: drives the viewer's FEM layer from the FEM store (part alone, face picking, coloured
 * boundary conditions, load arrows, result maps and deformed shape) and draws the overlays (picking banner,
 * legend, stale results). Active only in the FEM stage once it is unlocked; leaving it restores the viewer.
 */
import { useEffect, useMemo, type RefObject } from 'react'
import type { Viewer } from '../../viewer/Viewer'
import { useModel } from '../../store/model'
import { stageStatus, useWorkflow } from '../../store/workflow'
import { faceIndex, femPart, isFresh, resolveFaces, useFem } from '../../store/fem'
import { loadArrows } from '../../fem/arrows'
import { autoFactor, fieldDisplay, FIELD_LABELS, verdict } from '../../fem/display'
import { scaleGradient, SAFETY_MAX, ticks } from '../../fem/colormap'
import { num, sig } from '../../fem/format'
import { Icon } from '../Icon'

/** Colours of the boundary conditions on the 3D view (also used by the panel). */
export const FEM_COLORS = { fixed: '#22c39a', sliding: '#4fb0ff', load: '#ff8a3d', missing: '#ef5350' }

/** The FEM layer is shown: FEM stage, unlocked, with a model. */
export function useFemActive(): boolean {
  const stage = useWorkflow((s) => s.stage)
  useWorkflow((s) => s.dfm)
  useWorkflow((s) => s.femWithoutDfm)
  const model = useModel((s) => s.model)
  useModel((s) => s.overrides)
  useModel((s) => s.build.result)
  return stage === 'fem' && !!model && stageStatus().fem !== 'locked'
}

export function useFemViewer(viewerRef: RefObject<Viewer | null>): boolean {
  const active = useFemActive()
  const model = useModel((s) => s.model)
  useModel((s) => s.build.result)
  const setup = useFem((s) => s.setup)
  const picking = useFem((s) => s.picking)
  const view = useFem((s) => s.result)
  const status = useFem((s) => s.status)
  const field = useFem((s) => s.field)
  const deformed = useFem((s) => s.deformed)
  const scaleMul = useFem((s) => s.scaleMul)
  const part = active ? femPart() : null
  const mesh = part?.mesh ?? null
  const color = model?.parts.find((p) => p.id === part?.partId)?.color
  const showResult = !!mesh && isFresh(view) && !picking && status !== 'running'

  useEffect(() => {
    if (active) useFem.getState().ensureSetup()
  }, [active, mesh])

  // Part alone in the view (or the normal model again).
  useEffect(() => {
    viewerRef.current?.setFemPart(mesh, { fit: true, color })
  }, [viewerRef, mesh, color])
  useEffect(() => () => viewerRef.current?.setFemPart(null), [viewerRef])

  // Face picking.
  useEffect(() => {
    const v = viewerRef.current
    if (!v) return
    v.onFemPick = (faceId) => useFem.getState().toggleFace(faceId)
    v.setFemPicking(!!picking && !!mesh)
  }, [viewerRef, picking, mesh])
  useEffect(() => {
    if (!picking) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') useFem.getState().setPicking(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [picking])

  // Boundary conditions: tinted faces (set-up) and load arrows.
  useEffect(() => {
    const v = viewerRef.current
    if (!v || !mesh) return
    if (!setup) {
      v.setFemFaces([])
      v.setFemArrows([], 0)
      return
    }
    const idx = faceIndex(mesh)
    const sets: Array<{ faceIds: number[]; color: string; opacity?: number }> = []
    if (!showResult) {
      for (const f of setup.fixtures) {
        const active = picking?.kind === 'fixture' && picking.id === f.id
        sets.push({ faceIds: resolveFaces(f.faces, mesh).ids, color: FEM_COLORS[f.kind], opacity: active ? 0.78 : picking ? 0.4 : 0.62 })
      }
      for (const l of setup.loads) {
        const active = picking?.kind === 'load' && picking.id === l.id
        sets.push({ faceIds: resolveFaces(l.faces, mesh).ids, color: FEM_COLORS.load, opacity: active ? 0.78 : picking ? 0.4 : 0.62 })
      }
    }
    v.setFemFaces(sets)
    const arrows = setup.loads.flatMap((l) =>
      loadArrows(mesh, resolveFaces(l.faces, mesh).ids, l.kind, l.direction, l.kind === 'pressure' ? 12 : 9, idx.flip).map((a) => ({
        ...a,
        color: FEM_COLORS.load,
      })),
    )
    v.setFemArrows(arrows, idx.size * (showResult ? 0.07 : 0.1))
  }, [viewerRef, mesh, setup, picking, showResult])

  // Results: colour map, deformed shape and the marker of the extreme value.
  const display = useMemo(
    () => (showResult && view && mesh ? fieldDisplay(view.result, view.material.yield, field, mesh.vertices.length / 3, deformed, scaleMul) : null),
    [showResult, view, mesh, field, deformed, scaleMul],
  )
  useEffect(() => {
    const v = viewerRef.current
    if (!v || !mesh) return
    if (!display) {
      v.setFemResult(null)
      v.setFemMarkers(null)
      return
    }
    v.setFemResult({ values: display.values, scale: display.scale, disp: display.disp, edgeDisp: display.edgeDisp, factor: display.factor })
    v.setFemMarkers(display.marker ? [{ at: display.marker.at, text: display.marker.text, tone: 'max' }] : null)
  }, [viewerRef, mesh, display])

  return active
}

/** Overlays of the FEM layer on the viewport: picking banner, legend, deformation and stale notice. */
export function FemViewportOverlay() {
  const setup = useFem((s) => s.setup)
  const picking = useFem((s) => s.picking)
  const view = useFem((s) => s.result)
  const status = useFem((s) => s.status)
  const field = useFem((s) => s.field)
  const deformed = useFem((s) => s.deformed)
  const scaleMul = useFem((s) => s.scaleMul)
  useModel((s) => s.model)
  useModel((s) => s.overrides)
  useModel((s) => s.build.result)
  const fresh = isFresh(view)
  const showResult = fresh && !picking && status !== 'running'

  if (picking && setup) {
    const list = picking.kind === 'fixture' ? setup.fixtures : setup.loads
    const i = list.findIndex((x) => x.id === picking.id)
    const item = list[i]
    const n = item ? item.faces.length : 0
    return (
      <div className="fem-pick-banner" role="status">
        <span className="fem-pick-dot" style={{ background: picking.kind === 'load' ? FEM_COLORS.load : FEM_COLORS[(item as { kind?: 'fixed' | 'sliding' })?.kind ?? 'fixed'] }} />
        <div>
          <strong>
            {picking.kind === 'fixture' ? 'Fijación' : 'Carga'} {i + 1}
          </strong>
          <span className="muted"> · pulsa las caras de la pieza para añadirlas o quitarlas</span>
          <div className="small muted">{n === 0 ? 'Ninguna cara elegida todavía' : `${n} cara${n === 1 ? '' : 's'} elegida${n === 1 ? '' : 's'}`}</div>
        </div>
        <button className="btn btn-sm btn-primary" onClick={() => useFem.getState().setPicking(null)}>
          <Icon name="check" size={12} /> Listo
        </button>
      </div>
    )
  }

  if (view && !fresh && status !== 'running') {
    return (
      <div className="fem-stale-chip" role="status">
        <Icon name="warn" size={13} /> Resultados desactualizados: el modelo o el estudio han cambiado. Vuelve a calcular.
      </div>
    )
  }

  if (!showResult || !view) return null
  const r = view.result
  const meta = FIELD_LABELS[field]
  const isSafety = field === 'safety'
  const min = 0
  const max = field === 'vonMises' ? r.maxVonMises.value : field === 'displacement' ? r.maxDisplacement.value : SAFETY_MAX
  const tickValues = isSafety ? [0, 1, 1.5, 2, SAFETY_MAX] : ticks(min, max, 6)
  const auto = autoFactor(r)
  const v = verdict(r.minSafetyFactor)
  return (
    <div className="fem-legend" aria-label={`Leyenda: ${meta.title}`}>
      <div className="fem-legend-title">
        {meta.title}
        {meta.unit && <span className="muted"> ({meta.unit})</span>}
      </div>
      <div className="fem-legend-body">
        <div className="fem-legend-bar" style={{ background: scaleGradient(isSafety ? 'safety' : 'rainbow') }} />
        <div className="fem-legend-ticks">
          {tickValues.map((t) => (
            <span key={t} style={{ bottom: `${((t - min) / Math.max(max - min, 1e-12)) * 100}%` }}>
              {isSafety ? (t >= SAFETY_MAX ? `≥ ${num(t)}` : num(t, 1)) : sig(t, 3)}
            </span>
          ))}
        </div>
      </div>
      <div className="fem-legend-foot small">
        {isSafety ? (
          <span className={`fem-verdict-text ${v}`}>Mínimo {num(r.minSafetyFactor, 2)}</span>
        ) : (
          <span className="muted">
            Mín. {sig(min, 3)} · Máx. {sig(max, 3)}
          </span>
        )}
        {deformed && auto > 0 && <span className="muted">Deformada ×{sig(auto * scaleMul, 2)}</span>}
      </div>
    </div>
  )
}
