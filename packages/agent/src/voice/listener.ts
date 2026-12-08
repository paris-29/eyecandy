// Microphone -> voice activity detection -> speech recognition, all offline.
// The mic is read with PipeWire's pw-record (16 kHz mono, 16-bit) so it works no
// matter which window has focus.

import { spawn, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { ASR_DIR, voiceDir } from './models.ts';

const require = createRequire(import.meta.url);
const sherpa = require('sherpa-onnx-node');

const RATE = 16000;
const WINDOW = 512;

type Vad = {
  acceptWaveform(s: Float32Array): void;
  isEmpty(): boolean;
  isDetected(): boolean;
  front(): { samples: Float32Array; start: number };
  pop(): void;
  reset(): void;
};

export class Listener {
  private rec: ChildProcess | null = null;
  private vad: Vad;
  private asr: {
    createStream(): { acceptWaveform(o: { sampleRate: number; samples: Float32Array }): void };
    decodeAsync(s: unknown): Promise<void>;
    getResult(s: unknown): { text: string };
  };
  private pending = new Float32Array(0);
  /** Start of the stream, until we know whether a file header comes first. */
  private head = Buffer.alloc(0);
  private headDone = false;
  private bigEndian = false;
  private odd: Buffer | null = null;
  /** DC-blocking filter state (some mics sit well off zero). */
  private dcX = 0;
  private dcY = 0;
  private talking = false;
  private talkStart = 0;
  /**
   * Her voice is playing until this time (ms). Speech heard meanwhile may be her own
   * voice from the speakers: it is flagged so the caller can tell (echo vs. you
   * talking over her).
   */
  playingUntil = 0;
  /** Called with each finished stretch of speech. */
  onSpeech: (samples: Float32Array, overlapsPlayback: boolean) => void = () => {};
  /** You started (true) or stopped (false) talking; not reported while she plays. */
  onTalking: (talking: boolean) => void = () => {};
  onError: (message: string) => void = () => {};

  constructor() {
    const dir = voiceDir();
    this.vad = new sherpa.Vad(
      {
        // 0.6 s of silence ends what you said: short enough to feel quick, long enough
        // for a breath mid-sentence.
        sileroVad: { model: `${dir}/silero_vad.onnx`, threshold: 0.5, minSilenceDuration: 0.6, minSpeechDuration: 0.25, windowSize: WINDOW, maxSpeechDuration: 20 },
        sampleRate: RATE,
        numThreads: 1,
      },
      30,
    );
    this.asr = new sherpa.OfflineRecognizer({
      featConfig: { sampleRate: RATE, featureDim: 80 },
      modelConfig: {
        moonshine: { encoder: `${dir}/${ASR_DIR}/encoder_model.ort`, mergedDecoder: `${dir}/${ASR_DIR}/decoder_model_merged.ort` },
        tokens: `${dir}/${ASR_DIR}/tokens.txt`,
        numThreads: 2,
      },
    });
  }

  get open(): boolean {
    return this.rec !== null;
  }

  start(): void {
    if (this.rec) return;
    this.vad.reset();
    this.pending = new Float32Array(0);
    this.talking = false;
    // --raw: plain samples. Without it pw-record writes an AU file to stdout (a ".snd"
    // header and big-endian samples), which reads as loud static.
    const rec = spawn('pw-record', ['--raw', '--rate', String(RATE), '--channels', '1', '--format', 's16', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
    this.head = Buffer.alloc(0);
    this.headDone = false;
    this.bigEndian = false;
    rec.stdout!.on('data', (chunk: Buffer) => this.feed(chunk));
    let err = '';
    rec.stderr!.on('data', (d) => (err += d));
    rec.on('error', (e) => this.onError(`microphone: ${e.message}`));
    rec.on('close', (code) => {
      if (this.rec === rec && code) this.onError(`microphone stopped (${err.trim().slice(0, 120) || code})`);
      if (this.rec === rec) this.rec = null;
    });
    this.rec = rec;
  }

  stop(): void {
    const r = this.rec;
    this.rec = null;
    r?.kill();
  }

  /** Older pw-record without --raw support: skip an AU or WAV header if one comes first. */
  private stripHeader(chunk: Buffer): Buffer | null {
    if (this.headDone) return chunk;
    this.head = Buffer.concat([this.head, chunk]);
    if (this.head.length < 48) return null;
    this.headDone = true;
    let skip = 0;
    if (this.head.toString('latin1', 0, 4) === '.snd') {
      skip = this.head.readUInt32BE(4); // AU: data offset, big-endian samples
      this.bigEndian = true;
    } else if (this.head.toString('latin1', 0, 4) === 'RIFF') {
      const data = this.head.indexOf('data', 12, 'latin1');
      skip = data >= 0 ? data + 8 : 44;
    }
    return this.head.subarray(skip);
  }

  private feed(raw: Buffer) {
    let chunk = this.stripHeader(raw);
    if (!chunk) return;
    if (this.odd) {
      chunk = Buffer.concat([this.odd, chunk]);
      this.odd = null;
    }
    const n = Math.floor(chunk.length / 2);
    if (chunk.length % 2) this.odd = chunk.subarray(chunk.length - 1);
    const f = new Float32Array(this.pending.length + n);
    f.set(this.pending);
    for (let i = 0; i < n; i++) {
      const x = (this.bigEndian ? chunk.readInt16BE(i * 2) : chunk.readInt16LE(i * 2)) / 32768;
      this.dcY = x - this.dcX + 0.995 * this.dcY;
      this.dcX = x;
      f[this.pending.length + i] = this.dcY;
    }
    let off = 0;
    const now = Date.now();
    const playing = now < this.playingUntil;
    for (; off + WINDOW <= f.length; off += WINDOW) this.vad.acceptWaveform(f.subarray(off, off + WINDOW));
    this.pending = f.slice(off);
    const detected = this.vad.isDetected();
    if (detected && !this.talking) {
      this.talking = true;
      this.talkStart = now;
      if (!playing) this.onTalking(true);
    } else if (!detected && this.talking) {
      this.talking = false;
      this.onTalking(false);
    }
    while (!this.vad.isEmpty()) {
      const seg = this.vad.front();
      this.vad.pop();
      // Started while she was playing (or within a moment of it ending)?
      const overlaps = this.talkStart < this.playingUntil + 300;
      this.onSpeech(new Float32Array(seg.samples), overlaps);
    }
  }

  /**
   * Speech to text. Moonshine fails (returns nothing) on more than ~9 s at once, so
   * longer speech is cut into pieces of at most 8 s, each at the quietest moment
   * (a pause between words) in its last 3 s.
   */
  async transcribe(samples: Float32Array): Promise<string> {
    const MAX = 8 * RATE;
    const texts: string[] = [];
    let start = 0;
    while (start < samples.length) {
      let end = samples.length;
      if (end - start > MAX) {
        end = start + MAX;
        let best = end;
        let quiet = Infinity;
        const win = Math.round(0.03 * RATE);
        for (let at = start + MAX - 3 * RATE; at + win <= start + MAX; at += win / 2) {
          let e = 0;
          for (let i = at; i < at + win; i++) e += samples[i] * samples[i];
          if (e < quiet) {
            quiet = e;
            best = at + (win >> 1);
          }
        }
        end = best;
      }
      const st = this.asr.createStream();
      st.acceptWaveform({ sampleRate: RATE, samples: samples.subarray(start, end) });
      await this.asr.decodeAsync(st);
      const t = this.asr.getResult(st).text.trim();
      if (t) texts.push(t);
      start = end;
    }
    return texts.join(' ');
  }
}

const WAKE_LEAD = new Set(['hey', 'hi', 'hello', 'ok', 'okay', 'yo', 'oi', 'hiya', 'he', 'hay', 'a', 'eh', 'so']);

/** A loose sound-alike key: "Nyx", "nix", "nicks", "Knicks" all become "niks". */
function soundKey(w: string): string {
  return w
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/^k(?=n)/, '')
    .replace(/ck|x/g, 'ks')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/ph/g, 'f')
    .replace(/y/g, 'i')
    .replace(/(.)\1+/g, '$1');
}

function close(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  // One edit apart.
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1);
}

