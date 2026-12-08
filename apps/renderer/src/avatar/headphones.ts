// Headphones she puts on while you play music, and the way she listens: a groove on the
// beat, eyes closed now and then, little sung phrases with notes floating up.
//
// The headphones are built to the model's own head (measured from its mesh at rest) and
// follow the head bone each frame, like any worn prop here. Putting them on and taking
// them off is done with both hands (arm IK in the head's frame).

import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { ArmIK } from './ik';
import type { Face } from './face';
import type { Pose } from './pose';

interface HeadShape {
  /** Middle of the head at ear height (world, at rest). */
  ears: THREE.Vector3;
  /** Half the head's width at ear height, hair included. */
  halfWidth: number;
  /** Top of the head (hair) above the ear centre. */
  top: number;
  /** Model scale vs a 1.6 m reference. */
  k: number;
}

function measureHead(vrm: VRM): HeadShape {
  vrm.scene.updateMatrixWorld(true);
  const head = vrm.humanoid.getRawBoneNode('head')!.getWorldPosition(new THREE.Vector3());
  const box = new THREE.Box3().setFromObject(vrm.scene);
  const k = (box.max.y - box.min.y) / 1.6;
  const crown = box.max.y;
  const eyeY = head.y + (crown - head.y) * 0.38;
  const earY = eyeY - 0.022 * k;
  let halfWidth = 0.075 * k;
  let front = head.z + 0.06 * k;
  let back = head.z - 0.08 * k;
  let top = head.y + 0.16 * k;
  const v = new THREE.Vector3();
  vrm.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    const pos = mesh.isMesh ? (mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined) : undefined;
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      const dx = Math.abs(v.x - head.x);
      if (Math.abs(v.y - earY) < 0.03 * k && dx < 0.16 * k) {
        halfWidth = Math.max(halfWidth, dx);
        front = Math.max(front, v.z);
        back = Math.min(back, v.z);
      }
      // Crown height along the middle line (ignores animal ears and side buns).
      if (dx < 0.03 * k && v.y > head.y && v.y < head.y + 0.4 * k && Math.abs(v.z - head.z) < 0.08 * k) top = Math.max(top, v.y);
    }
  });
  const ears = new THREE.Vector3(head.x, earY, (front + back) / 2 + 0.005 * k);
  return { ears, halfWidth, top: top - earY, k };
}

function build(h: HeadShape, accent: string): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.MeshToonMaterial({ color: '#2a2833' });
  const soft = new THREE.MeshToonMaterial({ color: '#4a4656' });
  // The character's colour, lightened so it reads on dark cups.
  const trim = new THREE.MeshBasicMaterial({ color: new THREE.Color(accent).lerp(new THREE.Color('#ffffff'), 0.45) });
  const k = h.k;
  const cupR = 0.042 * k;
  const cupX = h.halfWidth + 0.012 * k;
  // Band: an arch from ear to ear over the crown (half an ellipse).
  const archH = h.top + 0.012 * k;
  const curve = new THREE.EllipseCurve(0, 0, cupX, archH, 0, Math.PI, false, 0);
  const pts = curve.getPoints(40).map((p) => new THREE.Vector3(p.x, p.y, 0));
  const band = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.009 * k, 8, false), body);
  g.add(band);
  const pad = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.slice(12, 29)), 16, 0.012 * k, 8, false), soft);
  g.add(pad);
  for (const sx of [-1, 1]) {
    const cup = new THREE.Group();
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(cupR, cupR * 0.92, 0.026 * k, 24), body);
    shell.rotation.z = Math.PI / 2;
    cup.add(shell);
    const cushion = new THREE.Mesh(new THREE.TorusGeometry(cupR * 0.78, 0.011 * k, 8, 24), soft);
    cushion.rotation.y = Math.PI / 2;
    cushion.position.x = -sx * 0.014 * k;
    cup.add(cushion);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(cupR * 0.7, 0.0035 * k, 6, 24), trim);
    ring.rotation.y = Math.PI / 2;
    ring.position.x = sx * 0.0135 * k;
    cup.add(ring);
    const dot = new THREE.Mesh(new THREE.CircleGeometry(cupR * 0.28, 16), trim);
    dot.rotation.y = (sx * Math.PI) / 2;
    dot.position.x = sx * 0.0137 * k;
    cup.add(dot);
    cup.position.set(sx * (cupX + 0.008 * k), 0, 0);
    g.add(cup);
  }
  return g;
}

