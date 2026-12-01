import * as halfPipe from './halfPipe'
import * as keychain from './keychain'
import * as phoneStand from './phoneStand'
import * as gearPair from './gearPair'
import * as organizer from './organizer'
import * as ring from './ring'

export const EXAMPLES: { meta: { id: string; title: string; description: string }; build: () => any }[] = [
  { meta: halfPipe.meta, build: halfPipe.build },
  { meta: keychain.meta, build: keychain.build },
  { meta: phoneStand.meta, build: phoneStand.build },
  { meta: gearPair.meta, build: gearPair.build },
  { meta: organizer.meta, build: organizer.build },
  { meta: ring.meta, build: ring.build },
]
