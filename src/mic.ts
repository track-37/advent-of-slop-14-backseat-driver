// Microphone loudness input. No speech recognition, no recording: raw RMS per
// frame, all processing off (echo cancellation / noise suppression / AGC would
// flatten the dynamics of a yell), calibrated once against the room's noise floor.

export type MicStatus = 'off' | 'requesting' | 'calibrating' | 'running' | 'denied' | 'unsupported';

// Loudness the game treats as "full yell". RMS of a shout at arm's length from
// a laptop mic lands somewhere around 0.15-0.3; anything above this reads 100%.
export const SCREAM_REF = 0.22;

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

// Maps a raw RMS to the 0..1 the meter and the driver AI use.
export function mapLevel(rms: number): number {
  return clamp01(rms / SCREAM_REF);
}

export class Mic {
  status: MicStatus = 'off';
  /** Smoothed loudness 0..1 (fast attack, slow decay). */
  level = 0;
  /** Raw RMS of the current frame. */
  raw = 0;
  /** RMS above which a frame counts as a yell. */
  threshold = 0;
  /** True while the current frame is above the threshold. */
  yell = false;
  /** Threshold mapped through mapLevel, so the meter can draw the tick. */
  thresholdPct = 0;
  /** DOMException name of the last failure, for honest error messages. */
  lastError: string | null = null;

  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private stream: MediaStream | null = null;
  private buf: Float32Array<ArrayBuffer> | null = null;
  private calib: number[] = [];
  private calibEnd = 0;

  async start(): Promise<void> {
    if (this.status === 'running' || this.status === 'requesting') return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.status = 'unsupported';
      return;
    }
    this.status = 'requesting';
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (err) {
      this.lastError = err instanceof Error ? err.name : String(err);
      this.status = 'denied';
      return;
    }
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor === undefined) {
      this.status = 'unsupported';
      return;
    }
    this.ctx = new Ctor();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    const source = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0; // we smooth ourselves
    source.connect(this.analyser);
    this.buf = new Float32Array(this.analyser.fftSize);
    this.calib = [];
    this.calibEnd = performance.now() + 1200;
    this.status = 'calibrating';
  }

  /** Call once per frame. */
  update(): void {
    const analyser = this.analyser;
    const buf = this.buf;
    if (analyser === null || buf === null) return;
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i] ?? 0;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / buf.length);
    this.raw = rms;

    if (this.status === 'calibrating') {
      this.calib.push(rms);
      if (performance.now() >= this.calibEnd) {
        // Noise floor: mean of the quiet window, with a little headroom.
        let mean = 0;
        for (const v of this.calib) mean += v;
        mean /= Math.max(1, this.calib.length);
        this.threshold = Math.max(mean * 3, mean + 0.015, 0.02);
        this.thresholdPct = mapLevel(this.threshold);
        this.status = 'running';
      }
      return;
    }
    if (this.status !== 'running') return;

    this.yell = rms > this.threshold;
    const target = mapLevel(rms);
    // Fast attack so a yell registers instantly, slow decay so safety lingers.
    const k = target > this.level ? 0.5 : 0.06;
    this.level += (target - this.level) * k;
  }

  stop(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close();
    this.stream = null;
    this.ctx = null;
    this.analyser = null;
    this.buf = null;
    this.status = 'off';
    this.level = 0;
    this.yell = false;
  }
}