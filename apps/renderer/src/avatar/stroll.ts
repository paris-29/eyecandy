import type { Pose } from './pose';
import { ARM_DOWN } from './idle';

const TAU = Math.PI * 2;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const STEP_HZ = 1.7; // full gait cycles per second
const SPEED = 0.55; // metres per second (her world scale)
const TURN = 1.15; // radians she turns toward the walking direction (keeps her face visible)

export interface Geometry {
  x: number;
  y: number;
  w: number;
  h: number;
  monX: number;
  monY: number;
  monW: number;
  monH: number;
}

/**
 * Strolling: every so often she walks a little way along the screen. The window
 * moves with her stride; the body plays a walk cycle and turns toward the way
 * she is going, then turns back to face you when she arrives.
 */
export class Stroll {
  walking = false;
  /** Current body yaw (rad); main applies it to the rig. */
  yaw = 0;
  private dir = 1;
  private phase = 0;
  private walked = 0; // window px walked so far
  private distance = 0; // window px to walk
  private origin = { x: 0, y: 0 };
  private next = rand(25, 50);
  private sendAt = 0;
  private pending: { x: number; y: number } | null = null;
  private arrive: (() => void) | null = null;

  constructor(
    private geometry: () => Promise<Geometry | null>,
    private moveTo: (x: number, y: number) => Promise<unknown>,
  ) {}

  /** Seconds until she considers strolling again (after being interrupted, etc.). */
  postpone(seconds: number, now: number) {
    this.next = Math.max(this.next, now + seconds);
  }

  stop() {
    this.walking = false;
    const done = this.arrive;
    this.arrive = null;
    done?.();
  }

  /** Dev demo: walk in place (the window is not moved). */
  demoWalk(dir: number) {
    this.dir = dir;
    this.distance = Infinity;
    this.walked = 0;
    this.walking = true;
    this.yaw = dir * TURN;
    this.moveTo = async () => {};
  }

  /** Walks from window x `fromX` to `toX` (may be off the screen); resolves on arrival or stop. */
  walkTo(fromX: number, y: number, toX: number): Promise<void> {
    this.stop();
    const d = toX - fromX;
    if (Math.abs(d) < 4) return Promise.resolve();
    this.dir = d > 0 ? 1 : -1;
    this.distance = Math.abs(d);
    this.walked = 0;
    this.origin = { x: fromX, y };
    this.walking = true;
    return new Promise((r) => (this.arrive = r));
  }

  /** Walks now (asked to): `dir` -1 left / 1 right, up to `want` px, as far as there is room. */
  async walkNow(dir: -1 | 1, want = 320): Promise<boolean> {
    if (this.walking) return false;
    const g = await this.geometry();
    if (!g) return false;
    const room = dir > 0 ? g.monX + g.monW - g.w - 10 - g.x : g.x - (g.monX + 10);
    const distance = Math.min(want, room);
    if (distance < 40) return false;
    this.dir = dir;
    this.distance = distance;
    this.walked = 0;
    this.origin = { x: g.x, y: g.y };
    this.walking = true;
    return true;
  }

  /** Starts a walk if the timer is up. `energy` makes livelier characters stroll more. */
  async maybeStart(now: number, energy: number): Promise<void> {
    if (this.walking || now < this.next) return;
    this.next = now + rand(35, 80) * (1.4 - 0.8 * energy);
    const g = await this.geometry();
    if (!g) return;
    const left = g.monX + 10;
    const right = g.monX + g.monW - g.w - 10;
    if (right <= left) return;
    const want = rand(160, 520);
    // Head toward the side with more room, sometimes the other way.
    const roomRight = right - g.x;
    const roomLeft = g.x - left;
    let dir = roomRight > roomLeft ? 1 : -1;
    if (Math.random() < 0.3) dir = -dir;
    const room = dir > 0 ? roomRight : roomLeft;
    const distance = Math.min(want, room);
    if (distance < 60) return;
    this.dir = dir;
    this.distance = distance;
    this.walked = 0;
    this.origin = { x: g.x, y: g.y };
    this.walking = true;
  }

  /**
   * Advances the walk and adds the walk cycle to the pose. `pxPerMetre` converts
   * her stride to window movement.
   */
  update(now: number, dt: number, pose: Pose, pxPerMetre: number): void {
    const wantYaw = this.walking ? this.dir * TURN : 0;
    this.yaw += (wantYaw - this.yaw) * (1 - Math.exp(-dt * 6));
    const turned = Math.min(1, Math.abs(this.yaw) / TURN);

    if (this.walking && turned > 0.6) {
      this.phase += dt * STEP_HZ * TAU;
      this.walked += SPEED * pxPerMetre * dt;
      if (this.walked >= this.distance) {
        this.walked = this.distance;
        this.walking = false;
        const done = this.arrive;
        this.arrive = null;
        done?.();
      }
      // Move the window at most ~30 times a second.
      this.pending = { x: this.origin.x + this.dir * this.walked, y: this.origin.y };
      if (now >= this.sendAt || !this.walking) {
        this.sendAt = now + 1 / 30;
        const p = this.pending;
        this.pending = null;
        void this.moveTo(p.x, p.y);
      }
    }

    // While turning on the spot she takes small steps in place.
    const turning = Math.abs(wantYaw - this.yaw) > 0.05;
    if (turning) this.phase += dt * STEP_HZ * TAU;
    // Walk cycle: full stride while walking, small steps while turning.
    const w = this.walking ? Math.max(turned, turning ? 0.35 : 0) : turning ? 0.35 : 0;
    if (w <= 0.01) return;
    const s = Math.sin(this.phase);
    const c = Math.cos(this.phase);
    const kneeL = 0.12 + 0.6 * Math.max(0, Math.sin(this.phase - 0.6));
    const kneeR = 0.12 + 0.6 * Math.max(0, Math.sin(this.phase + Math.PI - 0.6));
    pose.add('leftUpperLeg', -0.42 * s * w);
    pose.add('rightUpperLeg', 0.42 * s * w);
    pose.add('leftLowerLeg', kneeL * w);
    pose.add('rightLowerLeg', kneeR * w);
    pose.add('leftFoot', (-0.15 * Math.max(0, -s) + 0.1 * Math.max(0, s)) * w);
    pose.add('rightFoot', (-0.15 * Math.max(0, s) + 0.1 * Math.max(0, -s)) * w);
    pose.add('hips', 0, 0.08 * s * w, 0.03 * c * w);
    pose.add('spine', 0.04 * w, -0.07 * s * w, 0);
    pose.add('leftUpperArm', 0.32 * s * w, 0, (ARM_DOWN * 0.08) * w);
    pose.add('rightUpperArm', -0.32 * s * w, 0, -(ARM_DOWN * 0.08) * w);
    pose.add('leftLowerArm', 0, -0.25 * w, 0);
    pose.add('rightLowerArm', 0, 0.25 * w, 0);
    pose.rootY += 0.012 * Math.cos(2 * this.phase) * w;
  }
}
