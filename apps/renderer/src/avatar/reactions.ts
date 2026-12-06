import { envelope, type Pose } from './pose';
import { curlFingers } from './idle';
import { DEFAULT_BEHAVIOUR, type Behaviour } from '../shared/characters';
import type { Face } from './face';
import type { Effects } from '../ui/effects';

type Kind = 'pat' | 'poke' | 'angry' | 'wave' | 'nod' | 'land';
interface Active {
  kind: Kind;
  start: number;
  dur: number;
}
export interface ScreenPoint {
  x: number;
  y: number;
}

const POKE_WINDOW = 4; // seconds in which pokes add up toward annoyance
const TAU = Math.PI * 2;
const easeInOut = (x: number) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);
/** Ease out with a small overshoot past 1 (anticipation's mirror: the arm pops up). */
const easeOutBack = (x: number) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;

/** Short procedural reactions layered on top of the idle pose. */
export class Reactions {
  private active: Active[] = [];
  private pokes: number[] = [];
  private b: Behaviour = DEFAULT_BEHAVIOUR;

  constructor(
    private face: Face,
    private fx: Effects,
  ) {}

  private start(kind: Kind, dur: number, now: number) {
    const same = this.active.find((a) => a.kind === kind);
    if (same) {
      // Re-trigger: keep the motion going instead of restarting from zero.
      const p = (now - same.start) / same.dur;
      same.dur = Math.max(same.dur, (now - same.start) + dur * (p > 0.15 ? 0.85 : 1));
      return;
    }
    this.active.push({ kind, start: now, dur });
  }

  setBehaviour(b: Behaviour) {
    this.b = b;
  }

  /** The character's hello: wave, nod, or nothing. */
  greet(now: number) {
    if (this.b.greeting === 'wave') this.wave(now);
    else if (this.b.greeting === 'nod') this.nod(now);
  }

  /** How much each arm is driven by a reaction right now (IK yields to it). */
  armsBusy(now: number): { left: number; right: number } {
    let left = 0;
    let right = 0;
    for (const a of this.active) {
      const p = (now - a.start) / a.dur;
      const e = envelope(Math.min(1, Math.max(0, p)), 0.1, 0.25);
      if (a.kind === 'wave') right = Math.max(right, e);
      if (a.kind === 'angry' || a.kind === 'poke') {
        left = Math.max(left, e);
        right = Math.max(right, e);
      }
    }
    return { left, right };
  }

  isBusy(kind?: Kind): boolean {
    return kind ? this.active.some((a) => a.kind === kind) : this.active.length > 0;
  }

  pat(now: number, at: ScreenPoint) {
    if (this.isBusy('angry')) return;
    this.start('pat', 1.8, now);
    this.face.show(this.b.patMood, 1, 1.8, now);
    this.fx.hearts(at);
  }

  poke(now: number, at: ScreenPoint) {
    this.pokes = this.pokes.filter((t) => now - t < POKE_WINDOW);
    this.pokes.push(now);
    if (this.pokes.length >= this.b.pokeTolerance) {
      this.pokes = [];
      this.active = this.active.filter((a) => a.kind !== 'poke' && a.kind !== 'pat');
      this.start('angry', 2.8, now);
      this.face.show('angry', 1, 2.8, now);
      this.fx.anger(at);
      return;
    }
    this.start('poke', 0.9, now);
    this.face.show('surprised', 1, 0.7, now);
    this.face.show('oh', 0.5, 0.5, now);
    this.fx.exclaim(at);
  }

  wave(now: number) {
    this.start('wave', 2.8, now);
    this.face.show('happy', 0.85, 2.8, now);
    this.face.show('aa', 0.35, 0.6, now); // "hi!"
  }

  nod(now: number) {
    this.start('nod', 1.3, now);
    this.face.show('relaxed', 0.6, 1.3, now);
  }

  land(now: number) {
    this.start('land', 0.7, now);
    this.face.show('relaxed', 0.7, 1.0, now);
  }

