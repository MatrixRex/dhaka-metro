import type { BayModule, GroundKind } from '../types.ts'
import { gateBay } from './gate.ts'
import { homeBay } from './home.ts'
import { lobbyBay } from './lobby.ts'
import { passageBay } from './passage.ts'
import { shutterBay } from './shutter.ts'
import { stairBay } from './stair.ts'

export const GROUND_MODULES: Record<GroundKind, BayModule> = {
  gate: gateBay,
  passage: passageBay,
  stair: stairBay,
  shutter: shutterBay,
  home: homeBay,
  lobby: lobbyBay,
}
export { boundaryWall, raisedBase } from './site.ts'
