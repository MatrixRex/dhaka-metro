import type { BayModule, FloorUse } from '../types.ts'
import { bankFloor } from './bank.ts'
import { marketFloor } from './market.ts'
import { officeFloor } from './office.ts'
import { residentialFloor } from './residential.ts'
import { showroomFloor } from './showroom.ts'

export const FLOOR_MODULES: Record<FloorUse, BayModule> = {
  showroom: showroomFloor,
  bank: bankFloor,
  market: marketFloor,
  office: officeFloor,
  residential: residentialFloor,
}