  update(now: number, pose: Pose) {
    this.active = this.active.filter((a) => now - a.start < a.dur);
    for (const a of this.active) {
      const t = now - a.start;
      const p = t / a.dur;
      switch (a.kind) {
        case 'pat': {
          // Leans into the hand, head tilting side to side, shoulders up.
          const e = envelope(p, 0.12, 0.3);
          const tilt = Math.sin(t * TAU * 0.9) * 0.14;
          pose.add('neck', 0.06 * e, 0, tilt * 0.4 * e);
          pose.add('head', 0.1 * e, 0, tilt * e);
          pose.add('leftShoulder', 0, 0, 0.12 * e);
          pose.add('rightShoulder', 0, 0, -0.12 * e);
          pose.add('spine', 0, 0, -tilt * 0.15 * e);
          break;
        }
        case 'poke': {
          // Startled flinch: hop, arms and shoulders jerk up, head snaps back and aside.
          const e = envelope(p, 0.06, 0.6);
          pose.add('spine', -0.16 * e, 0, 0.06 * e);
          pose.add('chest', -0.08 * e);
          pose.add('neck', -0.08 * e, 0, -0.06 * e);
          pose.add('head', -0.14 * e, 0.12 * e, -0.1 * e);
          pose.add('leftShoulder', 0, 0, 0.12 * e);
          pose.add('rightShoulder', 0, 0, -0.12 * e);
          pose.add('leftUpperArm', 0, 0.25 * e, 0.3 * e);
          pose.add('rightUpperArm', 0, -0.25 * e, -0.3 * e);
          pose.add('leftLowerArm', 0, -0.7 * e, 0);
          pose.add('rightLowerArm', 0, 0.7 * e, 0);
          pose.rootY += 0.04 * Math.sin(Math.min(1, p * 2.5) * Math.PI);
          break;
        }
        case 'angry': {
          // Hands on hips, chin up, turned away.
          const e = envelope(p, 0.12, 0.25);
          pose.add('leftUpperArm', 0, 0, 0.45 * e);
          pose.add('rightUpperArm', 0, 0, -0.45 * e);
          pose.add('leftLowerArm', 0, 0.15 * e, -1.3 * e);
          pose.add('rightLowerArm', 0, -0.15 * e, 1.3 * e);
          pose.add('spine', 0, 0.18 * e, 0);
          pose.add('neck', -0.05 * e, 0.2 * e, 0);
          pose.add('head', -0.08 * e, 0.3 * e, 0.06 * e);
          break;
        }
        case 'wave': {
          // Arm lifts out with a little overshoot, forearm upright with the palm
          // forward, hand trailing the forearm; head tilts toward the hand.
          // waveSize 0 keeps the elbow low by the body; 1 is a big arm-up wave.
          const size = this.b.waveSize;
          const RAISE = 0.32;
          const LOWER = 0.38;
          const up =
            t < RAISE ? easeOutBack(t / RAISE) : t > a.dur - LOWER ? easeInOut((a.dur - t) / LOWER) : 1;
          const waving = Math.min(1, Math.max(0, (t - RAISE * 0.6) / 0.2)) * Math.min(1, (a.dur - t) / LOWER);
          const phase = (t - RAISE) * TAU * (2.0 + 0.6 * size);
          const sway = Math.sin(phase) * (0.15 + 0.2 * size) * waving;
          const lag = Math.sin(phase - 0.9) * 0.28 * waving;
          pose.add('rightShoulder', 0, 0.05 * up, -0.12 * size * up);
          pose.add('rightUpperArm', 0.08 * up, (0.35 + 0.15 * (1 - size)) * up, -(0.7 + 0.45 * size) * up);
          pose.add('rightLowerArm', -0.9 * up, 0, -(1.45 + 0.35 * (1 - size)) * up + sway);
          pose.add('rightHand', -0.4 * up, 0, lag);
          curlFingers(pose, 'right', -0.9 * up); // open the hand
          pose.add('spine', 0, -0.05 * up, -0.03 * size * up);
          const nod = t < 0.6 ? Math.sin((t / 0.6) * Math.PI) : 0;
          pose.add('head', 0.1 * nod, -0.06 * up, 0.1 * up);
          pose.add('leftLowerArm', 0, -0.15 * up, 0);
          break;
        }
        case 'nod': {
          // Two small nods with a soft smile.
          const e = envelope(p, 0.1, 0.25);
          const n = Math.max(0, Math.sin(p * TAU * 2)) * 0.16 * e;
          pose.add('neck', n * 0.4);
          pose.add('head', n, 0, 0.05 * e);
          break;
        }
        case 'land': {
          // Small knee bend on touchdown.
          const e = Math.sin(Math.min(1, p) * Math.PI) * (1 - p * 0.3);
          pose.add('leftUpperLeg', -0.25 * e);
          pose.add('rightUpperLeg', -0.25 * e);
          pose.add('leftLowerLeg', 0.5 * e);
          pose.add('rightLowerLeg', 0.5 * e);
          pose.add('spine', 0.1 * e);
          pose.rootY -= 0.05 * e;
          break;
        }
      }
    }
  }
}
