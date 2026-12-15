// All sound is synthesised in WebAudio: engine, wind, tyre screech, horns and
// the crash. Nothing is recorded or loaded; the context is created on the
// first user gesture (the start button) per browser autoplay rules.

export interface GameAudio {
  /** Call from a user gesture. Idempotent. */
  init(): void;
  /** Per-frame mix: engine and wind follow speed. */
  set(speed: number, steer: number, brake: boolean): void;
  screech(intensity: number): void;
  horn(): void;
  crash(): void;
  yellAck(): void;
  /** Turn-signal tick, called at ~1.2 Hz while the driver signals a merge. */
  blinkerTick(): void;
  muted: boolean;
  toggleMute(): void;
}

export function createAudio(): GameAudio {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let engineGain: GainNode | null = null;
  let engineFilter: BiquadFilterNode | null = null;
  let oscA: OscillatorNode | null = null;
  let oscB: OscillatorNode | null = null;
  let windGain: GainNode | null = null;
  let noiseBuf: AudioBuffer | null = null;
  const api: GameAudio = {
    muted: false,
    init(): void {
      if (ctx !== null) return;
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor === undefined) return;
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = 0.8;
      master.connect(ctx.destination);

      // Engine: two detuned saws through a lowpass, gain follows speed.
      engineGain = ctx.createGain();
      engineGain.gain.value = 0;
      engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 500;
      oscA = ctx.createOscillator();
      oscA.type = 'sawtooth';
      oscA.frequency.value = 70;
      oscB = ctx.createOscillator();
      oscB.type = 'square';
      oscB.frequency.value = 35;
      oscA.connect(engineFilter);
      oscB.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(master);
      oscA.start();
      oscB.start();

      // Wind: looped noise through a bandpass.
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = noiseBuf;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 900;
      windFilter.Q.value = 0.6;
      windGain = ctx.createGain();
      windGain.gain.value = 0;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windSrc.start();
    },
    set(speed: number, steer: number, brake: boolean): void {
      if (ctx === null || engineGain === null || windGain === null) return;
      const t = ctx.currentTime;
      const rpm = 60 + speed * 3.2 + Math.abs(steer) * 20;
      oscA?.frequency.setTargetAtTime(rpm, t, 0.08);
      oscB?.frequency.setTargetAtTime(rpm * 0.5, t, 0.08);
      engineFilter?.frequency.setTargetAtTime(400 + speed * 22 + (brake ? -150 : 0), t, 0.1);
      engineGain.gain.setTargetAtTime(api.muted ? 0 : 0.035 + speed * 0.0012, t, 0.1);
      windGain.gain.setTargetAtTime(api.muted ? 0 : speed * 0.0011, t, 0.15);
    },
    screech(intensity: number): void {
      if (ctx === null || master === null || noiseBuf === null || api.muted) return;
      const t = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 1800;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.12 * intensity, t + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      src.start(t);
      src.stop(t + 0.55);
    },
    horn(): void {
      if (ctx === null || master === null || api.muted) return;
      const t = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.09, t + 0.03);
      gain.gain.setValueAtTime(0.09, t + 0.35);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
      gain.connect(master);
      for (const f of [311, 415]) {
        const osc = ctx.createOscillator();
        osc.type = 'square';
        osc.frequency.value = f;
        osc.connect(gain);
        osc.start(t);
        osc.stop(t + 0.65);
      }
    },
    crash(): void {
      if (ctx === null || master === null || noiseBuf === null || api.muted) return;
      const t = ctx.currentTime;
      // Impact: noise burst + a low thud + metallic clang partials.
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const nf = ctx.createBiquadFilter();
      nf.type = 'lowpass';
      nf.frequency.setValueAtTime(6000, t);
      nf.frequency.exponentialRampToValueAtTime(300, t + 0.7);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.5, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
      src.connect(nf);
      nf.connect(ng);
      ng.connect(master);
      src.start(t);
      src.stop(t + 1);
      const thud = ctx.createOscillator();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(110, t);
      thud.frequency.exponentialRampToValueAtTime(40, t + 0.4);
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(0.5, t);
      tg.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
      thud.connect(tg);
      tg.connect(master);
      thud.start(t);
      thud.stop(t + 0.55);
      for (const f of [620, 930, 1240]) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = f + Math.random() * 40;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.06, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
        osc.connect(g);
        g.connect(master);
        osc.start(t);
        osc.stop(t + 0.65);
      }
    },
    yellAck(): void {
      // A short confirmatory blip the first time a yell registers, so the
      // player knows the mic is heard.
      if (ctx === null || master === null || api.muted) return;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, t);
      osc.frequency.exponentialRampToValueAtTime(990, t + 0.12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.08, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      osc.connect(g);
      g.connect(master);
      osc.start(t);
      osc.stop(t + 0.22);
    },
    blinkerTick(): void {
      if (ctx === null || master === null || api.muted) return;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.value = 1500;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.05, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
      osc.connect(g);
      g.connect(master);
      osc.start(t);
      osc.stop(t + 0.05);
    },
    toggleMute(): void {
      api.muted = !api.muted;
      if (master !== null && ctx !== null) {
        master.gain.setTargetAtTime(api.muted ? 0 : 0.8, ctx.currentTime, 0.05);
      }
    },
  };
  return api;
}