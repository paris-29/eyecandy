import * as THREE from 'three';
import type { ArmIK } from './ik';
import { curlFingers } from './idle';
import type { Pose } from './pose';

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const FLASHES = 6;

/**
 * Hands on the holo keyboard. `activity` 0 = hands resting on the keys, 1 = busy.
 * Busy typing comes in bursts with short pauses; each hand hops between key spots
 * with a finger tap, and every press lights a key on the keyboard.
 */
export class Typing {
  private weight = 0;
  private act = 0;
  private burst = { on: false, until: 0 };
  private hand = {
    left: { cur: new THREE.Vector2(0.1, 0), next: new THREE.Vector2(0.1, 0), at: 0, down: false },
    right: { cur: new THREE.Vector2(-0.1, 0), next: new THREE.Vector2(-0.1, 0), at: 0, down: false },
  };
  private flashes: THREE.Mesh[] = [];
  private flashOwner: THREE.Object3D | null = null;
  private nextFlash = 0;

  constructor(private ik: ArmIK) {}

  /** True during a pause between typing bursts (a good moment to glance up). */
  get pausing(): boolean {
    return this.act > 0.3 && !this.burst.on;
  }

  private ensureFlashes(keyboard: THREE.Object3D, k: number) {
    if (this.flashOwner === keyboard) return;
    this.flashOwner = keyboard;
    this.flashes = [];
    const plane = keyboard.children[0];
    for (let i = 0; i < FLASHES; i++) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(0.03 * k, 0.026 * k),
        new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
      );
      m.rotation.copy(plane.rotation);
      keyboard.add(m);
      this.flashes.push(m);
    }
  }

  private flash(keyboard: THREE.Object3D, x: number, z: number, k: number) {
    const m = this.flashes[this.nextFlash++ % this.flashes.length];
    if (!m) return;
    m.position.set(x, 0.004 * k, z);
    (m.material as THREE.MeshBasicMaterial).opacity = 0.9;
    void keyboard;
  }

  update(
    now: number,
    dt: number,
    pose: Pose,
    keyboard: THREE.Object3D | null,
    on: boolean,
    activity: number,
    handsBusy: { left: number; right: number } = { left: 0, right: 0 },
  ) {
    this.weight += ((on && keyboard ? 1 : 0) - this.weight) * (1 - Math.exp(-dt * 4));
    // Bursts: when busy, type for a while, pause, type again.
    let want = activity;
    if (activity > 0.5) {
      if (now >= this.burst.until) {
        this.burst.on = !this.burst.on;
        this.burst.until = now + (this.burst.on ? rand(0.7, 2.4) : rand(0.25, 0.9));
      }
      if (!this.burst.on) want = 0.12;
    }
    this.act += (want - this.act) * (1 - Math.exp(-dt * 6));
    for (const f of this.flashes) {
      const mat = f.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, mat.opacity - dt * 5);
    }
    if (this.weight < 0.01 || !keyboard) return;
    const k = (keyboard.userData.k as number) ?? 1;
    this.ensureFlashes(keyboard, k);

    // She faces +Z, so her left hand works the +X half of the keyboard. The keyboard
    // group is not rotated (only its plane mesh is), so keyboard space = model space.
    for (const side of ['left', 'right'] as const) {
      const h = this.hand[side];
      const sx = side === 'left' ? 1 : -1;
      const w = this.weight * (1 - Math.min(1, handsBusy[side]));
      if (now >= h.at) {
        const spread = 0.02 + 0.05 * this.act;
        h.next.set(sx * (0.09 + rand(-spread, spread)), rand(-0.035, 0.03) * Math.min(1, this.act * 1.5));
        h.at = now + (this.act > 0.2 ? rand(0.1, 0.26) / (0.5 + this.act) : rand(1.5, 3.5));
      }
      h.cur.lerp(h.next, 1 - Math.exp(-dt * 16));
      // Alternate hands: the phase offset makes one press while the other lifts.
      const tap = this.act * Math.max(0, Math.sin(now * (13 + 7 * this.act) + (side === 'left' ? 0 : Math.PI)));
      const down = tap > 0.7;
      if (down && !h.down && w > 0.3) this.flash(keyboard, h.cur.x * k, h.cur.y * k, k);
      h.down = down;
      const p = keyboard.localToWorld(new THREE.Vector3(h.cur.x * k, (0.01 + 0.02 * tap) * k, h.cur.y * k));
      this.ik.request(side, { frame: 'world', pos: [p.x, p.y, p.z], pole: [sx, -1, -0.6], weight: w });
      curlFingers(pose, side, (0.55 + 0.7 * tap) * w);
    }
    // A slight head bob to the rhythm while typing fast.
    pose.add('head', 0.02 * Math.sin(now * 9) * this.act * this.weight);
    pose.add('spine', 0.05 * this.weight);
  }
}
