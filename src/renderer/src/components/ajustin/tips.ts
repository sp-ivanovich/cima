/**
 * Ajustín's one-time contextual tips: what they say, what they point at, and the pure rules that detect the
 * moments they belong to (tested). The store subscriptions live in watchers.ts.
 */
import type { Side } from './tour'

export type TipId = 'first-model' | 'catia-connected' | 'catia-sent' | 'reference' | 'later'

export interface TipDef {
  id: TipId
  title: string
  text: string
  /** data-tour ids the tip points at (the first one on screen). */
  target: string[]
  sides?: Side[]
  /** Auto-dismiss delay (paused while the pointer is over the tip). */
  ms: number
  /** One-time tip (remembered and governed by the "Consejos de Ajustín" setting). */
  once: boolean
}

export const TIPS: Record<TipId, TipDef> = {
  'first-model': {
    id: 'first-model',
    title: '¡Tu primera pieza!',
    text: 'Prueba a cambiar sus medidas con los deslizadores de Parámetros: se reconstruye al instante.',
    target: ['tab-params'],
    sides: ['bottom', 'left'],
    ms: 9000,
    once: true,
  },
  'catia-connected': {
    id: 'catia-connected',
    title: '¡CATIA conectado!',
    text: 'En la pestaña CATIA envías el modelo como pieza nativa, con parámetros y fórmulas, o traes una pieza para modificarla.',
    target: ['tab-catia'],
    sides: ['bottom', 'left'],
    ms: 9000,
    once: true,
  },
  'catia-sent': {
    id: 'catia-sent',
    title: '¡Enviado a CATIA!',
    text: '¿Sabías que el plano 2D también es automático? Míralo en la pestaña Plano, en PDF o como CATDrawing.',
    target: ['tab-drawing'],
    sides: ['bottom', 'left'],
    ms: 9000,
    once: true,
  },
  reference: {
    id: 'reference',
    title: 'Ya tienes la referencia',
    text: 'Pide cambios sobre ella o diseña piezas que encajen, por ejemplo «una tapa atornillada a sus taladros».',
    target: ['composer'],
    sides: ['right', 'top'],
    ms: 10000,
    once: true,
  },
  later: {
    id: 'later',
    title: '¡Cuando quieras!',
    text: 'Me encontrarás aquí arriba, junto a la Ayuda.',
    target: ['ajustin'],
    sides: ['bottom', 'left'],
    ms: 4500,
    once: false,
  },
}

/** Tips are not queued forever: one that waited longer than this is dropped. */
export const TIP_MAX_WAIT_MS = 3 * 60_000

// ------------------------------------------------------------------------------------------ detection

type BuildStatus = 'idle' | 'building' | 'ok' | 'error'

/** A model finished building successfully (the first time this happens, the tip shows). */
export function modelBuilt(prev: { status: BuildStatus; hasModel: boolean }, next: { status: BuildStatus; hasModel: boolean }): boolean {
  return next.hasModel && next.status === 'ok' && (prev.status !== 'ok' || !prev.hasModel)
}

/** CATIA answered (running) and was not before. */
export function catiaConnected(prevRunning: boolean, nextRunning: boolean): boolean {
  return nextRunning && !prevRunning
}

/** First log line of a "send to CATIA" job (new document or rebuilt in place), not of drawings or annotations. */
export function isSendLog(firstLine: string | undefined): boolean {
  return !!firstLine && /^(Enviando|Reconstruyendo) «/.test(firstLine)
}

/** A send-to-CATIA job just finished successfully. */
export function catiaSendSucceeded(
  prev: { jobId: string | null },
  next: { jobId: string | null; ok: boolean; firstLine: string | undefined },
): boolean {
  return !!prev.jobId && !next.jobId && next.ok && isSendLog(next.firstLine)
}

/** A new reference geometry was loaded (its key changes on every load). */
export function referenceLoaded(prevKey: string | null, nextKey: string | null): boolean {
  return !!nextKey && nextKey !== prevKey
}
