import { test } from 'node:test'
import assert from 'node:assert/strict'
import { autopilot, northbound } from './auto.ts'
import { line6 } from './route.ts'
import { Sim } from './sim.ts'

function run(sim: Sim, seconds: number) {
  const drive = autopilot(sim)
  for (let t = 0; t < seconds && !sim.complete; t += 1 / 30) {
    drive()
    sim.step(1 / 30)
  }
}

test('the autopilot drives the whole line, opening doors at each stop', () => {
  const sim = new Sim()
  run(sim, 3600)
  assert.ok(sim.complete)
})

test('the autopilot recovers when switched on too late to stop', () => {
  const sim = new Sim(0, 2)
  sim.position = line6.stations[1].at - 5
  sim.speed = 60
  run(sim, 900)
  assert.ok(sim.complete)
})

test('a northbound train is always moving somewhere along the line', () => {
  const service = northbound()
  for (const near of [0, 5000, 12000, 18900])
    for (let t = 0; t < service.period; t += 97) {
      const train = service.nearest(t, near)
      assert.ok(train.s >= -120 && train.s <= line6.stations.at(-1)!.at)
    }
})
