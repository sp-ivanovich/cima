/** The five showcase cards: texts, timing and the numbers of their info box (computed from the example models). */
import { EXAMPLES } from '@shared/model/examples'
import type { CadModel, Part } from '@shared/model/schema'
import { resolveModelParameters } from '@shared/model/evaluate'
import { deriveAnnotations, fmtDim } from '@shared/drawing/annotate'
import { normalizeDrawingOptions, type Annotation3D, type DrawingLayout } from '@shared/drawing/types'

export type CardId = 'cad' | 'drawing' | 'annotations' | 'roundtrip' | 'reference'
export type ExampleId = 'flange' | 'bracket' | 'shaft' | 'assembly'

export interface CardDef {
  id: CardId
  num: string
  /** Monospace label after the number ("01 · BRIDA DN50"). */
  label: string
  title: string
  description: string
  example: ExampleId
  /** Length of one loop of the animation (s); the hero advances to the next card at the end of a loop. */
  duration: number
  /** Representative moment shown as a still frame (reduced motion, paused). */
  staticT: number
  /** Tooltip of the "Probar" button. */
  tryHint: string
}

export const CARDS: readonly CardDef[] = [
  {
    id: 'cad',
    num: '01',
    label: 'BRIDA DN50',
    title: 'Generar CAD',
    description:
      'Describe la pieza con tus palabras y CIMA genera un modelo paramétrico real, construido con OpenCascade y listo para enviar a CATIA.',
    example: 'flange',
    duration: 8.6,
    staticT: 7.0,
    tryHint: 'Carga el ejemplo «Brida con taladros» y cierra la ayuda',
  },
  {
    id: 'drawing',
    num: '02',
    label: 'ESCUADRA EN L',
    title: 'Planos 2D',
    description:
      'Vistas, cotas, notas y cajetín salen solos del modelo. Exporta el plano a PDF o SVG, o créalo como CATDrawing nativo en CATIA.',
    example: 'bracket',
    duration: 9.4,
    staticT: 8.0,
    tryHint: 'Carga la escuadra de ejemplo y abre la pestaña Plano',
  },
  {
    id: 'annotations',
    num: '03',
    label: 'BRIDA',
    title: 'Anotaciones 3D',
    description:
      'Taladros, diámetros y espesores se acotan sobre el modelo 3D y viajan a CATIA como anotaciones FTA, sin tener que dibujarlos.',
    example: 'flange',
    duration: 8.4,
    staticT: 6.2,
    tryHint: 'Carga la brida de ejemplo y abre la pestaña Plano',
  },
  {
    id: 'roundtrip',
    num: '04',
    label: 'EJE ESCALONADO',
    title: 'Ida y vuelta con CATIA',
    description:
      'Importa a CIMA una pieza que enviaste a CATIA, cámbiala desde el chat (un diámetro, una longitud) y aplica los cambios en el mismo documento con «Actualizar en CATIA».',
    example: 'shaft',
    duration: 8.8,
    staticT: 4.9,
    tryHint: 'Abre la pestaña CATIA y cierra la ayuda',
  },
  {
    id: 'reference',
    num: '05',
    label: 'MESA CON COLUMNAS',
    title: 'Geometría de referencia',
    description:
      'Trae una pieza existente de CATIA o un STEP y diseña contra ella: el asistente conoce sus medidas y taladros, y la auditoría avisa si lo nuevo choca.',
    example: 'assembly',
    duration: 8.6,
    staticT: 6.4,
    tryHint: 'Abre la pestaña CATIA (Geometría de referencia) y cierra la ayuda',
  },
]

export function exampleModel(id: ExampleId): CadModel {
  const ex = EXAMPLES.find((e) => e.id === id)
  if (!ex) throw new Error(`Ejemplo desconocido: ${id}`)
  return ex.model
}

/** Annotations that CIMA derives for a part (the same ones the drawing and the CATIA FTA use). */
export function partAnnotations(model: CadModel, partId: string, bbox: [[number, number, number], [number, number, number]] | null): Annotation3D[] {
  try {
    const res = resolveModelParameters(model, {})
    return deriveAnnotations(model, res, partId, bbox ?? [[0, 0, 0], [0, 0, 0]])
  } catch (e) {
    console.warn('[showcase] anotaciones no disponibles:', e)
    return []
  }
}

