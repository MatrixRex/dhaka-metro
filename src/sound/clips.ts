import { sounding } from './now-playing.ts'

// The door and departure sounds. tools/audio/doors.py builds them. The beeps come from the
// platform's doors, outside the train; the air, slide, thump and chimes are the train's own.
export const DOOR_CLIPS = {
  open: '/audio/train/door-open.ogg',
  close: '/audio/train/door-close.ogg',
  platformOpen: '/audio/train/platform-open.ogg',
  platformClose: '/audio/train/platform-close.ogg',
}
export const THUMP_CLIP = '/audio/train/departure-thump.ogg'

/** Above this the car's body takes off the platform beeps, Hz; open doors raise it. */
const BODY_CUTOFF = 3500

/**
 * Loads the clips, and plays them into `output` as last set by `hear`. The platform's beeps and the
 * departure thump can be sent elsewhere.
 */
export function createClips(ctx: AudioContext, output: AudioNode, split: { platform?: AudioNode; thump?: AudioNode } = {}) {
  function level(to: AudioNode) {
    const node = ctx.createGain()
    node.connect(to)
    return node
  }
  const gain = level(output)
  const outer = split.platform ? level(split.platform) : gain
  const thump = split.thump ? level(split.thump) : gain
  // Platform sounds go through the car's body to a listener inside.
  const body = ctx.createBiquadFilter()
  body.type = 'lowpass'
  body.frequency.value = 20000
  const platform = ctx.createGain()
  body.connect(platform).connect(outer)
  const buffers = new Map<string, AudioBuffer>()
  const targets = new Map<AudioParam, number>()
  const ramp = (param: AudioParam, value: number) => {
    if (targets.get(param) === value) return
    targets.set(param, value)
    param.setTargetAtTime(value, ctx.currentTime, 0.05)
  }
  for (const url of [...Object.values(DOOR_CLIPS), THUMP_CLIP])
    void fetch(url)
      .then((response) => response.arrayBuffer())
      .then((data) => ctx.decodeAudioData(data))
      .then((buffer) => buffers.set(url, buffer))
      .catch(() => {})
  function play(url: string) {
    const buffer = buffers.get(url)
    if (!buffer) return
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(url === DOOR_CLIPS.platformOpen || url === DOOR_CLIPS.platformClose ? body : url === THUMP_CLIP ? thump : gain)
    source.start()
    sounding(url, ctx.currentTime, ctx.currentTime + buffer.duration)
  }
  return {
    /**
     * `level` for everything; `inside` the train, platform sounds are down to `through` of
     * themselves and dulled, until the doors are open (`open`, 0 to 1).
     */
    hear(level: number, inside: boolean, open: number, through: number) {
      for (const node of [gain, outer, thump]) ramp(node.gain, level)
      ramp(platform.gain, inside ? through + (1 - through) * open : 1)
      ramp(body.frequency, inside ? BODY_CUTOFF * (20000 / BODY_CUTOFF) ** open : 20000)
    },
    play,
    /** Both doors' sounds as they start to open or to close. */
    doors(opening: boolean) {
      play(opening ? DOOR_CLIPS.platformOpen : DOOR_CLIPS.platformClose)
      play(opening ? DOOR_CLIPS.open : DOOR_CLIPS.close)
    },
  }
}
