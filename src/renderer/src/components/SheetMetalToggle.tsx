/**
 * "Chapa" chip of the assistant composer: turns sheet-metal mode on and confirms the Aerospace Sheet Metal
 * table and standard (thickness and bend radii) the AI must use.
 */
import { useEffect, useRef, useState } from 'react'
import { useCatia } from '../store/catia'
import { sheetMetalChoice, useSheetMetal } from '../store/sheetMetal'
import { Icon } from './Icon'
import '../styles/sheet-metal.css'

const fmt = (n: number) => String(n).replace('.', ',')

export function SheetMetalToggle() {
  const enabled = useSheetMetal((s) => s.enabled)
  const catalog = useSheetMetal((s) => s.catalog)
  const loading = useSheetMetal((s) => s.loading)
  const table = useSheetMetal((s) => s.table)
  const standard = useSheetMetal((s) => s.standard)
  const { load, setEnabled, choose } = useSheetMetal.getState()
  const program = useCatia((s) => s.status?.program ?? null)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const choice = enabled && catalog ? sheetMetalChoice() : null

  // Tables of the program as soon as it is known (and again when it changes).
  useEffect(() => {
    if (program && (!catalog || !catalog.dir.includes(program))) void load(program)
  }, [program, catalog, load])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const t = catalog?.tables.find((x) => x.name === table) ?? null
  const rows = t?.rows.filter((r) => r.valid) ?? []
  const cancelled = (t?.rows.length ?? 0) - rows.length

  return (
    <div className="sm-toggle" ref={ref}>
      <button
        className={`sm-chip ${enabled ? 'on' : ''}`}
        onClick={() => setOpen(!open)}
        data-tip={enabled && choice ? `Chapa: ${choice.standard} · e ${fmt(choice.thickness)} mm · R ${fmt(choice.defaultBendRadius)} mm` : 'Modo chapa (Aerospace Sheet Metal)'}
        data-tip-pos="top"
        aria-expanded={open}
      >
        <Icon name="layers" size={13} />
        <span>{enabled && choice ? `Chapa ${fmt(choice.thickness)}` : 'Chapa'}</span>
      </button>
      {open && (
        <div className="sm-pop" role="dialog" aria-label="Modo chapa">
          <label className="sm-switch">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            <span>
              <strong>Piezas de chapa</strong>
              <span className="muted small">Todas las piezas nuevas con el espesor y los radios de la tabla elegida.</span>
            </span>
          </label>
          {!program ? (
            <p className="small muted">Conecta CATIA para leer las tablas de chapa de tu programa.</p>
          ) : loading ? (
            <p className="small muted">
              <span className="spinner sm" /> Leyendo tablas de {program}…
            </p>
          ) : !catalog?.tables.length ? (
            <p className="small warn-text wrap-anywhere">{catalog?.error ?? 'Sin tablas de chapa.'}</p>
          ) : (
            <>
              <div className="sm-row">
                <label className="small muted">Tabla</label>
                <select
                  value={t?.name ?? ''}
                  onChange={(e) => {
                    const nt = catalog.tables.find((x) => x.name === e.target.value)
                    const first = nt?.rows.find((r) => r.valid)
                    if (nt && first) choose(nt.name, first.standard)
                  }}
                >
                  {catalog.tables.map((x) => (
                    <option key={x.name} value={x.name}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm-list" role="listbox" aria-label="Estándar de chapa">
                <div className="sm-head small muted">
                  <span>Estándar</span>
                  <span>Espesor</span>
                  <span>R mín.</span>
                  <span>R def.</span>
                </div>
                {rows.map((r) => (
                  <button
                    key={r.standard}
                    role="option"
                    aria-selected={r.standard === standard}
                    className={`sm-item ${r.standard === standard ? 'sel' : ''}`}
                    onClick={() => t && choose(t.name, r.standard)}
                  >
                    <span className="mono">{r.standard}</span>
                    <span>{fmt(r.thickness)}</span>
                    <span>{fmt(r.minBendRadius)}</span>
                    <span>{fmt(r.defaultBendRadius)}</span>
                  </button>
                ))}
              </div>
              <p className="small muted">
                {cancelled > 0 ? `${cancelled} estándar${cancelled === 1 ? '' : 'es'} ANULADO${cancelled === 1 ? '' : 'S'} oculto${cancelled === 1 ? '' : 's'}. ` : ''}
                <span className="wrap-anywhere">{catalog.dir}</span>
              </p>
              <button
                className="btn btn-sm btn-primary"
                disabled={!standard}
                onClick={() => {
                  setEnabled(true)
                  setOpen(false)
                }}
              >
                <Icon name="check" size={13} /> Usar {standard ?? ''}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
