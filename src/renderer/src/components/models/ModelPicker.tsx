/**
 * Model selector of the assistant composer: every model of the enabled providers with its capabilities
 * (Texto · Imágenes · Vídeo). Models that cannot take the media already attached are marked.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { MediaInput } from '@shared/ai/types'
import { mediaList, missingInputs, modelLabel } from '@shared/ai/models'
import { activeModel, providerReady, useSettings } from '../../store/settings'
import { useUi } from '../../store/ui'
import { Icon } from '../Icon'
import { CapIcons, capsSummary } from './Capabilities'

export function ModelPicker({ needs }: { needs: MediaInput[] }) {
  const settings = useSettings((s) => s.settings)
  const selectModel = useSettings((s) => s.selectModel)
  const openSettings = useUi((s) => s.setSettingsOpen)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const { provider, model, capabilities } = activeModel(settings)
  const providers = settings.providers.filter((p) => p.enabled && p.models.length > 0)
  const missing = missingInputs(capabilities, needs)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    // Focus the selected option (or the first one) when the list opens.
    const list = listRef.current
    const sel = list?.querySelector<HTMLElement>('[aria-selected="true"]') ?? list?.querySelector<HTMLElement>('[role="option"]')
    sel?.focus()
    sel?.scrollIntoView({ block: 'nearest' })
    return () => window.removeEventListener('mousedown', onDown)
  }, [open])

  const close = (refocus = true) => {
    setOpen(false)
    if (refocus) btnRef.current?.focus()
  }

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const opts = [...(listRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])]
    const i = opts.indexOf(document.activeElement as HTMLElement)
    const move = (j: number) => opts[Math.max(0, Math.min(opts.length - 1, j))]?.focus()
    if (e.key === 'ArrowDown') move(i + 1)
    else if (e.key === 'ArrowUp') move(i - 1)
    else if (e.key === 'Home') move(0)
    else if (e.key === 'End') move(opts.length - 1)
    else if (e.key === 'Escape') {
      e.stopPropagation()
      close()
    } else if (e.key === 'Tab') {
      setOpen(false)
      return
    } else return
    e.preventDefault()
  }

  if (providers.length === 0) {
    return (
      <button
        className="model-select empty"
        data-tour="model-picker"
        data-tip="Añade un proveedor compatible con OpenAI y sus modelos"
        data-tip-pos="top"
        onClick={() => openSettings(true, 'models')}
      >
        <Icon name="brain" size={13} />
        <span className="model-select-text">Configurar modelo</span>
      </button>
    )
  }

  const tip = model
    ? `${provider?.label} · ${model.id} · ${capsSummary(capabilities)}${missing.length ? ` · no admite ${mediaList(missing)}` : ''}`
    : 'Elegir modelo'
  return (
    <div className="model-picker" ref={rootRef}>
      <button
        ref={btnRef}
        className={`model-select${missing.length ? ' warn' : ''}`}
        data-tour="model-picker"
        data-tip={open ? undefined : tip}
        data-tip-pos="top"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Modelo: ${model ? modelLabel(model) : 'ninguno'}. ${capsSummary(capabilities)}`}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !open) {
            e.preventDefault()
            setOpen(true)
          }
        }}
      >
        <Icon name={missing.length ? 'warn' : 'brain'} size={13} />
        <span className="model-select-text">{model ? modelLabel(model) : 'Elegir modelo'}</span>
        <CapIcons caps={capabilities} onlyMedia />
        <Icon name="chevronDown" size={11} />
      </button>
      {open && (
        <div className="model-pop" role="dialog" aria-label="Elegir modelo">
          <div className="model-pop-list" ref={listRef} role="listbox" aria-label="Modelos" onKeyDown={onListKey}>
            {providers.map((p) => {
              const ready = providerReady(p)
              return (
                <div key={p.id} role="group" aria-label={p.label} className="model-pop-group">
                  <div className="model-pop-head">
                    <Icon name="server" size={12} />
                    <span className="ellipsis">{p.label}</span>
                    {!ready && <span className="key-missing">sin clave</span>}
                  </div>
                  {p.models.map((m) => {
                    const selected = provider?.id === p.id && model?.id === m.id
                    const lacks = missingInputs(m.capabilities, needs)
                    return (
                      <div
                        key={m.id}
                        role="option"
                        tabIndex={-1}
                        aria-selected={selected}
                        className={`model-opt${selected ? ' sel' : ''}${lacks.length ? ' lacks' : ''}`}
                        onClick={() => {
                          void selectModel(p.id, m.id)
                          close()
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            void selectModel(p.id, m.id)
                            close()
                          }
                        }}
                      >
                        <span className="model-opt-mark" aria-hidden>
                          {selected && <Icon name="check" size={12} />}
                        </span>
                        <span className="model-opt-name">
                          <span className="ellipsis">{modelLabel(m)}</span>
                          {m.label && <span className="model-opt-id mono ellipsis">{m.id}</span>}
                        </span>
                        {lacks.length > 0 && <span className="model-opt-lacks">sin {mediaList(lacks, 'ni')}</span>}
                        <CapIcons caps={m.capabilities} />
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
          <div className="model-pop-foot">
            <span className="muted small">
              <Icon name="text" size={11} /> texto · <Icon name="image" size={11} /> imágenes · <Icon name="video" size={11} /> vídeo
            </span>
            <button
              className="btn btn-xs ghost"
              onClick={() => {
                setOpen(false)
                openSettings(true, 'models')
              }}
            >
              <Icon name="gear" size={12} /> Gestionar modelos
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