/** Consonant outline: "niks" -> "nks", "nekst" (next) -> "nkst". */
const skeleton = (k: string) => k[0] + k.slice(1).replace(/[aeiou]/g, '');

/**
 * "Hey Nyx, what's the time?" -> { woke: true, rest: "what's the time?" }
 * A close match ("Nix", "Knicks") may open the sentence; a looser sound-alike
 * ("next", "necks", what recognisers often hear for a short name) counts only
 * right after a greeting ("hey next ...").
 */
export function matchWake(text: string, names: string[]): { woke: boolean; rest: string } {
  const words = text.split(/\s+/).filter(Boolean);
  const keys = names.map(soundKey).filter(Boolean);
  for (let i = 0; i < Math.min(3, words.length); i++) {
    const k = soundKey(words[i]);
    if (!k) continue;
    const lead = i > 0 && WAKE_LEAD.has(words[i - 1].toLowerCase().replace(/[^a-z]/g, ''));
    const strict = keys.some((n) => close(n, k));
    const loose = keys.some((n) => {
      const a = skeleton(n);
      const b = skeleton(k);
      // Same outline, or one extra sound at the end ("nks" ~ "nkst").
      return a.length >= 3 && (a === b || (b.length === a.length + 1 && b.startsWith(a)) || (a.length === b.length + 1 && a.startsWith(b)));
    });
    if ((strict && (i === 0 || lead)) || (loose && lead)) {
      return { woke: true, rest: words.slice(i + 1).join(' ').replace(/^[,.!?\s]+/, '') };
    }
  }
  return { woke: false, rest: '' };
}

const words = (t: string) => t.toLowerCase().replace(/[^a-z0-9' ]/g, ' ').split(/\s+/).filter((w) => w.length > 2);

/**
 * Is this (heard while she was talking) just her own voice coming back through the
 * speakers? True when nearly all of its words are words she just said.
 */
export function isEcho(heard: string, recentlySaid: string): boolean {
  const w = words(heard);
  if (!w.length) return true;
  const said = new Set(words(recentlySaid));
  const novel = w.filter((x) => !said.has(x));
  return novel.length < 2 || novel.length / w.length < 0.5;
}

const STOP_KEYS = new Set(['stop', 'wait', 'nevermind', 'hold', 'hang', 'shush', 'shh', 'quiet', 'enough', 'cancel', 'pause', 'shut', 'never']);
const STOP_FILL = new Set([...STOP_KEYS, 'mind', 'on', 'up', 'be', 'ok', 'okay', 'please', 'talking', 'it', 'that', 'now', 'a', 'sec', 'second', 'moment', 'no', 'oh', 'um', 'uh']);

/** "Stop", "wait, never mind", "hold on a sec", "okay, be quiet"... and nothing else. */
export function isStop(text: string): boolean {
  const w = text.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean);
  return w.length > 0 && w.length <= 7 && w.some((x) => STOP_KEYS.has(x)) && w.every((x) => STOP_FILL.has(x));
}
