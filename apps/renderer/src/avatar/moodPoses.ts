// Mood poses: whole-body poses she strikes and holds for a few seconds to show how
// she feels (a peace sign when happy, arms up when excited, hands behind her head
// when relaxed, arms crossed when pouting...). Hands go through ArmIK, so the poses
// fit any model; legs, spine and head get small layered offsets.
//
// They come from three places: an emotion shown strongly enough (the assistant's
// reply tag, the Feelings ring), her slow mood when she is left alone (mood.ts), and
// directly (Settings › Character preview, the assistant's `avatar.action`).

import type { VRMHumanBoneName } from '@pixiv/three-vrm';
import type { EmotionTag } from './emotions';
import type { Face } from './face';
import type { ArmGoal, ArmIK, Side } from './ik';
import { envelope, type Pose } from './pose';

export const MOOD_POSES = [
  'peace',
  'cheer',
  'shy',
  'behindHead',
  'hipsBoth',
  'pout',
  'thinker',
  'rubEyes',
  'hug',
  'cheeks',
  'scratch',
  'lean',
] as const;
export type MoodPose = (typeof MOOD_POSES)[number];

/** Labels for menus and the settings preview. */
export const MOOD_POSE_INFO: Record<MoodPose, { label: string; mood: string }> = {
  peace: { label: 'Peace sign', mood: 'Happy' },
  cheer: { label: 'Cheer', mood: 'Excited' },
  shy: { label: 'Bashful', mood: 'Shy' },
  behindHead: { label: 'Hands behind head', mood: 'Relaxed' },
  hipsBoth: { label: 'Hands on hips', mood: 'Smug' },
  pout: { label: 'Arms crossed', mood: 'Pouty' },
  thinker: { label: 'Thinker', mood: 'Thinking' },
  rubEyes: { label: 'Rub eyes', mood: 'Sleepy' },
  hug: { label: 'Hug self', mood: 'Sad' },
  cheeks: { label: 'Gasp', mood: 'Surprised' },
  scratch: { label: 'Head scratch', mood: 'Confused' },
  lean: { label: 'Slouch', mood: 'Bored' },
};

/** The pose that goes with each emotion (none for neutral). */
export const POSE_FOR_EMOTION: Partial<Record<EmotionTag, MoodPose>> = {
  happy: 'peace',
  wink: 'peace',
  excited: 'cheer',
  shy: 'shy',
  relaxed: 'behindHead',
  smug: 'hipsBoth',
  angry: 'pout',
  pout: 'pout',
  thinking: 'thinker',
  sleepy: 'rubEyes',
  sad: 'hug',
  surprised: 'cheeks',
  confused: 'scratch',
  bored: 'lean',
};

/** The face that goes with each pose when it is struck directly (not from an emotion). */
export const EMOTION_FOR_POSE: Record<MoodPose, EmotionTag> = {
  peace: 'happy',
  cheer: 'excited',
  shy: 'shy',
  behindHead: 'relaxed',
  hipsBoth: 'smug',
  pout: 'pout',
  thinker: 'thinking',
  rubEyes: 'sleepy',
  hug: 'sad',
  cheeks: 'surprised',
  scratch: 'confused',
  lean: 'bored',
};

/** Poses that move the legs or the whole stance: standing only. */
const STANDING_ONLY = new Set<MoodPose>(['shy', 'lean', 'hipsBoth', 'cheer']);

type Goal = Omit<ArmGoal, 'weight'>;
const g = (frame: ArmGoal['frame'], pos: Goal['pos'], pole: Goal['pole'], exit?: Goal['exit'], layer = 0): Goal => ({ frame, pos, pole, exit, layer });

