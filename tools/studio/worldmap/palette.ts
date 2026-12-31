// The colours of everything the World Map draws. The drawing code (layers, previews, select and
// draw tools) and the legend both read these, so the legend cannot drift from the map.
export const RANK_COLOUR = ['#ffd23f', '#ffb347', '#7fd0ff', '#b0b8c4', '#8a93a0']

export type FillStroke = { fill: string; stroke: string }

export const PALETTE = {
  cover: {
    green: { fill: 'rgba(80,170,90,0.14)', stroke: 'rgba(110,200,120,0.55)' },
    bare: { fill: 'rgba(205,170,105,0.18)', stroke: 'rgba(220,185,120,0.65)' },
    scrub: { fill: 'rgba(150,170,60,0.18)', stroke: 'rgba(180,200,85,0.65)' },
    paved: { fill: 'rgba(170,176,188,0.16)', stroke: 'rgba(200,205,215,0.65)' },
  } as Record<'green' | 'bare' | 'scrub' | 'paved', FillStroke>,
  water: { fill: 'rgba(60,130,220,0.25)', stroke: '#4aa3ff' } as FillStroke,
  building: { fill: 'rgba(255,160,70,0.14)', stroke: 'rgba(255,190,110,0.85)' } as FillStroke,
  zone: { fill: 'rgba(190,120,255,0.10)', stroke: 'rgba(205,150,255,0.9)' } as FillStroke,
  zoneLot: { fill: 'rgba(190,120,255,0.10)', stroke: 'rgba(205,150,255,0.95)' } as FillStroke,
  tree: 'rgba(95,211,107,0.9)',
  scatteredTree: 'rgba(140,240,150,0.8)',
  footbridge: { fill: 'rgba(255,230,90,0.25)', stroke: '#ffe45c' } as FillStroke,
  wall: { fill: 'rgba(240,225,190,0.35)', stroke: '#f0dfb4' } as FillStroke,
  /** By support type; the metro demo draws with these. */
  section: {
    pier: { fill: 'rgba(120,200,255,0.42)', stroke: '#78c8ff' },
    portal: { fill: 'rgba(255,179,71,0.45)', stroke: '#ffb347' },
    heavy: { fill: 'rgba(255,107,139,0.45)', stroke: '#ff6b8b' },
    bridge: { fill: 'rgba(179,136,255,0.45)', stroke: '#b388ff' },
  } as Record<'pier' | 'portal' | 'heavy' | 'bridge', FillStroke>,
  landmark: { fill: 'rgba(255,120,200,0.14)', stroke: '#ff8fd6' } as FillStroke,
  /** The finished road, light enough to see the picture through. */
  finished: { road: 'rgba(44,50,60,0.62)', foot: 'rgba(222,200,170,0.42)', median: 'rgba(176,108,74,0.75)', concrete: 'rgba(196,188,172,0.62)' },
  /** Internal roads: the dashed centre line and the no-entry signs at their mouths. */
  internal: { line: '#ff6a4d', sign: '#d8261c' },
  /** A corner of a crossing set by hand: a thin line, so that the picture shows. */
  corner: '#b6ff3b',
  island: { fill: 'rgba(176,108,74,0.75)', stroke: '#f2f2f2' } as FillStroke,
  roadLine: '#4de3c4',
  roadNodeFill: '#0d1b18',
  /** A mouth point that places itself; one that was dragged looks like any road point. */
  autoMouth: '#c08cff',
  track: '#3d8bfd',
  station: { fill: '#3d8bfd', stroke: '#ffffff', label: '#9ec5ff' },
  band: 'rgba(255,255,255,0.55)',
  metro: {
    curve: '#00e5ff',
    deck: { fill: 'rgba(61,139,253,0.34)', edge: 'rgba(158,197,255,0.95)' },
    platform: { fill: 'rgba(196,221,255,0.55)', floor: 'rgba(158,197,255,0.22)', stroke: '#dcebff' },
    track: '#3df5b5',
    link: '#ff9f68',
    tick: '#78c8ff',
    mast: '#ff8fd6',
    control: '#ffd60a',
    /** The deck where the line is low: on a solid ramp, and lying on the ground. */
    ramp: 'rgba(255,149,0,0.55)',
    ground: 'rgba(170,120,80,0.75)',
    station: { fill: 'rgba(61,139,253,0.14)', stroke: '#9ec5ff' } as FillStroke,
    pillar: { pier: '#e8eaed', portal: '#ff9f0a', heavy: '#ff453a', L: '#bf5af2' },
    entrance: { stroke: '#7dffc0', fill: 'rgba(63,180,135,0.55)', bridge: 'rgba(63,180,135,0.3)', lift: 'rgba(127,208,255,0.8)' },
  },
  chunk: { line: 'rgba(255,90,200,0.7)', label: '#ff9be0' },
  issueError: { fill: 'rgba(255,59,48,0.3)', stroke: '#ff3b30' } as FillStroke,
  issuePillar: { fill: 'rgba(255,0,220,0.45)', stroke: '#ff00dc' } as FillStroke,
  issueWarning: { fill: 'rgba(255,194,71,0.18)', stroke: '#ffc247' } as FillStroke,
  selection: { accent: '#00e5ff', fill: 'rgba(0,229,255,0.16)', outline: 'rgba(10,12,15,0.9)' },
  handle: { vertex: '#ffffff', edge: 'rgba(255,255,255,0.55)', outline: '#0a0c0f' },
  snap: { vertex: '#ffd23f', edge: '#00e5ff', ortho: '#7dff7a', none: '#ffffff' },
  /** Dashed outline of a polygon being drawn. */
  drawing: '#ffd23f',
}
