import type { Channel, Face } from './face';
import type { ArmIK } from './ik';
import { envelope, type Pose } from './pose';

/** Emotions the avatar can show. The same words are the persona's emotion tags. */
export const EMOTIONS = [
  'neutral',
  'happy',
  'excited',
  'relaxed',
  'shy',
  'surprised',
  'sad',
  'angry',
  'pout',
  'sleepy',
  'thinking',
  'confused',
  'smug',
  'wink',
  'bored',
] as const;
export type EmotionTag = (typeof EMOTIONS)[number];
export type Gaze = 'down' | 'up' | 'away';

type Gesture =
  | 'nod'
  | 'bounce'
  | 'sway'
  | 'shy'
  | 'startle'
  | 'droop'
  | 'shake'
  | 'turnAway'
  | 'tilt'
  | 'puzzled'
  | 'chinUp'
  | 'sigh';

interface Recipe {
  /** Expression weights at full intensity. */
  face: Partial<Record<Channel, number>>;
  /** Resting eyelid lowering, 0..1. */
  lid?: number;
  gaze?: Gaze;
  gesture?: Gesture;
  /** Seconds. */
  dur: number;
}

/** Each emotion as a mix of the standard VRM presets plus eyelids, gaze and a small gesture. */
const RECIPES: Record<EmotionTag, Recipe> = {
  neutral: { face: {}, dur: 0.1 },
  happy: { face: { happy: 0.9 }, gesture: 'nod', dur: 2.2 },
  excited: { face: { happy: 1, aa: 0.45 }, gesture: 'bounce', dur: 2 },
  relaxed: { face: { relaxed: 0.8 }, gesture: 'sway', dur: 2.6 },
  shy: { face: { happy: 0.35, relaxed: 0.2 }, lid: 0.2, gaze: 'down', gesture: 'shy', dur: 2.8 },
  surprised: { face: { surprised: 1, oh: 0.35 }, gesture: 'startle', dur: 1.4 },
  sad: { face: { sad: 0.85 }, lid: 0.25, gaze: 'down', gesture: 'droop', dur: 3 },
  angry: { face: { angry: 0.95 }, gesture: 'shake', dur: 2.2 },
  pout: { face: { angry: 0.45, ou: 0.55 }, gaze: 'away', gesture: 'turnAway', dur: 2.6 },
  sleepy: { face: { relaxed: 0.25 }, lid: 0.65, gesture: 'droop', dur: 3.5 },
  thinking: { face: { ou: 0.3 }, lid: 0.1, gaze: 'up', gesture: 'tilt', dur: 3 },
  confused: { face: { sad: 0.2, surprised: 0.25, ee: 0.2 }, gaze: 'up', gesture: 'puzzled', dur: 2.4 },
  smug: { face: { happy: 0.4, angry: 0.12 }, lid: 0.35, gesture: 'chinUp', dur: 2.4 },
  wink: { face: { happy: 0.5, blinkLeft: 1 }, gesture: 'tilt', dur: 1.2 },
  bored: { face: { relaxed: 0.25, sad: 0.25 }, lid: 0.4, gaze: 'away', gesture: 'sigh', dur: 3 },
};

interface Playing {
  tag: EmotionTag;
  start: number;
  dur: number;
  intensity: number;
  side: number;
}

/**
 * Plays emotions: face (through Face), eyelids, a gaze direction for the look-at,
 * and a small body gesture layered on the pose. One emotion plays at a time; a new
 * one replaces it.
 */
export class Emotions {
  private playing: Playing | null = null;

  constructor(
    private face: Face,
    private ik: ArmIK,
  ) {}

  /** `intensity` 0..1 scales the face and gesture; `seconds` overrides the default length. */
  show(tag: EmotionTag, now: number, intensity = 1, seconds?: number): void {
    if (tag === 'neutral') {
      this.playing = null;
      this.face.clear();
      return;
    }
    const r = RECIPES[tag];
    const dur = seconds ?? r.dur;
    this.playing = { tag, start: now, dur, intensity, side: Math.random() < 0.5 ? -1 : 1 };
    for (const [c, v] of Object.entries(r.face) as Array<[Channel, number]>) {
      this.face.show(c, v * intensity, dur, now);
    }
  }

  get current(): EmotionTag | null {
    return this.playing?.tag ?? null;
  }

  /** Where the eyes should look instead of the cursor, with a weight, or null. */
  gaze(now: number): { dir: Gaze; side: number; weight: number } | null {
    const p = this.playing;
    const g = p && RECIPES[p.tag].gaze;
    if (!p || !g) return null;
    return { dir: g, side: p.side, weight: envelope((now - p.start) / p.dur, 0.15, 0.25) };
  }