export interface InfoCell {
  k: string
  v: string
}

/** Extra data that is only known once the example has been built (or drawn). */
export interface InfoExtras {
  layout?: DrawingLayout | null
}

const nice = (name: string) => name.replace(/_/g, ' ')

function firstPart(model: CadModel): Part {
  return model.parts[0]!
}

function holeCells(model: CadModel, part: Part): { count: number; text: string; callout: string } {
  const holes = partAnnotations(model, part.id, null).filter((a): a is Extract<Annotation3D, { kind: 'hole' }> => a.kind === 'hole')
  const count = holes.reduce((acc, h) => acc + h.count, 0)
  const first = holes[0]
  const text = holes.length === 1 && first ? `${first.count} × Ø${fmtDim(first.diameter)}` : String(count)
  return { count, text, callout: first?.lines[0] ?? '' }
}

/** Title-block cells of the info box: the first one spans the whole width. */
export function infoCells(card: CardDef, extra: InfoExtras = {}): InfoCell[] {
  const model = exampleModel(card.example)
  const part = firstPart(model)
  try {
    switch (card.id) {
      case 'cad': {
        const h = holeCells(model, part)
        return [
          { k: 'Pieza', v: nice(part.name) },
          { k: 'Material', v: part.material ?? '—' },
          { k: 'Operaciones', v: String(part.features.length) },
          { k: 'Taladros', v: h.text },
          { k: 'Parámetros', v: String(part.parameters.length + model.parameters.length) },
        ]
      }
      case 'drawing': {
        const views = Object.values(normalizeDrawingOptions({}).views).filter(Boolean).length
        const l = extra.layout
        return [
          { k: 'Pieza', v: nice(part.name) },
          { k: 'Vistas', v: String(l ? l.views.length : views) },
          { k: 'Formato', v: l ? l.format : '—' },
          { k: 'Escala', v: l ? l.title.scaleText : '—' },
          { k: 'Taladros', v: String(holeCells(model, part).count) },
        ]
      }
      case 'annotations': {
        // The same three annotations the animation shows, as CIMA derives them from the model.
        const res = partAnnotations(model, part.id, null)
        const hole = res.find((a): a is Extract<Annotation3D, { kind: 'hole' }> => a.kind === 'hole')
        const thickness = part.parameters.find((p) => p.name === 'thickness')?.value
        return [
          { k: 'Pieza', v: nice(part.name) },
          { k: 'Taladros', v: hole?.lines[0] ?? '—' },
          { k: 'Ø primitivo', v: hole?.pattern ? `Ø${fmtDim(2 * hole.pattern.radius)}` : '—' },
          { k: 'Espesor', v: thickness !== undefined ? `${fmtDim(thickness)} mm` : '—' },
          { k: 'Destino', v: 'CATIA · FTA' },
        ]
      }
      case 'roundtrip': {
        const rev = partAnnotations(model, part.id, null).find((a): a is Extract<Annotation3D, { kind: 'revolved' }> => a.kind === 'revolved')
        const steps = rev ? rev.steps.map((s) => `Ø${fmtDim(s.diameter)}`).join(' · ') : '—'
        const length = rev && rev.breaks.length ? fmtDim(rev.breaks[rev.breaks.length - 1]! - rev.breaks[0]!) : '—'
        return [
          { k: 'Pieza', v: nice(part.name) },
          { k: 'Tramos', v: steps },
          { k: 'Longitud', v: `${length} mm` },
          { k: 'Parámetros', v: String(part.parameters.length) },
          { k: 'Actualiza', v: 'Mismo documento' },
        ]
      }
      case 'reference': {
        const inst = model.instances ?? []
        const fixed = inst.find((i) => i.fixed)
        return [
          { k: 'Conjunto', v: nice(model.name) },
          { k: 'Piezas', v: String(model.parts.length) },
          { k: 'Instancias', v: String(inst.length) },
          { k: 'Referencia', v: fixed?.name ?? '—' },
          { k: 'Nuevas', v: String(inst.length - (fixed ? 1 : 0)) },
        ]
      }
    }
  } catch (e) {
    console.warn('[showcase] datos del cajetín no disponibles:', e)
  }
  return [{ k: 'Pieza', v: nice(part.name) }]
}
