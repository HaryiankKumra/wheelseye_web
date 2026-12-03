/** Short tones through the Web Audio API. Browsers allow sound only after the user has clicked the page. */
let ctx: AudioContext | null = null;

export function beep(times: number, freq = 880, durationS = 0.14, gapS = 0.22, volume = 0.15): void {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    for (let i = 0; i < times; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.value = volume;
      osc.connect(gain).connect(ctx.destination);
      const t0 = ctx.currentTime + i * gapS;
      osc.start(t0);
      osc.stop(t0 + durationS);
    }
  } catch {
    // Sound is a convenience; the on-screen state still changes.
  }
}
