/**
 * Ajustes › CATIA › PowerCopies de chapa: the CATPart that holds the user's PowerCopies and, for the "web + flange"
 * PowerCopy, its name and the names of its inputs and published parameters (as in the PowerCopy definition), plus
 * the two orientation switches that settle the material side after the first test in CATIA.
 */
import { useEffect, useState } from 'react'
import type { WebFlangePowerCopy } from '@shared/catia/types'
import { DEFAULT_WEB_FLANGE_POWERCOPY, WEB_FLANGE_INPUTS, WEB_FLANGE_INPUT_LABELS } from '@shared/catia/sheet-metal'
import { useSettings } from '../store/settings'
import { toast } from '../store/ui'
import { cima } from '../lib/bridge'
import { errorText } from '../lib/labels'
import { Icon } from './Icon'
import '../styles/sheet-metal.css'

/** Text field saved when it loses focus or with Enter (every keystroke would rewrite the settings file). */
function NameField({ value, onCommit, placeholder, label }: { value: string; onCommit: (v: string) => void; placeholder?: string; label: string }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const commit = () => {
    if (text.trim() !== value) onCommit(text.trim())
  }
  return (
    <input
      type="text"
      value={text}
      spellCheck={false}
      placeholder={placeholder}
      aria-label={label}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
      }}
    />
  )
}

const PARAMS: Array<{ key: 'heightParam' | 'angleParam' | 'radiusParam'; label: string }> = [
  { key: 'heightParam', label: 'Altura del ala' },
  { key: 'angleParam', label: 'Ángulo del ala' },
  { key: 'radiusParam', label: 'Radio de plegado' },
]

export function PowerCopySettings() {
  const pc = useSettings((s) => s.settings.catia.powerCopies)
  const update = useSettings((s) => s.update)
  const w = pc.webFlange
  const set = (patch: Partial<WebFlangePowerCopy>) => void update({ catia: { powerCopies: { webFlange: patch } } })
  const choose = async () => {
    try {
      const file = await cima.settings.chooseFile('CATPart con las PowerCopies de chapa', [{ name: 'CATPart', extensions: ['CATPart'] }])
      if (file) void update({ catia: { powerCopies: { path: file } } })
    } catch (e) {
      toast('error', errorText(e))
    }
  }
  const resetNames = () => {
    const { invertWebPlane: _a, invertFlangePlane: _b, ...names } = DEFAULT_WEB_FLANGE_POWERCOPY
    set(names)
  }

  return (
    <div className="form-grid pc-settings">
      <p className="muted small settings-hint form-span">
        Las piezas de chapa descritas con <strong>alma y alas</strong> se crean en CATIA V5 con operaciones de Aerospace Sheet Metal instanciando estas
        PowerCopies dentro del modelo de inicio ASD. Sin configurar (o si la pieza no encaja en ninguna) se construyen como sólido de Part Design.
      </p>
      <label>CATPart de las PowerCopies</label>
      <div className="dir-picker">
        <span className={`dir-path ${pc.path ? 'rtl' : 'muted'}`} title={pc.path}>
          {pc.path || 'Sin configurar: chapa como sólido de Part Design'}
        </span>
        <button className="btn btn-sm" onClick={() => void choose()} aria-label="Elegir el CATPart de las PowerCopies" data-tip="Elegir CATPart">
          <Icon name="folder" size={14} />
        </button>
        {pc.path && (
          <button className="btn btn-sm ghost" onClick={() => void update({ catia: { powerCopies: { path: '' } } })} data-tip="Quitar (chapa como sólido)">
            <Icon name="close" size={12} />
          </button>
        )}
      </div>

      <div className="form-span pc-subhead">PowerCopy «Alma + ala» (un alma con una pestaña)</div>
      <label>Nombre de la PowerCopy</label>
      <NameField label="Nombre de la PowerCopy" value={w.name} placeholder={DEFAULT_WEB_FLANGE_POWERCOPY.name} onCommit={(v) => set({ name: v })} />
      {WEB_FLANGE_INPUTS.map((k) => (
        <InputRow key={k} label={WEB_FLANGE_INPUT_LABELS[k]} value={w[k]} placeholder={DEFAULT_WEB_FLANGE_POWERCOPY[k]} onCommit={(v) => set({ [k]: v } as Partial<WebFlangePowerCopy>)} />
      ))}

      <div className="form-span pc-subhead">Parámetros publicados (vacío = no publicado: queda el valor de la PowerCopy)</div>
      {PARAMS.map((p) => (
        <InputRow key={p.key} label={p.label} value={w[p.key]} placeholder="(no publicado)" onCommit={(v) => set({ [p.key]: v } as Partial<WebFlangePowerCopy>)} />
      ))}
      <p className="muted small settings-hint form-span">
        El plano del ala ya se crea con el ángulo del ala: rellena «Ángulo del ala» solo si la PowerCopy define el ángulo con su propio parámetro.
      </p>

      <div className="form-span pc-subhead">Orientación (solo para ajustar tras la primera prueba en CATIA)</div>
      <label />
      <label className="check">
        <input type="checkbox" checked={w.invertWebPlane} onChange={(e) => set({ invertWebPlane: e.target.checked })} />
        Invertir la normal del plano del alma
      </label>
      <label />
      <label className="check">
        <input type="checkbox" checked={w.invertFlangePlane} onChange={(e) => set({ invertFlangePlane: e.target.checked })} />
        Invertir la normal del plano del ala
      </label>
      <p className="muted small settings-hint form-span">
        CIMA crea los planos de apoyo en las caras exteriores (líneas de molde) con la normal hacia el material. Si el material del alma o el ala sale al
        lado contrario en CATIA, marca la casilla correspondiente. El registro de cada envío compara el volumen de CATIA con el de CIMA.
      </p>
      <div className="form-span">
        <button className="btn btn-sm" onClick={resetNames}>
          <Icon name="refresh" size={12} /> Restablecer los nombres por defecto
        </button>
      </div>
    </div>
  )
}

function InputRow({ label, value, placeholder, onCommit }: { label: string; value: string; placeholder?: string; onCommit: (v: string) => void }) {
  return (
    <>
      <label>{label}</label>
      <NameField label={label} value={value} placeholder={placeholder} onCommit={onCommit} />
    </>
  )
}
