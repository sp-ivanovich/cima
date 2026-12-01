/**
 * Watches the application stores (read only) for the moments that deserve a one-time tip and queues them.
 * Whether and when a queued tip is shown is decided by the Ajustín layer.
 */
import { useModel } from '../../store/model'
import { useCatia } from '../../store/catia'
import { useReference } from '../../store/reference'
import { useSettings } from '../../store/settings'
import { useAjustin } from './store'
import { TIPS, catiaConnected, catiaSendSucceeded, modelBuilt, referenceLoaded, type TipId } from './tips'

/** "Consejos de Ajustín" setting (absent = on). */
export function tipsEnabled(): boolean {
  return useSettings.getState().settings.viewer.ajustinTips !== false
}

/** Whether a queued tip still makes sense when its turn comes. */
export function tipStillValid(id: TipId): boolean {
  if (TIPS[id].once && !tipsEnabled()) return false
  switch (id) {
    case 'first-model':
      return !!useModel.getState().model
    case 'catia-connected':
      return !!useCatia.getState().status?.running
    case 'reference':
      return !!useReference.getState().ref
    default:
      return true
  }
}

/** Subscribes to the stores; returns the function that stops watching. */
export function startTipWatchers(): () => void {
  const queue = (id: TipId) => {
    if (TIPS[id].once && !tipsEnabled()) return
    useAjustin.getState().queueTip(id)
  }
  const stops = [
    useModel.subscribe((s, p) => {
      if (modelBuilt({ status: p.build.status, hasModel: !!p.model }, { status: s.build.status, hasModel: !!s.model })) queue('first-model')
    }),
    useCatia.subscribe((s, p) => {
      if (catiaConnected(!!p.status?.running, !!s.status?.running)) queue('catia-connected')
      if (catiaSendSucceeded({ jobId: p.jobId }, { jobId: s.jobId, ok: !!s.result?.ok, firstLine: s.log[0]?.text })) queue('catia-sent')
    }),
    useReference.subscribe((s, p) => {
      if (referenceLoaded(p.ref?.key ?? null, s.ref?.key ?? null)) queue('reference')
    }),
  ]
  return () => stops.forEach((stop) => stop())
}
