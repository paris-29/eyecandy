// Little cute and funny things she does now and then on her own (or when the assistant
// asks): blow a kiss, hum a tune, peekaboo, a little dance, a sneeze. Each is a short
// timed act built from pose offsets, arm IK and the face, like the other layers.

import type { ArmIK } from './ik';
import type { Face } from './face';
import type { Pose } from './pose';

export type Antic = 'blowKiss' | 'hum' | 'peekaboo' | 'dance' | 'sneeze';
export const ANTICS: readonly Antic[] = ['blowKiss', 'hum', 'peekaboo', 'dance', 'sneeze'];

const LENGTH: Record<Antic, number> = { blowKiss: 2.2, hum: 5, peekaboo: 3, dance: 5.5, sneeze: 2.2 };

export interface AnticHooks {
  hearts(): void;
  note(): void;
  say(text: string): void;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
/** 0 -> 1 over [a, b], then 1 -> 0 over [c, d]. */
const env = (t: number, a: number, b: number, c: number, d: number) => smooth(clamp01((t - a) / (b - a))) * (1 - smooth(clamp01((t - c) / (d - c))));

export class Antics {
  private kind: Antic | null = null;
  private t0 = 0;
  private fired = new Set<string>();
  private next = 0;

  constructor(private hooks: AnticHooks) {}

  get busy(): boolean {
    return this.kind !== null;
  }

  /** Which hands it uses now (typing and other layers yield them). */
  get handsBusy(): { left: boolean; right: boolean } {
    const k = this.kind;
    return { left: k === 'peekaboo' || k === 'dance', right: k === 'peekaboo' || k === 'dance' || k === 'blowKiss' || k === 'sneeze' };
  }

  /** Starts one on the next frame (with that frame's clock). */
  play(kind: Antic, _now?: number): void {
    this.kind = kind;
    this.t0 = -1;
    this.fired.clear();
  }

  stop(): void {
    this.kind = null;
  }

  /**
   * On her own, now and then: every ~50-110 s (livelier characters more often), only when
   * `allowed` (idle, not held, not hiding...). `standing` allows the dance.
   */
  maybeStart(now: number, energy: number, allowed: boolean, standing: boolean): void {
    if (this.next === 0) this.next = now + 40 + Math.random() * 40;
    if (!allowed || this.kind || now < this.next) return;
    this.next = now + (50 + Math.random() * 60) * (1.4 - 0.8 * energy);
    const pool = ANTICS.filter((k) => standing || k !== 'dance');
    this.play(pool[Math.floor(Math.random() * pool.length)], now);
  }

  private once(key: string, fn: () => void) {
    if (this.fired.has(key)) return;
    this.fired.add(key);
    fn();
  }

