import type { AgentState } from '@eyecandy/protocol';
import type { Emotions } from './emotions';
import type { Face } from './face';
import type { ArmIK } from './ik';
import { envelope, type Pose } from './pose';
import type { Reactions } from './reactions';

const TAU = Math.PI * 2;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];

/** Where she looks in coding mode (never the cursor). */
export type Focus = 'user' | 'panel' | 'keys' | 'up';

type Act = 'spin' | 'swivel' | 'handsBehindHead' | 'stretch' | 'drum' | 'glance' | 'feetUp';
// feetUp is listed twice: "boss mode" is her favourite when there is nothing to do.
const ACTS: readonly Act[] = ['spin', 'swivel', 'handsBehindHead', 'stretch', 'drum', 'glance', 'feetUp', 'feetUp'];
const ACT_LEN: Record<Act, number> = { spin: 2.8, swivel: 3.2, handsBehindHead: 4.5, stretch: 2.6, drum: 2.2, glance: 2.4, feetUp: 10 };

export interface CodingFrame {
  focus: Focus;
  /** Typing speed 0..1 for the keyboard hands. */
  typing: number;
  /** Chair yaw offset (radians) for spins and swivels. */
  yaw: number;
  /** Per hand, how much an action has taken it off the keyboard (typing yields). */
  handsBusy: { left: number; right: number };
  /** Ask the UI to show an attention bubble now. */
  attention: boolean;
}

/**
 * Life at the desk in coding mode: what she does while the assistant is idle,
 * thinking, working, or waiting for your permission.
 */
export class CodingLife {
  private act: { kind: Act; start: number } | null = null;
  private nextAct = rand(6, 12);
  private nextAttention = 0;
  private prevState: AgentState = 'stopped';
  private glanceUntil = 0;
  private nextGlance = 0;

  constructor(
    private ik: ArmIK,
    private face: Face,
    private emotions: Emotions,
    private reactions: Reactions,
  ) {}

  /** Dev demo: start an idle action now. */
  demoAct(kind: string, now: number) {
    if ((ACTS as readonly string[]).includes(kind)) {
      this.act = { kind: kind as Act, start: now };
      this.nextAct = now + 1000;
    }
  }