/** Hand targets per pose (+X = her left, +Y up, +Z forward; reference metres). */
const GOALS: Record<MoodPose, Partial<Record<Side, Goal>>> = {
  // Right hand up beside the face, two fingers up.
  peace: { right: g('head', [-0.21, 0.0, 0.07], [-1, -1, -0.2], 'side') },
  // Both fists up above the shoulders.
  cheer: { left: g('head', [0.2, 0.2, 0.06], [1, -0.4, -0.3]), right: g('head', [-0.2, 0.2, 0.06], [-1, -0.4, -0.3]) },
  // Hands clasped low in front, one over the other.
  shy: { left: g('hips', [0.02, -0.05, 0.13], [1, -0.3, -0.6], 'front', 0.03), right: g('hips', [-0.02, -0.06, 0.13], [-1, -0.3, -0.6], 'front') },
  // Fingers laced behind the head, elbows out.
  behindHead: { left: g('head', [0.06, 0.05, -0.1], [1, 0.5, 0.1], 'back'), right: g('head', [-0.06, 0.05, -0.1], [-1, 0.5, 0.1], 'back') },
  // Both hands on the hips, elbows out.
  hipsBoth: { left: g('hips', [0.15, 0.08, 0.02], [1, 0, -0.8], 'side'), right: g('hips', [-0.15, 0.08, 0.02], [-1, 0, -0.8], 'side') },
  // Arms crossed (as the crossed stance, a little higher and tighter).
  pout: { left: g('chest', [-0.05, 0.04, 0.1], [0.7, -1, 0.9], 'front'), right: g('chest', [0.05, 0.09, 0.1], [-0.7, -1, 0.9], 'front', 0.055) },
  // Right hand on the chin, the left arm across the belly holding the right elbow.
  thinker: { right: g('head', [-0.015, -0.1, 0.09], [-1, -1, -0.2], 'front'), left: g('chest', [-0.06, -0.17, 0.11], [1, -1, 0.3], 'front', 0.04) },
  // Right hand rubbing the right eye.
  rubEyes: { right: g('head', [-0.04, 0.025, 0.09], [-0.3, -1, 0.3], 'front') },
  // Arms wrapped round herself, hands on the opposite upper arms.
  hug: { left: g('chest', [-0.085, 0.07, 0.09], [0.6, -1, 0.6], 'front'), right: g('chest', [0.085, 0.1, 0.09], [-0.6, -1, 0.6], 'front', 0.05) },
  // A gasp: both hands over the mouth, one over the other.
  cheeks: { left: g('head', [0.035, -0.12, 0.1], [0.25, -1, 0.5], 'front', 0.025), right: g('head', [-0.035, -0.115, 0.1], [-0.25, -1, 0.5], 'front') },
  // Right hand scratching the back of the head.
  scratch: { right: g('head', [-0.07, 0.07, -0.05], [-1, 0.4, 0.2], 'back') },
  // One hand on the hip, weight dropped on that side.
  lean: { left: g('hips', [0.15, 0.08, 0.02], [1, 0, -0.8], 'side') },
};

/** Finger shapes: curl per finger (index, middle, ring, little), 1 = resting curl. */
const HANDS: Partial<Record<MoodPose, Partial<Record<Side, [number, number, number, number]>>>> = {
  peace: { right: [-0.6, -0.6, 3.2, 3.2] },
  cheer: { left: [3.2, 3.2, 3.2, 3.2], right: [3.2, 3.2, 3.2, 3.2] },
  shy: { left: [2, 2, 2, 2], right: [2, 2, 2, 2] },
  behindHead: { left: [1.5, 1.5, 1.5, 1.5], right: [1.5, 1.5, 1.5, 1.5] },
  thinker: { right: [2.2, 2.6, 3, 3] },
  rubEyes: { right: [1.8, 2, 2.4, 2.4] },
  hug: { left: [1.6, 1.6, 1.6, 1.6], right: [1.6, 1.6, 1.6, 1.6] },
  cheeks: { left: [-0.3, -0.3, -0.3, -0.3], right: [-0.3, -0.3, -0.3, -0.3] },
  scratch: { right: [2, 2, 2, 2] },
};

const FINGERS = ['Index', 'Middle', 'Ring', 'Little'] as const;
const SEGMENTS = ['Proximal', 'Intermediate', 'Distal'] as const;

/** Adds a finger shape on top of the resting curl (curlFingers in idle.ts adds 1). */
function shapeFingers(pose: Pose, side: Side, curls: [number, number, number, number], w: number) {
  const sign = side === 'left' ? -1 : 1;
  FINGERS.forEach((finger, i) => {
    const base = 0.16 + i * 0.07;
    SEGMENTS.forEach((seg, j) => {
      const bone = `${side}${finger}${seg}` as VRMHumanBoneName;
      // Minus the resting curl already applied, plus the wanted one.
      pose.add(bone, 0, 0, sign * base * (j === 1 ? 1.2 : 0.9) * (curls[i] - 1) * w);
    });
  });
  // A curled hand tucks the thumb in a little.
  const fist = (curls[2] + curls[3]) / 2 > 2 ? 1 : 0;
  pose.add(`${side}ThumbProximal` as VRMHumanBoneName, 0, sign * -0.25 * fist * w, 0);
}