type Phase = 'off' | 'putting' | 'on' | 'removing';
const PUT_S = 1.3;
const REMOVE_S = 1.1;
const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

export class Headphones {
  readonly group = new THREE.Group();
  private head: THREE.Object3D;
  private restQuatInv: THREE.Quaternion;
  private restScale: number;
  private offset: THREE.Vector3;
  private shape: HeadShape;
  private accent = '';
  private phase: Phase = 'off';
  private t0 = 0;
  private want = false;
  /** Seconds to the next sung phrase, and when the current one ends. */
  private nextSing = 6;
  private singUntil = 0;
  private eyesClosedUntil = 0;
  private nextEyes = 4;
  /** Called while she sings (to float notes up from her head). */
  onNote: () => void = () => {};

  constructor(vrm: VRM, parent: THREE.Object3D) {
    this.shape = measureHead(vrm);
    this.head = vrm.humanoid.getRawBoneNode('head')!;
    const restPos = this.head.getWorldPosition(new THREE.Vector3());
    this.restQuatInv = this.head.getWorldQuaternion(new THREE.Quaternion()).invert();
    this.restScale = this.head.getWorldScale(new THREE.Vector3()).x;
    this.offset = this.shape.ears.clone().sub(restPos);
    parent.add(this.group);
    this.group.visible = false;
  }

  setAccent(accent: string) {
    if (accent === this.accent) return;
    this.accent = accent;
    this.group.clear();
    this.group.add(build(this.shape, accent));
  }

  /** Music on: put them on (when the hands are free); off: take them off. */
  setWanted(on: boolean) {
    this.want = on;
  }

  get wearing(): boolean {
    return this.phase === 'on';
  }

  /** Both hands are needed while putting them on or taking them off. */
  get handsBusy(): boolean {
    return this.phase === 'putting' || this.phase === 'removing';
  }

  dispose() {
    this.group.removeFromParent();
  }

  /**
   * One frame. `free`: she may use her hands (not held, not mid-reaction). `seated`
   * makes the groove smaller. `talking`: no singing over her own voice.
   */
  update(now: number, dt: number, pose: Pose, ik: ArmIK, face: Face, opts: { free: boolean; seated: boolean; talking: boolean; beat: number }) {
    // Start / finish the put-on and take-off moves.
    if (this.phase === 'off' && this.want && opts.free) this.begin('putting', now);
    else if (this.phase === 'on' && !this.want && opts.free) this.begin('removing', now);
    const t = now - this.t0;
    if (this.phase === 'putting' && t >= PUT_S) this.phase = 'on';
    if (this.phase === 'removing' && t >= REMOVE_S) this.phase = 'off';

    // Where the headphones sit relative to the head: lifted above it during the moves.
    let lift = 0;
    let scale = 1;
    let handW = 0;
    if (this.phase === 'putting') {
      const u = t / PUT_S;
      lift = (1 - smooth(clamp01((u - 0.3) / 0.4))) * 0.11; // held up, then lowered over the ears
      scale = 0.6 + 0.4 * smooth(clamp01(u / 0.25));
      handW = smooth(clamp01(u / 0.3)) * (1 - smooth(clamp01((u - 0.78) / 0.22)));
    } else if (this.phase === 'removing') {
      const u = t / REMOVE_S;
      lift = smooth(clamp01((u - 0.3) / 0.35)) * 0.11;
      scale = 1 - 0.4 * smooth(clamp01((u - 0.7) / 0.3));
      handW = smooth(clamp01(u / 0.3)) * (1 - smooth(clamp01((u - 0.75) / 0.25)));
    }
    this.group.visible = this.phase !== 'off';
    if (handW > 0.001) {
      // Hands at the cups, rising with them (head frame; +X is her left).
      const y = 0.0 + lift * 0.9;
      ik.request('left', { frame: 'head', pos: [0.105, y, 0], pole: [1, -0.4, -0.5], weight: handW, exit: 'side' });
      ik.request('right', { frame: 'head', pos: [-0.105, y, 0], pole: [-1, -0.4, -0.5], weight: handW, exit: 'side' });
      pose.add('head', 0.08 * handW, 0, 0); // chin down a little while she fits them
    }
    if (this.group.visible) this.follow(lift * this.shape.k, scale);

    if (this.phase === 'on') this.groove(now, dt, pose, face, opts);
  }