  update(now: number, pose: Pose): void {
    const p = this.playing;
    if (!p) return;
    const t = now - p.start;
    const prog = t / p.dur;
    if (prog >= 1) {
      this.playing = null;
      return;
    }
    const r = RECIPES[p.tag];
    const e = envelope(prog, 0.12, 0.25) * p.intensity;
    if (r.lid) this.face.wantLid(r.lid * e);
    const s = p.side;
    switch (r.gesture) {
      case 'nod': {
        const n = Math.max(0, Math.sin(Math.min(1, t / 0.9) * Math.PI * 2)) * 0.14 * e;
        pose.add('neck', n * 0.4);
        pose.add('head', n);
        break;
      }
      case 'bounce': {
        const b = Math.max(0, Math.sin(t * Math.PI * 4));
        pose.rootY += 0.025 * b * e;
        pose.add('leftShoulder', 0, 0, 0.12 * e);
        pose.add('rightShoulder', 0, 0, -0.12 * e);
        pose.add('head', 0, 0, Math.sin(t * Math.PI * 2) * 0.08 * e);
        break;
      }
      case 'sway':
        pose.add('spine', 0, 0, Math.sin(t * 2.2) * 0.05 * e);
        pose.add('head', 0, 0, -Math.sin(t * 2.2) * 0.06 * e);
        break;
      case 'shy': {
        // Head down and turned, shoulders up, hands brought together at the chest.
        pose.add('neck', 0.06 * e, 0.08 * s * e, 0);
        pose.add('head', 0.1 * e, 0.12 * s * e, 0.08 * s * e);
        pose.add('leftShoulder', 0, 0, 0.12 * e);
        pose.add('rightShoulder', 0, 0, -0.12 * e);
        this.ik.request('left', { frame: 'chest', pos: [0.02, -0.06, 0.12], pole: [1, -1, -0.3], weight: e, exit: 'front', layer: 0.03 });
        this.ik.request('right', { frame: 'chest', pos: [-0.03, -0.08, 0.12], pole: [-1, -1, -0.3], weight: e, exit: 'front' });
        break;
      }
      case 'startle':
        pose.add('spine', -0.12 * e);
        pose.add('head', -0.1 * e);
        pose.add('leftShoulder', 0, 0, 0.14 * e);
        pose.add('rightShoulder', 0, 0, -0.14 * e);
        break;
      case 'droop':
        pose.add('spine', 0.08 * e);
        pose.add('neck', 0.06 * e);
        pose.add('head', 0.12 * e);
        pose.add('leftShoulder', 0, 0, -0.06 * e);
        pose.add('rightShoulder', 0, 0, 0.06 * e);
        break;
      case 'shake':
        pose.add('head', -0.04 * e, Math.sin(t * 14) * 0.13 * Math.min(1, (p.dur - t) * 2) * e, 0);
        pose.add('spine', 0, 0.06 * s * e, 0);
        break;
      case 'turnAway':
        pose.add('neck', -0.03 * e, 0.15 * s * e, 0);
        pose.add('head', -0.06 * e, 0.25 * s * e, 0.05 * s * e);
        pose.add('spine', 0, 0.1 * s * e, 0);
        break;
      case 'tilt':
        pose.add('neck', 0, 0, 0.06 * s * e);
        pose.add('head', 0.03 * e, 0.05 * s * e, 0.18 * s * e);
        break;
      case 'puzzled':
        pose.add('neck', 0, 0, 0.06 * s * e);
        pose.add('head', 0, Math.sin(t * 3) * 0.06 * e, 0.2 * s * e);
        pose.add('leftShoulder', 0, 0, 0.08 * e);
        pose.add('rightShoulder', 0, 0, -0.08 * e);
        break;
      case 'chinUp':
        pose.add('head', -0.12 * e, 0.06 * s * e, 0.06 * s * e);
        pose.add('spine', -0.04 * e);
        break;
      case 'sigh': {
        // Shoulders rise on the in-breath, then drop with the head.
        const inBreath = Math.sin(Math.min(1, t / 1.2) * Math.PI);
        const after = t > 1.2 ? e : 0;
        pose.add('leftShoulder', 0, 0, (0.14 * inBreath - 0.06 * after) * e);
        pose.add('rightShoulder', 0, 0, (-0.14 * inBreath + 0.06 * after) * e);
        pose.add('head', 0.1 * after, 0.12 * s * after, 0);
        break;
      }
    }
  }
}