  update(now: number, dt: number, pose: Pose, ik: ArmIK, face: Face): void {
    const k = this.kind;
    if (!k) return;
    if (this.t0 < 0) this.t0 = now;
    const t = now - this.t0;
    if (t > LENGTH[k]) {
      this.kind = null;
      return;
    }
    switch (k) {
      case 'blowKiss': {
        // Right hand to her lips, a little kiss, then the hand opens out toward you.
        const toLips = env(t, 0, 0.45, 0.9, 1.25);
        const out = env(t, 0.9, 1.2, 1.6, 2.1);
        if (toLips > 0.01) ik.request('right', { frame: 'head', pos: [-0.02, -0.08, 0.1], pole: [-1, -0.6, -0.2], weight: toLips, exit: 'front' });
        if (out > 0.01) ik.request('right', { frame: 'chest', pos: [-0.12, 0.22, 0.42], pole: [-1, -0.3, -0.3], weight: out, exit: 'front' });
        face.want('ou', 0.6 * toLips);
        if (t > 0.5 && t < 0.95) face.want('blinkRight', 1); // a wink with the kiss
        face.want('happy', 0.5 * out);
        if (t > 1.15) this.once('hearts', () => this.hooks.hearts());
        break;
      }
      case 'hum': {
        // Eyes closed, swaying, a tune hummed through her nose: notes float up.
        const w = env(t, 0, 0.6, 4.3, 5);
        pose.add('head', 0, Math.sin(t * 2.4) * 0.08 * w, Math.sin(t * 2.4) * 0.07 * w);
        pose.add('spine', 0, 0, Math.sin(t * 2.4) * 0.03 * w);
        face.wantLid(0.85 * w);
        face.want('relaxed', 0.5 * w);
        face.want('ou', (0.15 + 0.1 * Math.sin(t * 7)) * w);
        if (w > 0.5 && Math.random() < dt * 1.8) this.hooks.note();
        break;
      }
      case 'peekaboo': {
        // Both hands over her eyes... then open, with a happy face.
        const cover = env(t, 0, 0.4, 1.5, 1.8);
        const open = env(t, 1.55, 1.8, 2.5, 3);
        ik.request('left', { frame: 'head', pos: [0.045, 0.02, 0.1], pole: [1, -0.6, -0.2], weight: cover, exit: 'front' });
        ik.request('right', { frame: 'head', pos: [-0.045, 0.02, 0.1], pole: [-1, -0.6, -0.2], weight: cover, exit: 'front' });
        ik.request('left', { frame: 'head', pos: [0.17, 0.02, 0.08], pole: [1, -0.5, -0.3], weight: open, exit: 'side' });
        ik.request('right', { frame: 'head', pos: [-0.17, 0.02, 0.08], pole: [-1, -0.5, -0.3], weight: open, exit: 'side' });
        pose.add('head', 0.08 * cover - 0.05 * open, 0, 0);
        face.want('happy', open);
        face.want('aa', 0.4 * open);
        if (t > 1.6) this.once('boo', () => this.hooks.say('Peekaboo!'));
        break;
      }
      case 'dance': {
        // A little dance: hips and shoulders on the beat, arms out swinging, a bounce.
        const w = env(t, 0, 0.5, 4.8, 5.5);
        const b = t * Math.PI * 2 * 1.9; // ~114 BPM
        pose.add('hips', 0, Math.sin(b / 2) * 0.12 * w, Math.sin(b / 2) * 0.06 * w);
        pose.add('spine', 0, -Math.sin(b / 2) * 0.1 * w, -Math.sin(b / 2) * 0.05 * w);
        pose.add('head', Math.max(0, Math.sin(b)) * 0.06 * w, 0, Math.sin(b / 2) * 0.08 * w);
        const swing = Math.sin(b / 2);
        ik.request('left', { frame: 'chest', pos: [0.32, 0.12 + 0.1 * swing, 0.18], pole: [1, -0.4, -0.2], weight: w, exit: 'side' });
        ik.request('right', { frame: 'chest', pos: [-0.32, 0.12 - 0.1 * swing, 0.18], pole: [-1, -0.4, -0.2], weight: w, exit: 'side' });
        face.want('happy', 0.6 * w);
        if (w > 0.6 && Math.random() < dt * 1.2) this.hooks.note();
        break;
      }
      case 'sneeze': {
        // Ah... ah... (head back, eyes squeezing) — choo! (forward jerk), then a sniff.
        const build = env(t, 0, 0.9, 1.0, 1.05);
        const jerk = env(t, 1.0, 1.08, 1.2, 1.6);
        pose.add('head', -0.16 * build + 0.32 * jerk, 0, 0);
        pose.add('spine', -0.05 * build + 0.12 * jerk, 0, 0);
        ik.request('right', { frame: 'head', pos: [-0.02, -0.07, 0.11], pole: [-1, -0.6, -0.2], weight: env(t, 0.8, 1.0, 1.5, 1.9), exit: 'front' });
        face.wantLid(0.6 * build + jerk);
        face.want('aa', 0.6 * build);
        face.want('surprised', 0.3 * build);
        if (t > 1.0) this.once('choo', () => this.hooks.say('Achoo!'));
        if (t > 1.6) face.want('relaxed', 0.4);
        break;
      }
    }
  }
}
