// What the train says, and when: the clips of each announcement, and the moments of a run that
// call for one. No Web Audio here, so it can be tested on its own.

/** Stations whose one recording of the name serves both languages. */
const SHARED = new Set([
  'uttara-center', 'pallabi', 'kazipara', 'shewrapara', 'agargaon', 'bijoy-shoroni',
  'farmgate', 'karwan-bazar', 'shahbagh', 'motijheel',
])
const LANGUAGES = ['bn', 'en'] as const

export type Cue = 'destination' | 'next-station' | 'station' | 'doors' | 'mind-gap' | 'stand-clear' | 'thank-you'
export const CUES: Cue[] = ['destination', 'next-station', 'station', 'doors', 'mind-gap', 'stand-clear', 'thank-you']

const slug = (station: string) => station.toLowerCase().replaceAll(' ', '-')

export type Line = { cue: Cue; station: string }

/**
 * The clips of announcements said together, as on the real train: every line in Bangla, then every
 * line in English. One list of clips for each line.
 */
export function sentences(lines: Line[], side: 'left' | 'right' = 'left'): string[][] {
  return LANGUAGES.flatMap((lang) => lines.map(({ cue, station }) => {
    const name = slug(station)
    const said = SHARED.has(name) ? `shared/${name}` : `${lang}/${name}`
    if (cue === 'destination' || cue === 'next-station') return [`${lang}/${cue}`, said]
    if (cue === 'station') return [said]
    if (cue === 'doors') return [`${lang}/doors`, `${lang}/${side}`]
    return [`${lang}/${cue}`]
  }))
}

/** What of a running train the announcements follow. */
export type Run = { from: number; to: number; next: number; speed: number; distance: number; doors: number; dwell: number; complete: boolean }

/** How far before the stop the train says which doors will open, m. */
const DOORS_AHEAD = 350
/** The warning to stand clear starts with this much of the stop left, after the doors' own tune, s. */
const WARN_AT = 6.2

/** Watches a run, and gives the announcements that have just come due, each group said together. */
export function createWatch() {
  let departed = -1
  let arriving = -1
  let warned = false
  return (run: Run): { cue: Cue; station: number }[][] => {
    const due: { cue: Cue; station: number }[][] = []
    const line = (cue: Cue, station = run.next) => ({ cue, station })
    if (!run.complete && run.speed > 5 && departed !== run.next && run.distance > 0) {
      departed = run.next
      due.push([line('destination', run.to), line('next-station')])
    }
    if (!run.complete && run.speed > 5 && arriving !== run.next && run.distance > 0 && run.distance < DOORS_AHEAD) {
      arriving = run.next
      // Everything for the arrival is said before it, with thanks at the end of the line.
      due.push([line('station'), line('doors'), line('mind-gap'), ...(run.next === run.to ? [line('thank-you')] : [])])
    }
    // Late in the stop, so that it is heard just before they close; not at the end of the line.
    if (run.doors < 1) warned = false
    else if (!warned && run.dwell <= WARN_AT && run.next !== run.to) {
      warned = true
      due.push([line('stand-clear')])
    }
    return due
  }
}
