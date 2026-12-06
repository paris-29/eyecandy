import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { ArmIK } from './ik';
import type { Pose } from './pose';

export type SitStyle = 'handsOnSeat' | 'handsInLap' | 'leanBack';
const STYLES: readonly SitStyle[] = ['handsOnSeat', 'handsInLap', 'leanBack'];
const TRANSITION = 0.55; // seconds to sit down or stand up
const rand = (min: number, max: number) => min + Math.random() * (max - min);
const ease = (x: number) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);

/**
 * Sitting on an edge (a window's top or the screen bottom): thighs forward, shins
 * hanging, body lowered by one thigh length, legs swinging. Hands move between a
 * few resting places. The seat line is where the shell lines up the edge.
 */
export class Sit {
  private target = 0; // 0 standing, 1 sitting
  private k = 0;
  private style: SitStyle = 'handsOnSeat';
  private onCouch = false;
  /** At the coding desk the hands belong to typing and desk actions, not to sitting. */
  handsFree = false;
  private nextStyle = 0;
  private readonly drop: number;
  private readonly seatLocal: THREE.Vector3;

  constructor(
    vrm: VRM,
    private ik: ArmIK,
  ) {
    const n = (b: 'hips' | 'leftUpperLeg' | 'leftLowerLeg') => vrm.humanoid.getNormalizedBoneNode(b);
    vrm.scene.updateMatrixWorld(true);
    const hips = n('hips')?.getWorldPosition(new THREE.Vector3()) ?? new THREE.Vector3(0, 0.9, 0);
    const thigh = n('leftLowerLeg')?.position.length() ?? 0.4;
    this.drop = thigh * 0.95;
    // Bottom of the buttocks when seated, in model space.
    this.seatLocal = vrm.scene.worldToLocal(hips.clone()).add(new THREE.Vector3(0, -this.drop - thigh * 0.18, 0));
  }

  /** 0..1, how far into the sitting pose she is. */
  get seated(): number {
    return this.k;
  }

  get sitting(): boolean {
    return this.target === 1;
  }

  /** Seat line height in model space (the couch cushion is built to this). */
  get seatY(): number {
    return this.seatLocal.y;
  }

  /** `onCouch`: a backrest behind her, so no leaning back on her hands. */
  begin(now: number, onCouch = false): void {
    this.target = 1;
    this.onCouch = onCouch;
    const styles = this.styles();
    this.style = styles[Math.floor(Math.random() * styles.length)];
    this.nextStyle = now + rand(10, 20);
  }

  private styles(): readonly SitStyle[] {
    return this.onCouch ? STYLES.filter((s) => s !== 'leanBack') : STYLES;
  }

  /** Dev/demo: pick the resting style directly. */
  setStyle(style: SitStyle, now: number): void {
    this.style = style;
    this.nextStyle = now + 1000;
  }

  end(): void {
    this.target = 0;
  }

  /** Where the seat line will be once fully seated, in the window's CSS px. */
  seatOnScreen(camera: THREE.Camera, canvas: HTMLCanvasElement): { x: number; y: number } {
    // When she is not held, the rig pivot and the model offset cancel out, so model
    // space is world space; `seatLocal` already includes the seated drop.
    const s = this.seatLocal.clone().project(camera);
    return { x: ((s.x + 1) / 2) * canvas.clientWidth, y: ((1 - s.y) / 2) * canvas.clientHeight };
  }

  update(t: number, dt: number, pose: Pose, energy: number): void {
    this.k += Math.sign(this.target - this.k) * Math.min(Math.abs(this.target - this.k), dt / TRANSITION);
    if (this.k <= 0.001) return;
    const e = ease(this.k);
    if (this.target === 1 && t >= this.nextStyle) {
      const others = this.styles().filter((s) => s !== this.style);
      this.style = others[Math.floor(Math.random() * others.length)];
      this.nextStyle = t + rand(10, 20);
    }

    pose.rootY -= this.drop * e;
    // Legs: thighs forward, shins down, lazily swinging in turn.
    const swing = (0.08 + 0.22 * energy) * e;
    const kick = Math.sin(t * (1.6 + 1.4 * energy));
    pose.add('leftUpperLeg', -1.45 * e, 0, 0.04 * e);
    pose.add('rightUpperLeg', -1.45 * e, 0, -0.04 * e);
    pose.add('leftLowerLeg', 1.45 * e + kick * swing, 0, 0);
    pose.add('rightLowerLeg', 1.45 * e - kick * swing, 0, 0);
    pose.add('leftFoot', 0.15 * e);
    pose.add('rightFoot', 0.15 * e);

    // On the couch she rests against the backrest; on an edge she sits up.
    const lean = this.onCouch ? -0.08 : this.style === 'leanBack' ? -0.14 : this.style === 'handsInLap' ? 0.1 : 0.04;
    pose.add('spine', lean * e);
    pose.add('head', -lean * 0.5 * e);

    // Hands: on the seat beside her, in her lap, or behind her, propping her up.
    if (this.handsFree) return;
    for (const side of ['left', 'right'] as const) {
      const sx = side === 'left' ? 1 : -1;
      const goal =
        this.style === 'handsInLap'
          ? {
              // Left hand rests over the right one, like folded hands.
              pos: [side === 'left' ? 0.03 : -0.06, side === 'left' ? 0.09 : 0.07, 0.2] as [number, number, number],
              pole: [sx, -0.5, -0.4] as [number, number, number],
              exit: 'front' as const,
              layer: side === 'left' ? 0.03 : 0,
            }
          : this.style === 'leanBack'
            ? { pos: [0.15 * sx, -0.07, -0.13] as [number, number, number], pole: [sx, 0.2, -1] as [number, number, number], exit: 'side' as const }
            : { pos: [0.18 * sx, -0.07, 0.04] as [number, number, number], pole: [sx, 0.2, -0.6] as [number, number, number], exit: 'side' as const };
      this.ik.request(side, { frame: 'hips', ...goal, weight: e });
    }
  }
}
