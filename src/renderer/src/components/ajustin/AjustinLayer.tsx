/**
 * Ajustín's layer (mounted once in App): the tour, the first-launch offer and the one-time tips. It waits for
 * the splash screen and never covers the app's dialogs.
 */
import { useEffect } from 'react'
import { useUi } from '../../store/ui'
import { appBusyWithOverlay } from './dom'
import { OfferBubble } from './OfferBubble'
import { useAjustin } from './store'
import { TipBubble } from './TipBubble'
import { TourOverlay } from './TourOverlay'
import { shouldOffer } from './tour'
import { startTipWatchers, tipStillValid } from './watchers'

/** Calm time after the splash (or a dialog) before Ajustín shows up. */
const SETTLE_MS = 900

export function AjustinLayer() {
  const mode = useAjustin((s) => s.mode)
  const tip = useAjustin((s) => s.tip)
  const dialogOpen = useUi((s) => s.settingsOpen || s.helpOpen || s.templatesOpen || !!s.confirm)

  useEffect(() => startTipWatchers(), [])

  // First launch offer and queued tips, when the interface is calm (no splash, dialog or tour).
  useEffect(() => {
    let offerPending = shouldOffer(useAjustin.getState().progress)
    let calmSince = 0
    const timer = window.setInterval(() => {
      const aj = useAjustin.getState()
      const busy = aj.mode !== 'idle' || appBusyWithOverlay(useUi.getState())
      const now = performance.now()
      if (busy) {
        calmSince = 0
        return
      }
      if (!calmSince) calmSince = now
      if (now - calmSince < SETTLE_MS) return
      if (offerPending) {
        offerPending = false
        aj.showOffer()
        return
      }
      if (!aj.tip && aj.queue.length) aj.showNextTip(tipStillValid)
    }, 250)
    return () => window.clearInterval(timer)
  }, [])

  // A dialog opened over a tip: the tip steps aside.
  useEffect(
    () =>
      useUi.subscribe((s) => {
        if (useAjustin.getState().tip && appBusyWithOverlay(s)) useAjustin.getState().dismissTip()
      }),
    [],
  )

  return (
    <>
      {mode === 'tour' && <TourOverlay />}
      {mode === 'offer' && !dialogOpen && <OfferBubble />}
      {mode === 'idle' && tip && <TipBubble key={tip.seq} id={tip.id} />}
    </>
  )
}
