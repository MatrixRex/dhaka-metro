// Which recordings are sounding, and until when, in the audio context's time: the players say, and the
// Studio's file list asks. Whether a channel's fader lets it be heard is the mixing desk's to say.

const names = new WeakMap<AudioBuffer, string>()
const spans = new Map<string, [from: number, to: number][]>()

/** Remembers which file a buffer came from. */
export function named(buffer: AudioBuffer, url: string) {
  names.set(buffer, url)
  return buffer
}

/** A file, or a buffer `named` from one, sounds from `from` to `to`. */
export function sounding(what: string | AudioBuffer | null, from: number, to = from + 0.2) {
  const url = typeof what === 'string' ? what : what && names.get(what)
  if (!url) return
  const list = spans.get(url) ?? []
  const last = list.at(-1)
  if (last && from >= last[0] && from <= last[1]) last[1] = Math.max(last[1], to)
  else list.push([from, to])
  // A few, for those booked ahead.
  if (list.length > 4) list.shift()
  spans.set(url, list)
}

/** Whether the file sounds at `time`, or did less than `hold` seconds before it. */
export const isSounding = (url: string, time: number, hold: number) =>
  spans.get(url)?.some(([from, to]) => from <= time && time < to + hold) ?? false