interface Playing {
  kind: MoodPose;
  start: number;
  hold: number;
  side: number;
}

export class MoodPoses {
  private playing: Playing | null = null;
  /** Earliest time a pose may start on her own again. */
  private nextOwn = 0;

  constructor(private ik: ArmIK) {}

  get current(): MoodPose | null {
    return this.playing?.kind ?? null;
  }

  /** Both hands are taken while a pose plays (typing, cards and antics stay out). */
  get handsBusy(): boolean {
    return !!this.playing;
  }

  /** Holds `kind` for `hold` seconds (plus easing in and out). */
  strike(kind: MoodPose, now: number, hold = 4): void {
    this.playing = { kind, start: now, hold, side: Math.random() < 0.5 ? -1 : 1 };
    this.nextOwn = now + 25;
  }

  stop(): void {
    this.playing = null;
  }

  /** Whether a pose can be shown in this situation. */
  static fits(kind: MoodPose, seated: boolean): boolean {
    return !seated || !STANDING_ONLY.has(kind);
  }

  /**
   * Her slow mood picks a pose now and then when nothing else is going on: annoyed →
   * arms crossed, bored → slouch, sleepy → rubbing her eyes, sunny → peace sign or
   * hands behind her head, low → hugging herself.
   */
  maybeFromMood(now: number, mood: { valence: number; annoyance: number; boredom: number; sleepy: number }, energy: number, free: boolean, seated: boolean): MoodPose | null {
    if (!free || this.playing || now < this.nextOwn) return null;
    let kind: MoodPose | null = null;
    if (mood.annoyance > 0.45) kind = 'pout';
    else if (mood.sleepy > 0.55) kind = 'rubEyes';
    else if (mood.boredom > 0.65) kind = seated ? 'behindHead' : 'lean';
    else if (mood.valence < -0.3) kind = 'hug';
    else if (mood.valence > 0.45) kind = Math.random() < 0.5 ? 'peace' : 'behindHead';
    // Nothing strong: wait a while and look again.
    this.nextOwn = now + (kind ? 60 : 20) + Math.random() * 60 * (1.3 - 0.6 * energy);
    if (!kind || !MoodPoses.fits(kind, seated)) return null;
    this.strike(kind, now, 3 + Math.random() * 3);
    return kind;
  }

