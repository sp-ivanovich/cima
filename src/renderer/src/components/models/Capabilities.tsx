/** Capability badges of a model (Texto · Imágenes · Vídeo): editable chips in Ajustes, compact icons in the chat. */
import type { MediaInput, ModelCapabilities } from '@shared/ai/types'
import { Icon } from '../Icon'

const CAPS: Array<{ key: 'text' | MediaInput; label: string; icon: string }> = [
  { key: 'text', label: 'Texto', icon: 'text' },
  { key: 'images', label: 'Imágenes', icon: 'image' },
  { key: 'video', label: 'Vídeo', icon: 'video' },
]

/** Plain-language summary, e.g. "Texto e imágenes" (tooltips, screen readers). */
export function capsSummary(c: ModelCapabilities): string {
  if (c.images && c.video) return 'Texto, imágenes y vídeo'
  if (c.images) return 'Texto e imágenes'
  if (c.video) return 'Texto y vídeo'
  return 'Solo texto'
}

/**
 * Three badges. With `onToggle`, Imágenes and Vídeo are toggle buttons (Texto is always on); without it they are
 * read-only and the missing inputs are shown crossed out.
 */
export function CapBadges({
  caps,
  onToggle,
  disabled,
}: {
  caps: ModelCapabilities
  onToggle?: (key: MediaInput, value: boolean) => void
  disabled?: boolean
}) {
  return (
    <div className="cap-badges" role="group" aria-label={`Entradas: ${capsSummary(caps)}`}>
      {CAPS.map(({ key, label, icon }) => {
        const on = key === 'text' ? true : caps[key]
        if (key === 'text' || !onToggle) {
          return (
            <span
              key={key}
              className={`cap-badge ${on ? 'on' : 'off'} cap-${key}`}
              data-tip={key === 'text' ? 'Todos los modelos aceptan texto' : on ? `Acepta ${label.toLowerCase()}` : `No acepta ${label.toLowerCase()}`}
            >
              <Icon name={icon} size={11} />
              {label}
            </span>
          )
        }
        return (
          <button
            key={key}
            type="button"
            className={`cap-badge toggle ${on ? 'on' : 'off'} cap-${key}`}
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onToggle(key, !on)}
            data-tip={on ? `Acepta ${label.toLowerCase()} · pulsa para desactivarlo` : `No acepta ${label.toLowerCase()} · pulsa si el modelo lo admite`}
          >
            <Icon name={on ? icon : 'close'} size={11} />
            {label}
          </button>
        )
      })}
    </div>
  )
}

/**
 * Compact icons. Lists show the three inputs (missing ones dimmed) so models can be compared; `onlyMedia` shows
 * just the accepted images / video icons (the composer's model button, where space is short).
 */
export function CapIcons({ caps, onlyMedia }: { caps: ModelCapabilities; onlyMedia?: boolean }) {
  const shown = onlyMedia ? CAPS.filter(({ key }) => key !== 'text' && caps[key]) : CAPS
  if (!shown.length) return null
  return (
    <span className="cap-icons" aria-label={capsSummary(caps)} title={capsSummary(caps)}>
      {shown.map(({ key, icon }) => (
        <Icon key={key} name={icon} size={12} className={`cap-${key} ${key === 'text' || caps[key] ? 'on' : 'off'}`} />
      ))}
    </span>
  )
}