  update(now: number, _dt: number, pose: Pose, state: AgentState, userTyping: boolean): CodingFrame {
    const out: CodingFrame = { focus: 'user', typing: 0, yaw: 0, handsBusy: { left: 0, right: 0 }, attention: false };
    if (state !== this.prevState) {
      this.act = null; // a new phase interrupts whatever she was doing
      this.prevState = state;
    }

    if (state === 'waiting') {
      // Attention: eyes on you, hands off the keys, a wave and a bounce now and then.
      out.focus = 'user';
      out.handsBusy = { left: 1, right: 1 };
      if (now >= this.nextAttention) {
        this.nextAttention = now + 5.5;
        this.reactions.wave(now);
        this.emotions.show('surprised', now, 0.55, 1);
        out.attention = true;
      }
      const hop = Math.max(0, Math.sin(now * TAU * 1.6)) * 0.012;
      pose.rootY += hop;
      return out;
    }

    if (state === 'thinking') {
      // Hand on chin, eyes up, a slow swivel.
      out.focus = 'up';
      out.typing = 0;
      out.yaw = Math.sin(now * 0.8) * 0.12;
      out.handsBusy = { left: 0, right: 1 };
      this.ik.request('right', { frame: 'head', pos: [-0.015, -0.095, 0.085], pole: [-1, -1, -0.2], weight: 1, exit: 'front' });
      pose.add('head', -0.05, 0, 0.06);
      this.face.want('ou', 0.15);
      return out;
    }

    if (state === 'starting') {
      // The session is booting: she watches the display come up, hands resting.
      out.focus = 'panel';
      return out;
    }

    if (state === 'working') {
      out.typing = 1;
      // Typing with glances at the display between bursts.
      if (now >= this.nextGlance) {
        this.glanceUntil = now + rand(0.5, 1.1);
        this.nextGlance = now + rand(2.5, 5);
      }
      out.focus = now < this.glanceUntil ? 'panel' : 'keys';
      return out;
    }

    // Idle (or offline): you are typing → she watches the display.
    if (userTyping) {
      out.focus = 'panel';
      return out;
    }
    out.focus = 'user';
    if (!this.act && now >= this.nextAct) {
      this.act = { kind: pick(ACTS), start: now };
      this.nextAct = now + ACT_LEN[this.act.kind] + rand(7, 16);
    }
    const a = this.act;
    if (!a) return out;
    const t = now - a.start;
    const p = t / ACT_LEN[a.kind];
    if (p >= 1) {
      this.act = null;
      return out;
    }
    const e = envelope(p, 0.2, 0.25);
    switch (a.kind) {
      case 'spin': {
        // A full turn in the chair, easing in and out.
        const x = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
        out.yaw = x * TAU;
        // Knees tucked up, arms out for balance, a grin.
        pose.add('leftUpperLeg', -0.35 * e);
        pose.add('rightUpperLeg', -0.35 * e);
        pose.add('leftLowerLeg', 0.35 * e);
        pose.add('rightLowerLeg', 0.35 * e);
        pose.add('leftUpperArm', 0, 0, 0.7 * e);
        pose.add('rightUpperArm', 0, 0, -0.7 * e);
        pose.add('spine', -0.06 * e);
        this.face.want('happy', 0.7 * e);
        out.handsBusy = { left: e, right: e };
        out.focus = 'user';
        break;
      }
      case 'swivel':
        out.yaw = Math.sin(t * 1.8) * 0.25 * e;
        out.focus = 'panel';
        break;
      case 'handsBehindHead':
        for (const side of ['left', 'right'] as const) {
          const sx = side === 'left' ? 1 : -1;
          this.ik.request(side, { frame: 'head', pos: [0.07 * sx, 0.06, -0.07], pole: [sx, 0.4, 0.3], weight: e, exit: 'back' });
        }
        pose.add('spine', -0.12 * e);
        pose.add('head', -0.08 * e);
        this.face.want('relaxed', 0.6 * e);
        out.handsBusy = { left: e, right: e };
        break;
      case 'stretch':
        for (const side of ['left', 'right'] as const) {
          const sx = side === 'left' ? 1 : -1;
          this.ik.request(side, { frame: 'head', pos: [0.08 * sx, 0.32, 0.05], pole: [sx, 0, -0.5], weight: e });
        }
        pose.add('spine', -0.1 * e);
        this.face.want('relaxed', 0.8 * e);
        out.handsBusy = { left: e, right: e };
        break;
      case 'feetUp': {
        // Boss mode: lean back, hands behind the head, feet up on the keyboard,
        // ankles crossed.
        for (const side of ['left', 'right'] as const) {
          const sx = side === 'left' ? 1 : -1;
          this.ik.request(side, { frame: 'head', pos: [0.07 * sx, 0.05, -0.07], pole: [sx, 0.4, 0.3], weight: e, exit: 'back' });
        }
        pose.add('spine', -0.26 * e);
        pose.add('chest', -0.06 * e);
        pose.add('head', 0.1 * e);
        // Seated legs are thighs forward and shins down; raise and straighten them.
        pose.add('leftUpperLeg', -0.32 * e, 0.08 * e, -0.05 * e);
        pose.add('rightUpperLeg', -0.3 * e, -0.06 * e, 0.09 * e);
        pose.add('leftLowerLeg', -1.25 * e);
        pose.add('rightLowerLeg', -1.25 * e);
        pose.add('leftFoot', 0.3 * e);
        pose.add('rightFoot', 0.3 * e);
        // A lazy foot wiggle now and then.
        pose.add('rightFoot', Math.max(0, Math.sin(t * 2.4)) * 0.15 * e);
        this.face.want('relaxed', 0.5 * e);
        this.face.want('happy', 0.25 * e);
        out.handsBusy = { left: e, right: e };
        out.focus = p > 0.6 ? 'user' : 'panel';
        break;
      }
      case 'drum':
        out.typing = 0.35;
        out.focus = 'panel';
        break;
      case 'glance':
        out.focus = p < 0.5 ? 'panel' : 'user';
        break;
    }
    return out;
  }
}
