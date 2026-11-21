import { useState } from 'react'
import { useModel } from '../store/model'
import { FEATURE_GLYPHS, PALETTE, featureLabel } from '../lib/labels'
import { fmtVolume } from '../lib/params'
import type { FeatureType } from '@shared/model/schema'
import { Icon } from './Icon'

const SOURCE_LABEL = { ai: 'IA', user: 'Edición', example: 'Ejemplo', import: 'Importado' } as const

export function TreeTab() {
  const model = useModel((s) => s.model)
  const result = useModel((s) => s.build.result)
  const selected = useModel((s) => s.selectedInstance)
  const select = useModel((s) => s.select)
  const toggleSuppress = useModel((s) => s.toggleSuppress)
  const versions = useModel((s) => s.versions)
  const currentVersionId = useModel((s) => s.currentVersionId)
  const restore = useModel((s) => s.restoreVersion)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  if (!model) return <div className="tab-empty">No hay modelo.</div>

  const placements = result?.placements ?? []
  return (
    <div className="tree-tab">
      <div className="tree-root">
        <Icon name="cube" /> <strong>{model.name}</strong>
        <span className="muted small">{model.kind === 'assembly' ? 'Ensamblaje' : 'Pieza'}</span>
      </div>
      {model.parts.map((part, pi) => {
        const built = result?.parts.find((p) => p.partId === part.id)
        const open = !collapsed[part.id]
        const firstInstance = placements.find((p) => p.partId === part.id)?.instanceId
        const isSel = placements.some((p) => p.partId === part.id && p.instanceId === selected)
        return (
          <div key={part.id} className="tree-part">
            <div className={`tree-part-head ${isSel ? 'selected' : ''}`}>
              <button className="icon-btn ghost xs" onClick={() => setCollapsed({ ...collapsed, [part.id]: open })}>
                <Icon name={open ? 'chevronDown' : 'chevron'} size={12} />
              </button>
              <span className="swatch" style={{ background: part.color ?? PALETTE[pi % PALETTE.length] }} />
              <button className="tree-part-name" onClick={() => select(firstInstance ?? null)}>
                {part.name}
              </button>
              <span className="muted small" title="Volumen">
                {fmtVolume(built?.volume)}
              </span>
            </div>
            {part.material && <div className="tree-sub muted small">Material: {part.material}</div>}
            {open && (
              <ul className="feature-list">
                {part.features.map((f) => {
                  const st = built?.features.find((x) => x.id === f.id)
                  const status = f.suppressed ? 'suppressed' : (st?.status ?? 'pending')
                  return (
                    <li key={f.id} className={`feature status-${status}`} title={st?.message ?? ''}>
                      <span className="feat-glyph">{FEATURE_GLYPHS[f.type as FeatureType] ?? '•'}</span>
                      <div className="feat-main">
                        <div className="feat-name">
                          {f.name ?? f.id} <span className="muted small">{featureLabel(f.type)}</span>
                        </div>
                        {status === 'error' && st?.message && <div className="feat-error">{st.message}</div>}
                      </div>
                      <span className={`feat-status st-${status}`} title={status}>
                        {status === 'ok' ? <Icon name="check" size={13} /> : status === 'error' ? <Icon name="error" size={13} /> : status === 'suppressed' ? 'desact.' : status === 'skipped' ? 'omitida' : '…'}
                      </span>
                      <button
                        className="icon-btn ghost xs"
                        title={f.suppressed ? 'Activar operación' : 'Desactivar operación'}
                        onClick={() => toggleSuppress(part.id, f.id)}
                      >
                        <Icon name={f.suppressed ? 'eyeOff' : 'eye'} size={13} />
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )
      })}

      {model.kind === 'assembly' && (
        <section className="tree-section">
          <div className="group-title">Instancias</div>
          <ul className="instance-list">
            {(model.instances ?? []).map((inst) => {
              const part = model.parts.find((p) => p.id === inst.part)
              return (
                <li key={inst.id}>
                  <button className={`instance ${selected === inst.id ? 'selected' : ''}`} onClick={() => select(selected === inst.id ? null : inst.id)}>
                    <span className="swatch" style={{ background: inst.color ?? part?.color ?? '#8fa3b8' }} />
                    <span>{inst.name ?? inst.id}</span>
                    <span className="muted small">{part?.name ?? inst.part}</span>
                    {inst.fixed && <span className="tag">fija</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {versions.length > 0 && (
        <section className="tree-section">
          <div className="group-title">Historial de versiones</div>
          <ul className="version-list">
            {[...versions].reverse().map((v) => {
              const n = versions.indexOf(v) + 1
              return (
                <li key={v.id} className={v.id === currentVersionId ? 'current' : ''}>
                  <div>
                    <strong>Versión {n}</strong> <span className="tag">{SOURCE_LABEL[v.source]}</span>
                    <div className="muted small ellipsis" title={v.prompt}>
                      {new Date(v.createdAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })} · {v.prompt ?? v.model.name}
                    </div>
                  </div>
                  <button className="btn btn-sm ghost" disabled={v.id === currentVersionId} onClick={() => restore(v.id)}>
                    {v.id === currentVersionId ? 'Actual' : 'Restaurar'}
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}
