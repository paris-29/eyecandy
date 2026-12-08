// Text to speech, offline: Kokoro v1.0 (sherpa-onnx, espeak-ng for pronunciation).
// Replies are spoken sentence by sentence while the assistant is still writing, so
// she starts talking about a second after the first sentence arrives.

import { createRequire } from 'node:module';
import { TTS_DIR, voiceDir } from './models.ts';

const require = createRequire(import.meta.url);
const sherpa = require('sherpa-onnx-node');

const EMOTION_TAG = /\[(neutral|happy|excited|relaxed|shy|surprised|sad|angry|pout|sleepy|thinking|confused|smug|wink|bored)\]/gi;

/** Makes text sound right: no code, links, markup or emotion tags. */
export function speakable(text: string): string {
  return text
    .replace(EMOTION_TAG, '')
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/`([^`\n]{1,24})`/g, '$1')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, 'a link')
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/(^|\s)[-*•]\s+/g, '$1')
    .replace(/(^|\s)\d+\.\s+(?=[A-Za-z])/g, '$1')
    .replace(/[*_#>|~]/g, '')
    .replace(/\s->\s/g, ' to ')
    .replace(/\s&\s/g, ' and ')
    .replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Splits text into sentences (for `say`, where the whole text is known). */
export function sentences(text: string): string[] {
  return (text.match(/[^.!?\n]+[.!?]+["')\]]*|[^.!?\n]+$/gm) ?? [text]).map((s) => s.trim()).filter((s) => /[a-z0-9]/i.test(s));
}

/**
 * Turns streamed reply text into speakable sentences as soon as each one is complete.
 * Skips code blocks; stops after `budget` characters (the panel has the rest).
 */
export class SentenceStream {
  private buf = '';
  private inCode = false;
  private spoken = 0;
  private cut = false;
  private first = true;
  constructor(
    private emit: (sentence: string) => void,
    private budget = 420,
  ) {}

  feed(delta: string): void {
    if (this.cut) return;
    this.buf += delta;
    for (;;) {
      if (this.inCode) {
        const end = this.buf.indexOf('```');
        if (end < 0) return;
        this.buf = this.buf.slice(end + 3).replace(/^[^\n]*\n?/, '');
        this.inCode = false;
        continue;
      }
      const fence = this.buf.indexOf('```');
      const head = fence >= 0 ? this.buf.slice(0, fence) : this.buf;
      // A sentence ends at . ! ? followed by a space or newline, or at a line break.
      let m = /[.!?]+["')\]]*\s|\n/.exec(head);
      // The very first piece may break at a comma, so she starts talking sooner.
      if (!m && this.first && head.length > 70) {
        const c = head.indexOf(', ', 28);
        if (c > 0) m = Object.assign([', '], { index: c }) as RegExpExecArray;
      }
      if (m) {
        this.out(head.slice(0, m.index + m[0].length));
        this.buf = this.buf.slice(m.index + m[0].length);
        continue;
      }
      if (fence >= 0) {
        this.out(head);
        this.buf = this.buf.slice(fence + 3);
        this.inCode = true;
        continue;
      }
      return;
    }
  }

  /** The reply is complete: speak whatever is left. */
  flush(): void {
    if (!this.inCode) this.out(this.buf);
    this.buf = '';
    this.inCode = false;
  }

  private out(raw: string) {
    if (this.cut) return;
    const s = speakable(raw);
    if (!/[a-z0-9]/i.test(s)) return;
    this.first = false;
    if (this.spoken + s.length > this.budget && this.spoken > 0) {
      this.cut = true;
      this.emit('The rest is on the panel.');
      return;
    }
    this.spoken += s.length;
    this.emit(s);
  }
}

export interface Audio {
  samples: Float32Array;
  sampleRate: number;
}

export class Speaker {
  private tts: { generateAsync(o: { text: string; sid: number; speed: number }): Promise<Audio>; numSpeakers: number };

  constructor() {
    const d = `${voiceDir()}/${TTS_DIR}`;
    this.tts = new sherpa.OfflineTts({
      model: {
        kokoro: { model: `${d}/model.onnx`, voices: `${d}/voices.bin`, tokens: `${d}/tokens.txt`, dataDir: `${d}/espeak-ng-data`, lang: 'en-us' },
        numThreads: 4,
      },
      maxNumSentences: 1,
    });
  }

  /**
   * Speaks one sentence (off the main thread). Silence at the edges is trimmed and a
   * natural pause added after it: longer after a full stop or question than a comma.
   */
  async sentence(text: string, voice: number, speed: number): Promise<Audio> {
    const sid = Math.max(0, Math.min(this.tts.numSpeakers - 1, Math.round(voice)));
    const a = await this.tts.generateAsync({ text, sid, speed });
    const x = a.samples;
    const loud = (v: number) => Math.abs(v) > 0.012;
    let s = 0;
    let e = x.length - 1;
    while (s < e && !loud(x[s])) s++;
    while (e > s && !loud(x[e])) e--;
    const pad = Math.round(a.sampleRate * 0.04);
    s = Math.max(0, s - pad);
    e = Math.min(x.length, e + pad);
    const pauseMs = /[?!]["')\]]*$/.test(text) ? 300 : /\.["')\]]*$/.test(text) ? 240 : /[,;:]$/.test(text) ? 90 : 160;
    const out = new Float32Array(e - s + Math.round((a.sampleRate * pauseMs) / 1000));
    out.set(x.subarray(s, e));
    return { samples: out, sampleRate: a.sampleRate };
  }
}
