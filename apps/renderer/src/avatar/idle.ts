import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm';
import type { Face } from './face';
import { envelope, type Pose } from './pose';
import { DEFAULT_BEHAVIOUR, FIDGETS, STANCES, type Behaviour, type Fidget, type Stance } from '../shared/characters';
import type { ArmGoal, ArmIK, Side } from './ik';

export type { Fidget, Stance };

/** Arms down from the T-pose, in radians. */
export const ARM_DOWN = 1.25;
const TAU = Math.PI * 2;
const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];

const FIDGET_LEN: Record<Fidget, number> = { lookAround: 3.6, tilt: 2.6, stretch: 3.0, bounce: 1.6, yawn: 2.8, hairTouch: 2.4 };
const STANCE_FADE = 1.4; // seconds to move between standing poses

type Goals = Partial<Record<Side, Omit<ArmGoal, 'weight'>>>;
const goal = (
  frame: ArmGoal['frame'],
  pos: ArmGoal['pos'],
  pole: ArmGoal['pole'],
  layer = 0,
  exit?: ArmGoal['exit'],
) => ({ frame, pos, pole, layer, exit });

/** Hand targets per standing pose (see ArmGoal for the frame conventions). */
const STANCE_GOALS: Record<Stance, Goals> = (() => {
  // Targets sit on the body surface (ArmIK pushes them out of the torso); `layer`
  // stacks one hand in front of the other so they never pass through each other.
  // Folded: right hand against the belly, left hand resting over it.
  const foldedL = goal('hips', [0.025, 0.095, 0.1], [1, -0.2, -0.7], 0.035, 'front');
  const foldedR = goal('hips', [-0.035, 0.07, 0.1], [-1, -0.2, -0.7], 0, 'front');
  // Behind: hands at the small of the back, left hand over the right.
  const behindL = goal('hips', [0.04, 0.05, -0.1], [1, -0.3, -0.2], -0.03, 'back');
  const behindR = goal('hips', [-0.05, 0.03, -0.1], [-1, -0.3, -0.2], 0, 'back');
  // Crossed: each hand on the opposite upper arm; right forearm in front, higher.
  const crossL = goal('chest', [-0.045, 0.05, 0.1], [0.7, -1, 0.9], 0, 'front');
  const crossR = goal('chest', [0.045, 0.1, 0.1], [-0.7, -1, 0.9], 0.055, 'front');
  return {
    relaxed: {},
    folded: { left: foldedL, right: foldedR },
    behind: { left: behindL, right: behindR },
    hip: { right: goal('hips', [-0.15, 0.08, 0.02], [-1, 0, -0.8], 0, 'side') },
    crossed: { left: crossL, right: crossR },
  };
})();
/** Finger curl while in each pose (1 = resting curl). */
const STANCE_CURL: Record<Stance, number> = { relaxed: 1, folded: 1.5, behind: 1.3, hip: 0.5, crossed: 1.1 };

const FINGERS = ['Index', 'Middle', 'Ring', 'Little'] as const;
const SEGMENTS = ['Proximal', 'Intermediate', 'Distal'] as const;

/**
 * Relaxed finger curl. In normalized bones the fingers point along ±X with palms
 * down, so curling toward the palm is -Z on the left and +Z on the right.
 * `amount` 1 = resting curl; negative values open the hand.
 */
export function curlFingers(pose: Pose, side: 'left' | 'right', amount: number): void {
  const sign = side === 'left' ? -1 : 1;
  FINGERS.forEach((finger, i) => {
    const base = 0.16 + i * 0.07; // little finger curls more than the index
    SEGMENTS.forEach((seg, j) => {
      const bone = `${side}${finger}${seg}` as VRMHumanBoneName;
      pose.add(bone, 0, 0, sign * base * (j === 1 ? 1.2 : 0.9) * amount);
    });
  });
}

