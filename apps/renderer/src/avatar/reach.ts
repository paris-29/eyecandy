import * as THREE from 'three';
import type { Face } from './face';
import type { ArmIK, Side } from './ik';
import { curlFingers } from './idle';
import type { Pose } from './pose';

const START = 1.35; // starts reaching when the cursor is this many arm lengths from the shoulder
const FULL = 0.95; // fully reaching at this distance
const HOLD_DIST = 0.07; // metres between hand and cursor that counts as "touching"
const HOLD_AFTER = 0.5; // seconds of touching, nearly still, before she takes hold
const YANK = 2.2; // metres/second of cursor speed that pulls free of her grip

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Reaches for the cursor when it comes within arm's reach, with the nearer hand,
 * fingers opening. If the cursor rests by her hand she takes hold of it (fingers
 * close, a small smile); yanking it away startles her.
 */
export class Reach {
  private side: Side = 'right';
  private weight = 0;
  private target = new THREE.Vector3();
  private hasTarget = false;
  private last: { p: THREE.Vector3; t: number } | null = null;
  private speed = 0;
  private touching = 0;
  holding = false;

  constructor(
    private ik: ArmIK,
    private face: Face,
  ) {}

  /** `cursor`: the cursor on a plane in front of her, world space; null = none. */
  update(now: number, dt: number, pose: Pose, cursor: THREE.Vector3 | null, enabled: boolean): void {
    // Cursor speed, for "yanked away".
    if (cursor && this.last && now > this.last.t) {
      const v = cursor.distanceTo(this.last.p) / (now - this.last.t);
      this.speed += (v - this.speed) * Math.min(1, dt * 12);
    }
    this.last = cursor ? { p: cursor.clone(), t: now } : null;

    let want = 0;
    if (enabled && cursor) {
      const l = this.ik.shoulder('left');
      const r = this.ik.shoulder('right');
      if (l && r) {
        const dl = cursor.distanceTo(l.pos) / l.length;
        const dr = cursor.distanceTo(r.pos) / r.length;
        const nearer: Side = dl < dr ? 'left' : 'right';
        // Switch hands only once the current one has let go.
        if (nearer !== this.side && this.weight < 0.05) this.side = nearer;
        const d = this.side === 'left' ? dl : dr;
        want = smooth(START, FULL, d);
      }
    }
    this.weight += (want - this.weight) * (1 - Math.exp(-dt * 5));
    if (cursor) {
      if (!this.hasTarget) this.target.copy(cursor);
      this.target.lerp(cursor, 1 - Math.exp(-dt * 10));
      this.hasTarget = true;
    }

    // Taking hold and letting go.
    const hand = this.ik.shoulder(this.side);
    const reachable = hand && cursor ? cursor.distanceTo(hand.pos) <= hand.length * 1.02 : false;
    const close = this.weight > 0.9 && reachable && cursor!.distanceTo(this.target) < HOLD_DIST;
    this.touching = close && this.speed < 0.4 ? this.touching + dt : 0;
    if (!this.holding && this.touching > HOLD_AFTER) {
      this.holding = true;
      this.face.show('happy', 0.5, 1.2, now);
    } else if (this.holding && (this.speed > YANK || this.weight < 0.5)) {
      this.holding = false;
      if (this.speed > YANK) this.face.show('surprised', 0.8, 0.6, now);
    }
    if (this.holding) this.face.want('relaxed', 0.3);

    if (this.weight < 0.01 || !this.hasTarget) return;
    const sx = this.side === 'left' ? 1 : -1;
    this.ik.request(this.side, {
      frame: 'world',
      pos: [this.target.x, this.target.y, this.target.z],
      pole: [sx, -1, -0.4],
      weight: this.weight,
    });
    // Open hand while reaching, a gentle grip while holding.
    curlFingers(pose, this.side, this.holding ? 0.7 * this.weight : -0.8 * this.weight);
  }
}
