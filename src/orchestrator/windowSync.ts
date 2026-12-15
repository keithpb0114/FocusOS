import { BrowserMockBridge, TauriDesktopBridge, type Detection } from '../adapters/desktopBridge'
import { detectRuntime } from '../adapters/runtime'
import type { CardIntent, CardView, PillIntent, PillView } from './distractionGuardController'

export const desktop = detectRuntime() === 'tauri'
export const bridge = desktop ? new TauriDesktopBridge() : new BrowserMockBridge()
export const sendPill = (intent: PillIntent) => bridge.send('pill:intent', intent)
export const sendCard = (intent: CardIntent) => bridge.send('card:intent', intent)
export function simulate(kind: 'idle' | 'returned' | 'distraction') {
  if (bridge instanceof BrowserMockBridge) return bridge.simulate(kind)
}
export function subscribeView<T>(name: 'pill' | 'card', update: (data: T) => void) {
  const ready = bridge.on<T>(name + ':state', update)
  const snap = name === 'pill' ? bridge.snap() : null
  void ready.then(() => bridge.send('view:ready'))
  return () => {
    void ready.then((off) => off())
    void snap?.then((off) => off())
  }
}

export async function listenMain(events: {
  pill: (p: PillIntent) => void
  card: (p: CardIntent) => void
  close: () => void
  tray: () => void
  ready: () => void
  detected: (e: Detection) => void
  idle: (e: Pick<Detection, 'token' | 'end' | 'seconds'>) => void
  returned: (token: number) => void
}) {
  await Promise.all([
    bridge.on('pill:intent', events.pill),
    bridge.on('card:intent', events.card),
    bridge.on('card:close', events.close),
    bridge.on('view:ready', events.ready),
    bridge.on('tray:guard', events.tray),
    bridge.on('guard:distraction_detected', events.detected),
    bridge.on('guard:idle_detected', events.idle),
    bridge.on('guard:user_returned', events.returned),
  ])
}
export class WindowSync {
  private pill = ''
  private card = 0
  async publish(pill: PillView | null, card: CardView | null, force = false) {
    const id = pill?.id ?? ''
    if (pill || this.pill) await bridge.send('pill:state', pill)
    if (this.pill !== id || force) {
      await bridge.tray(!!id)
      if (id) await bridge.showFocusPill()
      else await bridge.hideFocusPill()
      this.pill = id
    }
    if (card || this.card || force) await bridge.send('card:state', card)
    if (this.card !== (card?.token ?? 0) || force) {
      await bridge.setCard(!!card, card?.mode === 'split')
      this.card = card?.token ?? 0
      if (card?.message && !force) void bridge.notify(card.message).catch(() => {})
    }
  }
}