/**
 * Standing idle: contrapposto weight shifts, breathing, relaxed arms and hands,
 * small head drift, blinking, and an occasional fidget.
 */
export class Idle {
  private readonly chest: VRMHumanBoneName;
  private weight = 0.6; // -1 = on the left leg, +1 = on the right leg
  private weightTarget = 0.6;
  private nextShift = rand(6, 12);
  private fidget: { kind: Fidget; start: number; dir: number } | null = null;
  private nextFidget = rand(9, 16);
  private nextBlink = rand(1.5, 4);
  private blinkT = -1;
  private b: Behaviour = DEFAULT_BEHAVIOUR;
  private stance: Stance = 'relaxed';
  private prevStance: Stance = 'relaxed';
  private stanceSince = -100;
  private nextStance = rand(8, 16);

  constructor(
    vrm: VRM,
    private ik: ArmIK,
  ) {
    this.chest = vrm.humanoid.getNormalizedBoneNode('chest') ? 'chest' : 'upperChest';
  }

  /** Holds off automatic fidgets until `until` (seconds, same clock as update). */
  holdFidgets(until: number): void {
    this.nextFidget = Math.max(this.nextFidget, until);
  }

  setStance(s: Stance, now: number): void {
    this.nextStance = Math.max(this.nextStance, now + rand(15, 35));
    if (s === this.stance) return;
    this.prevStance = this.stance;
    this.stance = s;
    this.stanceSince = now;
    this.nextStance = Math.max(this.nextStance, now + rand(15, 35));
  }

  private pickStance(t: number) {
    const weights = STANCES.map((s) => (s === this.stance ? 0 : this.b.stances[s]));
    const total = weights.reduce((a, b) => a + b, 0);
    if (total > 0) {
      let r = Math.random() * total;
      const i = weights.findIndex((w) => (r -= w) < 0);
      this.setStance(STANCES[i < 0 ? 0 : i], t);
    }
    this.nextStance = t + rand(15, 35) * (1.3 - 0.6 * this.b.energy);
  }

  /** Per-character tuning: energy shapes all idle motion; fidgets come from the enabled list. */
  setBehaviour(b: Behaviour): void {
    this.b = b;
  }

  private fidgetGap(): number {
    return this.b.fidgetEvery * rand(0.6, 1.4);
  }

  trigger(kind: Fidget, now: number): void {
    this.fidget = { kind, start: now, dir: Math.random() < 0.5 ? -1 : 1 };
  }

  /** `busy`: a reaction or the grab is playing, so no fidgets start (and any running one ends). */
  /** 0..1, how seated she is (standing-only motion fades out). */
  seated = 0;

  update(t: number, dt: number, pose: Pose, face: Face, busy: boolean): void {
    if (!busy && t >= this.nextStance) this.pickStance(t);
    this.body(t, dt, pose);
    if (this.seated < 0.999) this.stanceGoals(t, pose);
    this.fidgets(t, pose, face, busy);
    this.blink(t, dt, face);
  }

  /** Requests the current (and fading-out previous) stance's hand targets. */
  private stanceGoals(t: number, pose: Pose) {
    const p = Math.min(1, (t - this.stanceSince) / STANCE_FADE);
    const k = p * p * (3 - 2 * p);
    const breathe = Math.sin(t * 1.6) * 0.004;
    for (const [stance, w] of [
      [this.prevStance, 1 - k],
      [this.stance, k],
    ] as const) {
      if (w <= 0.001) continue;
      const goals = STANCE_GOALS[stance];
      for (const side of ['left', 'right'] as const) {
        const g = goals[side];
        if (g) this.ik.request(side, { ...g, pos: [g.pos[0], g.pos[1] + breathe, g.pos[2]], weight: w * (1 - this.seated) });
      }
    }
    const curl = STANCE_CURL[this.prevStance] * (1 - k) + STANCE_CURL[this.stance] * k;
    curlFingers(pose, 'left', curl - 1);
    curlFingers(pose, 'right', curl - 1);
  }