  private begin(p: Phase, now: number) {
    this.phase = p;
    this.t0 = now;
  }

  private follow(lift: number, scale: number) {
    const q = this.head.getWorldQuaternion(new THREE.Quaternion()).multiply(this.restQuatInv);
    // She may be scaled (popping in or out): so are the headphones.
    const grow = this.head.getWorldScale(new THREE.Vector3()).x / this.restScale;
    const off = this.offset.clone().add(new THREE.Vector3(0, lift, 0)).multiplyScalar(grow);
    const p = this.head.getWorldPosition(new THREE.Vector3()).add(off.applyQuaternion(q));
    const parent = this.group.parent!;
    parent.updateMatrixWorld();
    this.group.position.copy(parent.worldToLocal(p));
    this.group.quaternion.copy(parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q));
    this.group.scale.setScalar(scale * grow);
  }

  /** Listening: nod on the beat, sway, eyes closed now and then, sing a little. */
  private groove(now: number, dt: number, pose: Pose, face: Face, opts: { seated: boolean; talking: boolean; beat: number }) {
    const ph = (now / opts.beat) * Math.PI * 2;
    const nod = Math.pow(Math.max(0, Math.sin(ph)), 2); // sharp-ish down-beat
    const amp = opts.seated ? 0.7 : 1;
    pose.add('head', 0.07 * nod * amp, 0, Math.sin(ph / 2) * 0.05 * amp);
    pose.add('neck', 0.03 * nod * amp, 0, 0);
    pose.add('spine', 0, Math.sin(ph / 4) * 0.04 * amp, Math.sin(ph / 2) * 0.025 * amp);
    if (!opts.seated) pose.add('hips', 0, 0, Math.sin(ph / 2) * 0.02);
    face.want('happy', 0.25);

    // Eyes closed, enjoying it, for a few beats now and then.
    this.nextEyes -= dt;
    if (this.nextEyes <= 0) {
      this.eyesClosedUntil = now + 1.6 + Math.random() * 2;
      this.nextEyes = 7 + Math.random() * 9;
    }
    if (now < this.eyesClosedUntil) {
      face.wantLid(0.92);
      face.want('relaxed', 0.5);
    }

    // A sung phrase every so often: the mouth follows the beat, notes float up.
    this.nextSing -= dt;
    if (this.nextSing <= 0 && !opts.talking) {
      this.singUntil = now + 2.5 + Math.random() * 3;
      this.nextSing = 9 + Math.random() * 12;
    }
    if (now < this.singUntil && !opts.talking) {
      const syl = Math.max(0, Math.sin(ph * 2 + Math.sin(now * 1.7)));
      face.want('aa', 0.15 + 0.45 * syl);
      face.want(Math.sin(now * 0.9) > 0 ? 'ou' : 'oh', 0.3 * syl);
      face.wantLid(0.5);
      if (Math.random() < dt * 1.6) this.onNote();
    }
  }
}
