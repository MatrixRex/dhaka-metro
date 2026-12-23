// The microbus's body colours (microbus-paint.json).
import { registerLiveHandler } from '../editor/live.ts'
import { acceptConfigHmr } from '../editor/store.ts'
import defaults from './microbus-paint.json' with { type: 'json' }
import { BodyPaint } from './paint.ts'

export const microbusPaint = new BodyPaint(defaults)
registerLiveHandler('microbus', (next) => microbusPaint.apply(next))
if (import.meta.hot) {
  import.meta.hot.accept('./microbus-paint.json', (m) => m && acceptConfigHmr('microbus', m))
}
