import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { Face } from './face';
import type { Pose } from './pose';
import type { Reactions } from './reactions';

const G = 14; // a little more than real gravity: snappier swings
const DAMPING = 2.4;
/** Past ~30° her feet leave the 400 px window. */
const MAX_ANGLE = 0.55;
/** Fraction of the window's acceleration that reaches the pendulum. */
const DRIVE = 0.45;
/** End the hold if the window stops moving for this long after a native drag. */
const DRAG_IDLE_RELEASE = 0.7;

/**
 * Picked up by the cursor: the body hangs from the grab point and swings like a
 * damped pendulum driven by the window's acceleration while it is dragged.
 * `rig` is the pivot; the model is offset inside it so the grab point stays put.
 */
export class Grab {
  held = false;
  private native = false;
  private theta = 0;
  private omega = 0;
  private pivot = new THREE.Vector3();
  /** Pendulum length: grab point to hips, fixed when picked up. */
  private length = 0.6;
  private heldSince = 0;
  private lastMoveAt = 0;
  private win: { x: number; t: number } | null = null;
  private vx = 0;
  private ax = 0;
  private lastVx = 0;

  constructor(
    private vrm: VRM,
    private rig: THREE.Object3D,
    private face: Face,
    private reactions: Reactions,
  ) {}

  begin(point: THREE.Vector3, now: number) {
    if (this.held) return;
    this.held = true;
    this.native = false;
    this.heldSince = now;
    const chest = this.vrm.humanoid.getRawBoneNode('chest') ?? this.vrm.humanoid.getRawBoneNode('spine');
    const minY = chest ? chest.getWorldPosition(new THREE.Vector3()).y : 1.1;
    // Re-base the pivot only when hanging straight, so nothing jumps.
    if (Math.abs(this.theta) < 0.02) {
      this.pivot.set(point.x, Math.max(point.y, minY), 0);
      this.rig.position.copy(this.pivot);
      this.vrm.scene.position.set(-this.pivot.x, -this.pivot.y, 0);
      const hips = this.vrm.humanoid.getRawBoneNode('hips');
      const hipsY = hips ? hips.getWorldPosition(new THREE.Vector3()).y : 0.9;
      this.length = Math.max(0.35, this.pivot.y - hipsY + 0.15);
    }
    this.face.show('surprised', 1, 0.6, now);
  }

  /** The OS is now moving the window (native drag). */
  nativeDragStarted(now: number) {
    this.native = true;
    this.lastMoveAt = now;
  }

  /** `quiet`: the caller decides what happens next (sit on a window or land). */
  release(now: number, opts: { quiet?: boolean } = {}) {
    if (!this.held) return;
    this.held = false;
    this.native = false;
    if (!opts.quiet) this.reactions.land(now);
  }

  /** Window position in physical px, from Tauri's onMoved. */
  windowMoved(x: number, now: number) {
    if (this.win && now > this.win.t) {
      const v = (x - this.win.x) / (now - this.win.t);
      this.vx += (v - this.vx) * 0.5;
    }
    this.win = { x, t: now };
    this.lastMoveAt = now;
  }

  update(now: number, dt: number, pose: Pose, worldPerPx: number, swing: number) {
    if (this.held && this.native && now - this.lastMoveAt > DRAG_IDLE_RELEASE && now - this.heldSince > 0.5) {
      this.release(now);
    }
    // Window velocity decays when move events stop; acceleration drives the swing.
    if (now - this.lastMoveAt > 0.05) this.vx *= Math.exp(-dt * 10);
    const a = dt > 0 ? (this.vx - this.lastVx) / dt : 0;
    this.lastVx = this.vx;
    this.ax += (a - this.ax) * Math.min(1, dt * 20);

    const active = this.held || Math.abs(this.theta) > 0.002 || Math.abs(this.omega) > 0.002;
    if (active) {
      const L = this.length;
      const accel = this.held ? this.ax * worldPerPx * swing * DRIVE : 0;
      const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        this.omega += (-(G / L) * Math.sin(this.theta) - (accel / L) * Math.cos(this.theta) - DAMPING * this.omega) * h;
        this.theta += this.omega * h;
        if (Math.abs(this.theta) > MAX_ANGLE) {
          // Soft stop: clamp and bounce back a little instead of sticking.
          this.theta = Math.sign(this.theta) * MAX_ANGLE;
          this.omega *= -0.3;
        }
      }
    } else {
      this.theta = 0;
      this.omega = 0;
      // Hanging straight and let go: move the pivot back to her feet, so scaling
      // and anything else that uses the rig origin works from the floor again.
      if (!this.held && this.pivot.lengthSq() > 0) {
        this.pivot.set(0, 0, 0);
        this.rig.position.set(0, 0, 0);
      }
    }
    this.rig.rotation.z = this.theta;
    this.vrm.scene.position.set(-this.pivot.x + pose.rootX, -this.pivot.y + pose.rootY, 0);

    if (!this.held) return;
    // Dangling: arms up and out, legs kicking, a worried face.
    const t = now - this.heldSince;
    const lift = Math.min(1, t / 0.25);
    const kick = Math.sin(t * 7) * 0.18;
    pose.add('leftUpperArm', 0, 0, 0.45 * lift + Math.sin(t * 5) * 0.08);
    pose.add('rightUpperArm', 0, 0, -0.45 * lift - Math.sin(t * 5 + 1) * 0.08);
    pose.add('leftLowerArm', 0, -0.4 * lift, 0.25 * lift);
    pose.add('rightLowerArm', 0, 0.4 * lift, -0.25 * lift);
    pose.add('leftUpperLeg', (-0.12 + kick) * lift);
    pose.add('rightUpperLeg', (-0.12 - kick) * lift);
    pose.add('leftLowerLeg', (0.35 - kick * 0.5) * lift);
    pose.add('rightLowerLeg', (0.35 + kick * 0.5) * lift);
    pose.add('spine', 0, 0, -this.theta * 0.15);
    this.face.want('surprised', 0.35);
    this.face.want('sad', 0.25);
  }
}