  /** `free`: 0..1, how much of her body the pose may take (fades out under reactions). */
  update(now: number, pose: Pose, face: Face, free: number, seated: boolean): void {
    const p = this.playing;
    if (!p) return;
    const len = p.hold + 1.4;
    const prog = (now - p.start) / len;
    if (prog >= 1 || !MoodPoses.fits(p.kind, seated)) {
      this.playing = null;
      return;
    }
    const e = envelope(prog, 0.6 / len, 0.8 / len) * free;
    if (e <= 0.001) return;
    const stand = seated ? 0 : 1;
    const t = now - p.start;
    for (const side of ['left', 'right'] as const) {
      const goal = GOALS[p.kind][side];
      if (goal) this.ik.request(side, { ...goal, weight: e });
      const shape = HANDS[p.kind]?.[side];
      if (shape) shapeFingers(pose, side, shape, e);
    }
    switch (p.kind) {
      case 'peace':
        // Head tilted toward the hand, hip popped the other way, a wink now and then.
        pose.add('head', 0.02 * e, -0.06 * e, -0.16 * e);
        pose.add('hips', 0, 0, 0.05 * e * stand);
        pose.add('rightHand', 0, 0, -0.35 * e);
        if (t > 0.7 && t < 1.15) face.want('blinkRight', e);
        face.want('happy', 0.6 * e);
        break;
      case 'cheer': {
        const b = Math.max(0, Math.sin(t * Math.PI * 3.2));
        pose.rootY += 0.02 * b * e * stand;
        pose.add('head', -0.08 * e);
        face.want('happy', 0.9 * e);
        face.want('aa', 0.35 * e);
        break;
      }
      case 'shy':
        // Knees in, head down and turned, shoulders up.
        pose.add('leftUpperLeg', 0, 0.18 * e * stand, -0.04 * e * stand);
        pose.add('rightUpperLeg', 0, -0.18 * e * stand, 0.04 * e * stand);
        pose.add('leftLowerLeg', 0.1 * e * stand);
        pose.add('rightLowerLeg', 0.1 * e * stand);
        pose.add('neck', 0.08 * e, 0.06 * p.side * e, 0);
        pose.add('head', 0.12 * e, 0.1 * p.side * e, 0.1 * p.side * e);
        pose.add('leftShoulder', 0, 0, 0.1 * e);
        pose.add('rightShoulder', 0, 0, -0.1 * e);
        face.want('happy', 0.3 * e);
        face.wantLid(0.25 * e);
        break;
      case 'behindHead':
        // Chest open, a slow lazy sway.
        pose.add('spine', -0.05 * e, 0, Math.sin(t * 1.4) * 0.03 * e);
        pose.add('head', -0.06 * e, 0, Math.sin(t * 1.4 + 0.6) * 0.05 * e);
        face.want('relaxed', 0.7 * e);
        break;
      case 'hipsBoth':
        pose.add('spine', -0.04 * e);
        pose.add('head', -0.1 * e, 0.05 * p.side * e, 0.05 * p.side * e);
        pose.add('leftUpperLeg', 0, 0, -0.05 * e * stand);
        pose.add('rightUpperLeg', 0, 0, 0.05 * e * stand);
        face.want('happy', 0.35 * e);
        face.wantLid(0.3 * e);
        break;
      case 'pout':
        pose.add('spine', 0, 0.12 * p.side * e, 0);
        pose.add('neck', -0.02 * e, 0.12 * p.side * e, 0);
        pose.add('head', -0.06 * e, 0.22 * p.side * e, 0.05 * p.side * e);
        face.want('angry', 0.4 * e);
        face.want('ou', 0.5 * e);
        break;
      case 'thinker':
        pose.add('head', 0.04 * e, 0.05 * e, 0.1 * e);
        pose.add('spine', 0.03 * e);
        face.want('ou', 0.2 * e);
        face.wantLid(0.12 * e);
        break;
      case 'rubEyes': {
        // Small circles with the hand; slouched, mouth half open.
        pose.add('rightHand', Math.sin(t * 6) * 0.15 * e, 0, Math.cos(t * 6) * 0.1 * e);
        pose.add('spine', 0.08 * e);
        pose.add('head', 0.1 * e, -0.05 * e, -0.06 * e);
        face.wantLid(0.7 * e);
        face.want('relaxed', 0.4 * e);
        face.want('oh', 0.2 * e);
        break;
      }
      case 'hug':
        pose.add('spine', 0.08 * e);
        pose.add('neck', 0.06 * e);
        pose.add('head', 0.14 * e, 0.06 * p.side * e, 0);
        pose.add('leftShoulder', 0, 0.08 * e, 0.04 * e);
        pose.add('rightShoulder', 0, -0.08 * e, -0.04 * e);
        face.want('sad', 0.6 * e);
        face.wantLid(0.2 * e);
        break;
      case 'cheeks':
        // Wrists bent so the fingers point up over the mouth, not across it.
        pose.add('leftHand', 0, 0.9 * e, 0);
        pose.add('rightHand', 0, -0.9 * e, 0);
        pose.add('spine', -0.06 * e);
        pose.add('head', -0.05 * e, 0, Math.sin(t * 5) * 0.04 * e);
        pose.add('leftShoulder', 0, 0, 0.1 * e);
        pose.add('rightShoulder', 0, 0, -0.1 * e);
        face.want('surprised', 0.8 * e);
        face.want('oh', 0.5 * e);
        break;
      case 'scratch':
        pose.add('rightHand', Math.sin(t * 9) * 0.12 * e, 0, 0);
        pose.add('neck', 0, 0, 0.06 * e);
        pose.add('head', 0.02 * e, 0.04 * e, 0.16 * e);
        face.want('sad', 0.15 * e);
        face.want('surprised', 0.2 * e);
        break;
      case 'lean':
        // Weight dropped onto the left leg, head lolled back, a sigh.
        pose.add('hips', 0, 0.05 * e * stand, 0.08 * e * stand);
        pose.rootX += 0.03 * e * stand;
        pose.add('rightUpperLeg', -0.08 * e * stand);
        pose.add('rightLowerLeg', 0.16 * e * stand);
        pose.add('spine', 0, 0, -0.06 * e);
        pose.add('head', -0.1 * e, 0.08 * e, 0.1 * e);
        face.want('relaxed', 0.25 * e);
        face.want('sad', 0.2 * e);
        face.wantLid(0.4 * e);
        break;
    }
  }
}