  private body(t: number, dt: number, pose: Pose) {
    // Weight shift between legs, eased.
    const e = this.b.energy;
    if (t >= this.nextShift) {
      this.weightTarget = (this.weightTarget > 0 ? -1 : 1) * rand(0.45, 0.85) * (0.7 + 0.5 * e);
      this.nextShift = t + rand(6, 12) * (1.4 - 0.8 * e);
    }
    this.weight += (this.weightTarget - this.weight) * (1 - Math.exp(-dt * 1.6));
    const stand = 1 - this.seated;
    const w = this.weight * stand;
    const aw = Math.abs(w);
    const relaxed = w > 0 ? 'left' : 'right'; // the leg not carrying weight

    // Pelvis: the loaded hip rises (right is -X). Body shifts over the loaded foot.
    pose.add('hips', 0, w * 0.05, -w * 0.05);
    pose.rootX += -w * 0.02;
    // Legs counter the pelvis roll so the feet stay planted; the free knee bends.
    pose.add('leftUpperLeg', 0, 0, w * 0.05);
    pose.add('rightUpperLeg', 0, 0, w * 0.05);
    pose.add(`${relaxed}UpperLeg`, -0.07 * aw, 0, 0);
    pose.add(`${relaxed}LowerLeg`, 0.15 * aw, 0, 0);
    pose.add(`${relaxed}Foot`, -0.06 * aw, 0, 0);
    // Spine and head lean back over the centre.
    pose.add('spine', 0, -w * 0.03, w * 0.035);
    pose.add(this.chest, 0, 0, w * 0.02);
    pose.add('neck', 0, 0, -w * 0.03);

    // Breathing: chest lifts, shoulders rise a touch.
    const breath = Math.sin(t * (1.3 + 0.6 * e)) * (0.8 + 0.5 * e);
    pose.add('spine', breath * 0.008);
    pose.add(this.chest, -breath * 0.015);
    pose.add('leftShoulder', 0, 0, breath * 0.012);
    pose.add('rightShoulder', 0, 0, -breath * 0.012);

    // Small head drift so she never freezes.
    const drift = 0.5 + e;
    pose.add(
      'head',
      Math.sin(t * 0.29 + 1) * 0.02 * drift,
      (Math.sin(t * 0.37) * 0.035 + Math.sin(t * 0.83) * 0.015) * drift,
      Math.sin(t * 0.21) * 0.015 * drift,
    );

    // Relaxed arms: slightly forward, soft elbows, wrists and fingers curled.
    const sway = Math.sin(t * (0.5 + 0.4 * e)) * 0.02 * (0.5 + 1.2 * e);
    pose.add('leftUpperArm', -0.08 + sway, 0, -ARM_DOWN + breath * 0.015 - w * 0.03);
    pose.add('rightUpperArm', -0.08 - sway, 0, ARM_DOWN - breath * 0.015 - w * 0.03);
    pose.add('leftLowerArm', 0, -0.3, 0);
    pose.add('rightLowerArm', 0, 0.3, 0);
    pose.add('leftHand', 0, 0, -0.12);
    pose.add('rightHand', 0, 0, 0.12);
    curlFingers(pose, 'left', 1);
    curlFingers(pose, 'right', 1);
  }

