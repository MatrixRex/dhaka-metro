// The mixing desk's layout: every audible thing is one channel, in one group. No Web Audio here, so
// the config schema and the game can read it. Group and channel ids must all differ.
export const DESK = [
  {
    id: 'train', name: 'Train', color: '#4f9dde',
    channels: [
      ['motors', 'Motors'], ['growl', 'Motor growl'], ['surge', 'Power 4 surge'], ['screech', 'Brake screech'], ['rumble', 'Rumble'],
      ['rolling', 'Wheel rolling'], ['joints', 'Rail joints'], ['bogies', 'Bogies & body'], ['rattle', 'Rattle'],
      ['wind', 'Wind'], ['whoosh', 'Mast whooshes'], ['pantograph', 'Pantograph'], ['aircon', 'Air con'],
      ['fans', 'Roof fans'], ['hum', 'Machine hum'], ['thump', 'Departure thump'],
    ],
  },
  { id: 'door', name: 'Doors', color: '#e0a83c', channels: [['doors', 'Train doors'], ['beeps', 'Platform beeps']] },
  { id: 'station', name: 'Station', color: '#c873d6', channels: [['crowd', 'Platform crowd'], ['announce', 'Announce-ments']] },
  {
    id: 'city', name: 'City beds', color: '#3fbf9a',
    channels: [['street', 'Street'], ['junction', 'Junction'], ['people', 'People'], ['quiet', 'Quiet & lake'], ['nature', 'Birds & wind']],
  },
  {
    id: 'traffic', name: 'Traffic', color: '#e2685c',
    channels: [['truck', 'Trucks'], ['bus', 'Buses'], ['car', 'Cars'], ['bike', 'Motor-bikes'], ['cng', 'CNGs'], ['rickshaw', 'Rickshaws'], ['horns', 'Horns']],
  },
  { id: 'wildlife', name: 'Wildlife & works', color: '#a5c24a', channels: [['crows', 'Crows'], ['birds', 'Bird calls'], ['dogs', 'Dogs'], ['works', 'Constru-ction']] },
  { id: 'prayer', name: 'Azan', color: '#e8e4c8', channels: [['azanRegular', 'Azan (regular)'], ['azanFajr', 'Azan (Fajr)']] },
] as const

export type ChannelId = (typeof DESK)[number]['channels'][number][0]

/** Each source's own colour, shared by its desk header and its markers. Grey: heard all round, so no marker. */
export const CHANNEL_COLOURS: Record<ChannelId, string> = {
  motors: '#ff5c5c', growl: '#b32400', surge: '#0aff0a', screech: '#0a78ff', rumble: '#da0aff', rolling: '#adf3ff',
  joints: '#ffce0a', bogies: '#3fa65e', rattle: '#bc89d2', wind: '#a6783f', whoosh: '#ff0aa9',
  pantograph: '#1da6c9', aircon: '#ffbead', fans: '#33ffb8', hum: '#955cff', thump: '#b1d289',
  doors: '#beff5c', beeps: '#ff910a', crowd: '#ff85ff', announce: '#85a9ff', junction: '#ff85b6',
  truck: '#48c91d', bus: '#bc4ebc', car: '#29e0d7', bike: '#f5b8ec', cng: '#c76b74',
  rickshaw: '#c99e1d', horns: '#e02972', crows: '#7076eb', birds: '#b8c4f5',
  dogs: '#ff0ae7', works: '#eb8f70', azanRegular: '#5cceff', azanFajr: '#f0d494',
  street: '#8b93a1', people: '#8b93a1', quiet: '#8b93a1', nature: '#8b93a1',
}
