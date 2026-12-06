/** Number input that accepts a decimal comma; commits on blur or Enter (invalid text reverts). */
import { useEffect, useState } from 'react'
import { num, parseNum } from '../../fem/format'

export function NumField(props: {
  value: number
  onChange: (v: number) => void
  unit?: string
  digits?: number
  min?: number
  max?: number
  label?: string
  width?: number
}) {
  const { value, onChange, unit, digits = 3, min, max, label, width } = props
  const shown = Number.isFinite(value) ? num(value, digits).replace(/\./g, '') : ''
  const [text, setText] = useState(shown)
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focused) setText(shown)
  }, [shown, focused])
  const commit = () => {
    const v = parseNum(text)
    if (!Number.isFinite(v) || (min !== undefined && v < min) || (max !== undefined && v > max)) {
      setText(shown)
      return
    }
    if (v !== value) onChange(v)
  }
  const bad = (() => {
    const v = parseNum(text)
    return !Number.isFinite(v) || (min !== undefined && v < min) || (max !== undefined && v > max)
  })()
  return (
    <span className={`fem-num ${bad ? 'bad' : ''}`} style={width ? { width } : undefined}>
      <input
        type="text"
        inputMode="decimal"
        value={text}
        aria-label={label}
        spellCheck={false}
        onFocus={(e) => {
          setFocused(true)
          e.target.select()
        }}
        onBlur={() => {
          setFocused(false)
          commit()
        }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') {
            setText(shown)
            ;(e.target as HTMLInputElement).blur()
          }
        }}
      />
      {unit && <span className="fem-num-unit">{unit}</span>}
    </span>
  )
}