  private fidgets(t: number, pose: Pose, face: Face, busy: boolean) {
    if (busy) {
      this.fidget = null;
      this.nextFidget = Math.max(this.nextFidget, t + rand(4, 8));
      return;
    }
    if (!this.fidget && t >= this.nextFidget) {
      const allowed = FIDGETS.filter((f) => this.b.fidgets[f] && !(f === 'bounce' && this.seated > 0.5));
      if (allowed.length) this.trigger(pick(allowed), t);
      else this.nextFidget = t + this.fidgetGap();
    }
    const f = this.fidget;
    if (!f) return;
    const len = FIDGET_LEN[f.kind];
    const p = (t - f.start) / len;
    if (p >= 1) {
      this.fidget = null;
      this.nextFidget = t + this.fidgetGap();
      return;
    }
    const d = f.dir;
    switch (f.kind) {
      case 'lookAround': {
        // Glance to one side, then the other, then back.
        const yaw = p < 0.45 ? Math.sin((p / 0.45) * Math.PI) * 0.5 : -Math.sin(((p - 0.45) / 0.55) * Math.PI) * 0.4;
        pose.add('neck', 0, yaw * d * 0.4, 0);
        pose.add('head', -0.04 * envelope(p), yaw * d * 0.6, 0);
        pose.add('spine', 0, yaw * d * 0.12, 0);
        break;
      }
      case 'tilt': {
        const e = envelope(p, 0.25, 0.3);
        pose.add('neck', 0, 0, 0.08 * d * e);
        pose.add('head', 0.04 * e, 0.06 * d * e, 0.18 * d * e);
        face.want('relaxed', 0.35 * e);
        break;
      }
      case 'stretch': {
        // Shoulders up and rolled back, arms pulled back, chest open, eyes closed.
        const e = envelope(p, 0.35, 0.35);
        pose.add('leftShoulder', 0, 0.12 * e, 0.16 * e);
        pose.add('rightShoulder', 0, -0.12 * e, -0.16 * e);
        pose.add('leftUpperArm', 0.3 * e, 0, 0.04 * e);
        pose.add('rightUpperArm', 0.3 * e, 0, -0.04 * e);
        pose.add(this.chest, -0.1 * e);
        pose.add('head', -0.14 * e);
        face.want('relaxed', 0.8 * e);
        break;
      }
      case 'bounce': {
        // Two little rises onto the toes.
        const b = Math.max(0, Math.sin(p * TAU * 2));
        pose.rootY += 0.018 * b;
        pose.add('leftFoot', 0.25 * b);
        pose.add('rightFoot', 0.25 * b);
        face.want('happy', 0.3 * envelope(p));
        break;
      }
      case 'yawn': {
        // Hand up to cover the mouth, mouth wide, eyes squeezed, head back.
        const e = envelope(p, 0.25, 0.3);
        const side = d > 0 ? 'right' : 'left';
        const x = side === 'right' ? -0.02 : 0.02;
        this.ik.request(side, { frame: 'head', pos: [x, -0.035, 0.1], pole: [side === 'right' ? -1 : 1, -1, -0.2], weight: e });
        pose.add('head', -0.12 * e);
        pose.add('neck', -0.05 * e);
        face.want('aa', 0.9 * e);
        face.want('relaxed', 0.9 * e);
        break;
      }
      case 'hairTouch': {
        // Tucks hair behind an ear, head tilting into the hand.
        const e = envelope(p, 0.3, 0.3);
        const side = d > 0 ? 'left' : 'right';
        const sx = side === 'left' ? 1 : -1;
        const slide = Math.sin(p * Math.PI) * 0.02;
        this.ik.request(side, { frame: 'head', pos: [0.1 * sx, 0.03 - slide, 0.03], pole: [sx, -0.6, -0.4], weight: e });
        pose.add('head', 0, 0, -0.1 * sx * e);
        face.want('relaxed', 0.4 * e);
        break;
      }
    }
  }

  private blink(t: number, dt: number, face: Face) {
    const LEN = 0.16;
    if (this.blinkT < 0 && t >= this.nextBlink) this.blinkT = 0;
    if (this.blinkT < 0) return;
    this.blinkT += dt;
    const p = this.blinkT / LEN;
    face.setBlink(p < 0.5 ? p * 2 : Math.max(0, 2 - p * 2));
    if (p >= 1) {
      this.blinkT = -1;
      face.setBlink(0);
      this.nextBlink = t + (Math.random() < 0.15 ? 0.25 : rand(2, 6));
    }
  }
}
