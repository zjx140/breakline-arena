// Synthetic arcade effects. Shape the existing white noise into a bright
// attack, softer low pulse and (for some classes) a delayed burst of texture.
// Values describe the game mix, independent of the simulation's fire rate.
const sounds = {
  rifle:   {duration:.198, edge:5100, body: 510, echo:.031, weight:.30, level:.52},
  smg:     {duration:.096, edge:7400, body:1250, echo:0,    weight:0,   level:.39},
  sniper:  {duration:.463, edge:8500, body: 325, echo:.115, weight:.45, level:.64},
  shotgun: {duration:.333, edge:3400, body: 780, echo:.057, weight:.54, level:.62},
  heavy:   {duration:.225, edge:2100, body: 260, echo:.036, weight:.72, level:.52},
  pistol:  {duration:.146, edge:6100, body: 860, echo:.021, weight:.60, level:.46}
}

// Cache alternate takes for repeated shots. Playback only needs a source
// and gain node; no filter graph or per-frame scheduling on the audio thread.
const banks = new WeakMap()

function synth(ctx, noise, shape, quiet, take) {
  const hz = ctx.sampleRate
  const duration = shape.duration * (quiet ? .60 : 1)
  const out = ctx.createBuffer(1, Math.ceil(duration * hz), hz)
  const samples = out.getChannelData(0)
  const white = noise.getChannelData(0)
  const offset = Math.floor(white.length * take / 3)
  const pole = freq => 1 - Math.exp(-2 * Math.PI * freq / hz)
  const edgeRate = pole(shape.edge * (quiet ? .19 : 1))
  const bodyRate = pole(shape.body * (quiet ? .58 : 1))
  const bassRate = pole(70)
  const delay = shape.echo * (quiet ? .6 : 1)
  let edge = 0, body = 0, bass = 0, peak = 0
  for (let i = 0; i < samples.length; i++) {
    const t = i / hz, phase = t / duration
    const w = white[(offset+i) % white.length]
    edge += (w-edge) * edgeRate
    body += (w-body) * bodyRate
    bass += (body-bass) * bassRate
    const attack = Math.min(1, t / (quiet ? .0025 : .0007))
    const splash = Math.exp(-phase * (quiet ? 14 : 9))
    const bounce = t > delay ? shape.weight * Math.exp(-14 * (t-delay) / duration)
      * Math.min(1,(t-delay)*900) * (quiet ? .3 : 1) : 0
    const pulse = Math.exp(-5 * phase)
    const bright = (edge-body) * (splash + .4*bounce) * (quiet ? .27 : .72)
    samples[i] = (bright + (body-bass) * (pulse+bounce)) * attack * (1-phase)
    peak = Math.max(peak, Math.abs(samples[i]))
  }
  const level = shape.level * (quiet ? .28 : 1) / Math.max(peak, .001)
  for (let i=0; i<samples.length; i++) samples[i] *= level
  return out
}

export function playShot(ctx, noise, kind, quiet, gain=1, output=ctx?.destination) {
  if (!ctx || !noise || !Object.hasOwn(sounds,kind) || !Number.isFinite(gain) || gain<=0) return false
  let bank = banks.get(ctx)
  if (!bank || bank.noise !== noise) {
    bank = {noise, clips:new Map()}
    banks.set(ctx,bank)
  }
  const key = kind + (quiet ? '-quiet' : '')
  let clip = bank.clips.get(key)
  if (!clip) {
    clip = {next:0, takes:[]}
    bank.clips.set(key,clip)
  }
  const take = clip.next++ % 3
  const source = ctx.createBufferSource(), volume = ctx.createGain()
  source.buffer = clip.takes[take] ??= synth(ctx,noise,sounds[kind],quiet,take)
  volume.gain.value = Math.min(1,gain)
  source.connect(volume).connect(output)
  source.start()
  return true
}
