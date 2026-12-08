// Plays her speech (WAV sentences from the voice sidecar) back to back with no gaps,
// and reads the sound as it plays so her mouth can follow it: how open (loudness) and
// which shape (where the energy sits in the spectrum: "oo" low, "ah" middle, "ee" high).

const b64ToBuffer = (b64: string) => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
};

export interface Mouth {
  /** 0..1 how open. */
  open: number;
  aa: number;
  ih: number;
  ou: number;
  ee: number;
  oh: number;
}

export class VoicePlayer {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private wave = new Float32Array(1024);
  private spec = new Float32Array(512);
  private sources = new Set<AudioBufferSourceNode>();
  private timers = new Set<number>();
  private endAt = 0;
  private decoding: Promise<void> = Promise.resolve();
  private generation = 0;
  private m: Mouth = { open: 0, aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
  /** Called when everything queued has finished playing. */
  onIdle: () => void = () => {};

  private audio(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.35;
      this.analyser.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  get speaking(): boolean {
    return this.sources.size > 0;
  }

  /** Queues a sentence; `onStart` runs when it starts playing (for captions). */
  enqueue(wavBase64: string, onStart?: () => void): void {
    const gen = this.generation;
    this.decoding = this.decoding.then(async () => {
      try {
        const ctx = this.audio();
        if (ctx.state === 'suspended') await ctx.resume();
        const buf = await ctx.decodeAudioData(b64ToBuffer(wavBase64));
        if (gen !== this.generation) return;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(this.analyser!);
        const start = Math.max(ctx.currentTime + 0.03, this.endAt);
        src.start(start);
        this.endAt = start + buf.duration;
        this.sources.add(src);
        src.onended = () => {
          this.sources.delete(src);
          if (!this.sources.size && gen === this.generation) this.onIdle();
        };
        if (onStart) {
          const t = window.setTimeout(() => {
            this.timers.delete(t);
            if (gen === this.generation) onStart();
          }, (start - ctx.currentTime) * 1000);
          this.timers.add(t);
        }
      } catch {
        /* a broken chunk is skipped */
      }
    });
  }

  stop(): void {
    this.generation++;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.sources.clear();
    this.endAt = 0;
  }

  /** The mouth right now (smoothed), for lip sync. */
  mouth(dt: number): Mouth {
    let open = 0;
    const target = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
    if (this.sources.size && this.analyser && this.ctx) {
      this.analyser.getFloatTimeDomainData(this.wave);
      let sum = 0;
      for (let i = 0; i < this.wave.length; i++) sum += this.wave[i] * this.wave[i];
      open = Math.min(1, Math.sqrt(sum / this.wave.length) * 5.5);
      if (open > 0.03) {
        this.analyser.getFloatFrequencyData(this.spec);
        const hz = this.ctx.sampleRate / this.analyser.fftSize;
        const band = (lo: number, hi: number) => {
          let e = 0;
          for (let i = Math.floor(lo / hz); i <= Math.ceil(hi / hz) && i < this.spec.length; i++) e += 10 ** (this.spec[i] / 10);
          return e;
        };
        const low = band(200, 700);
        const mid = band(700, 1600);
        const high = band(1800, 4000);
        const tot = low + mid + high + 1e-12;
        const h = high / tot;
        const l = low / tot;
        // Rough vowel guess from where the energy is.
        if (h > 0.35) {
          target.ee = h;
          target.ih = 0.5 * h;
        } else if (l > 0.7) {
          target.ou = l * 0.8;
          target.oh = l * 0.5;
        } else {
          target.aa = 1 - h;
          target.oh = 0.3 * l;
        }
      }
    }
    const k = (up: boolean) => 1 - Math.exp(-dt * (up ? 28 : 14));
    const m = this.m;
    m.open += (open - m.open) * k(open > m.open);
    for (const key of ['aa', 'ih', 'ou', 'ee', 'oh'] as const) m[key] += (target[key] - m[key]) * k(target[key] > m[key]);
    return m;
  }

  /** A soft two-note "got it" when she has understood you. */
  ack(): void {
    const ctx = this.audio();
    const t = ctx.currentTime + 0.01;
    for (const [i, f] of [660, 880].entries()) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t + i * 0.09);
      g.gain.linearRampToValueAtTime(0.07, t + i * 0.09 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0005, t + i * 0.09 + 0.16);
      o.connect(g).connect(ctx.destination);
      o.start(t + i * 0.09);
      o.stop(t + i * 0.09 + 0.18);
    }
  }
}
