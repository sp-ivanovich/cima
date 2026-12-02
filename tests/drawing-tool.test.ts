import { describe, expect, it } from 'vitest'
import { DEFAULT_DRAWING_OPTIONS } from '../src/shared/drawing/types'
import { DRAWING_TOOL_SCHEMA, drawingContext, parseDrawingCall } from '../src/shared/drawing/tool'

describe('set_drawing tool', () => {
  it('parses a typical request into a patch', () => {
    const { patch, warnings } = parseDrawingCall(
      { format: 'A3', scale: '1:2', sections: [{ view: 'front' }], addNotes: ['Anodizado negro'], generalTolerance: ' ISO 2768-fH ', titleBlock: { material: '7075-T6' } },
      DEFAULT_DRAWING_OPTIONS,
    )
    expect(warnings).toEqual([])
    expect(patch).toEqual({
      format: 'A3',
      scale: 0.5,
      sections: [{ view: 'front', at: undefined, label: 'A' }],
      notes: ['Anodizado negro'],
      generalTolerance: 'ISO 2768-fH',
      titleBlock: { material: '7075-T6' },
    })
  })

  it('appends notes to the current ones and reports invalid values', () => {
    const current = { ...DEFAULT_DRAWING_OPTIONS, notes: ['Pintado RAL 9005'] }
    const { patch, warnings } = parseDrawingCall({ addNotes: ['Rebabas eliminadas'], format: 'B5', scale: 'grande' }, current)
    expect(patch.notes).toEqual(['Pintado RAL 9005', 'Rebabas eliminadas'])
    expect(patch.format).toBeUndefined()
    expect(warnings).toHaveLength(2)
  })

  it('main view orientation and automatic views', () => {
    const ok = parseDrawingCall({ orientation: 'left', autoViews: false }, DEFAULT_DRAWING_OPTIONS)
    expect(ok.patch).toEqual({ orientation: 'left', autoViews: false })
    expect(ok.warnings).toEqual([])
    expect(parseDrawingCall({ orientation: 'auto' }, DEFAULT_DRAWING_OPTIONS).patch).toEqual({ orientation: 'auto' })
    const bad = parseDrawingCall({ orientation: 'diagonal' }, DEFAULT_DRAWING_OPTIONS)
    expect(bad.patch.orientation).toBeUndefined()
    expect(bad.warnings).toHaveLength(1)
  })

  it('describes only the customised options to the assistant', () => {
    expect(drawingContext(DEFAULT_DRAWING_OPTIONS, DEFAULT_DRAWING_OPTIONS)).toBeNull()
    expect(drawingContext({ ...DEFAULT_DRAWING_OPTIONS, format: 'A2' }, DEFAULT_DRAWING_OPTIONS)).toBe('{"format":"A2"}')
  })

  it('has a small schema (providers limit schema complexity)', () => {
    expect(JSON.stringify(DRAWING_TOOL_SCHEMA).length).toBeLessThan(2500)
    expect(JSON.stringify(DRAWING_TOOL_SCHEMA)).not.toContain('additionalProperties')
  })
})
