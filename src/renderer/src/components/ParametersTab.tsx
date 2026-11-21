import { useEffect, useMemo, useState } from 'react'
import { resolveModelParameters, type ResolvedParameter } from '@shared/model/evaluate'
import { useModel } from '../store/model'
import { fmt, sliderRange, unitLabel } from '../lib/params'
import { Icon } from './Icon'

function NumberInput({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState(fmt(value, 4))
  useEffect(() => setText(fmt(value, 4)), [value])
  const commit = () => {
    const v = Number(text.replace(',', '.'))
    if (Number.isFinite(v) && text.trim() !== '') onCommit(v)
    else setText(fmt(value, 4))
  }
  return (
    <input
      className="num-input"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        if (e.key === 'Escape') setText(fmt(value, 4))
      }}
    />
  )
}

function ParamRow({ p, overridden }: { p: ResolvedParameter; overridden: boolean }) {
  const setOverride = useModel((s) => s.setOverride)
  const resetOverride = useModel((s) => s.resetOverride)
  const range = sliderRange(p.def, p.value)
  const unit = unitLabel(p.unit)
  const title = [p.def.description, p.scope === 'part' ? `Clave: ${p.key}` : undefined].filter(Boolean).join('\n')
  if (p.derived) {
    return (
      <div className="param-row derived" title={title}>
        <div className="param-head">
          <span className="param-name">{p.name}</span>
          <span className="param-desc">{p.def.description}</span>
          <span className="param-value">
            {fmt(p.value)} <span className="unit">{unit}</span>
          </span>
        </div>
        <div className="param-expr mono">= {p.def.expression}</div>
      </div>
    )
  }
  const clamped = Math.min(range.max, Math.max(range.min, p.value))
  return (
    <div className={`param-row ${overridden ? 'modified' : ''}`} title={title}>
      <div className="param-head">
        <span className="param-name">{p.name}</span>
        <span className="param-desc">{p.def.description}</span>
        {overridden && (
          <button className="icon-btn ghost xs" title={`Restablecer (${fmt(p.def.value)})`} onClick={() => resetOverride(p.key)}>
            <Icon name="reset" size={12} />
          </button>
        )}
      </div>
      <div className="param-controls">
        <input
          type="range"
          min={range.min}
          max={range.max}
          step={range.step}
          value={clamped}
          onChange={(e) => setOverride(p.key, Number(e.target.value))}
        />
        <NumberInput value={p.value} onCommit={(v) => setOverride(p.key, v)} />
        <span className="unit">{unit}</span>
      </div>
    </div>
  )
}

export function ParametersTab() {
  const model = useModel((s) => s.model)
  const overrides = useModel((s) => s.overrides)
  const resetOverrides = useModel((s) => s.resetOverrides)
  const applyDefaults = useModel((s) => s.applyDefaults)
  const res = useMemo(() => (model ? resolveModelParameters(model, overrides) : null), [model, overrides])
  if (!model || !res) return <div className="tab-empty">No hay modelo. Pide uno en el chat o carga un ejemplo.</div>

  const groups: Array<{ id: string; title: string; params: ResolvedParameter[] }> = []
  const modelParams = res.params.filter((p) => p.scope === 'model')
  if (modelParams.length) groups.push({ id: '_model', title: model.kind === 'assembly' ? 'Ensamblaje' : 'Modelo', params: modelParams })
  for (const part of model.parts) {
    const ps = res.params.filter((p) => p.partId === part.id)
    if (ps.length) groups.push({ id: part.id, title: part.name, params: ps })
  }
  const nOverrides = Object.keys(overrides).length

  return (
    <div className="params-tab">
      <div className="tab-actions">
        <button className="btn btn-sm" disabled={!nOverrides} onClick={resetOverrides} title="Volver a los valores por defecto del modelo">
          <Icon name="reset" size={14} /> Restablecer todo
        </button>
        <button className="btn btn-sm btn-primary" disabled={!nOverrides} onClick={applyDefaults} title="Crea una nueva versión con estos valores como valores por defecto">
          <Icon name="check" size={14} /> Aplicar como valores por defecto
        </button>
      </div>
      {res.errors.length > 0 && (
        <div className="inline-error">
          {res.errors.map((e, i) => (
            <div key={i}>{e}</div>
          ))}
        </div>
      )}
      {groups.length === 0 && <div className="tab-empty">Este modelo no tiene parámetros.</div>}
      {groups.map((g) => (
        <section key={g.id} className="param-group">
          <div className="group-title">
            {g.title}
            <span className="muted small">{g.params.length}</span>
          </div>
          {g.params.map((p) => (
            <ParamRow key={p.key} p={p} overridden={overrides[p.key] !== undefined && overrides[p.key] !== p.def.value} />
          ))}
        </section>
      ))}
    </div>
  )
}
