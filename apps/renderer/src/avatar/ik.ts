import * as THREE from 'three';
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm';

export type Side = 'left' | 'right';
/** A body bone, or 'world' for a target given directly in world space (metres). */
export type Frame = 'hips' | 'chest' | 'head' | 'world';

/**
 * Where a hand should go, in the local space of a body bone (metres for a
 * reference adult; scaled to each model's arm length). +X is the model's left,
 * +Y up, +Z forward. `pole` is the direction the elbow should point.
 */
export interface ArmGoal {
  frame: Frame;
  pos: [number, number, number];
  pole: [number, number, number];
  weight: number;
  /**
   * Extra forward offset (reference metres) applied after the target is pushed
   * out of the body, so one hand can rest in front of the other instead of
   * passing through it.
   */
  layer?: number;
  /** Which way to leave the body if the target is inside it (default: nearest surface). */
  exit?: 'front' | 'back' | 'side';
}

/** Gap kept between the wrist target and the body surface (reference metres). */
const SKIN_MARGIN = 0.035;
const BIN = 0.02;

/**
 * The torso's shape, measured once from the model's own mesh in its rest pose:
 * for every 2 cm of height, how far the body reaches forward, backward and to
 * the side. Arms are excluded (they point sideways in the rest T-pose). Lets
 * poses keep hands on the surface of any model, thin or bulky.
 */
class BodyProfile {
  private front: number[] = [];
  private back: number[] = [];
  private half: number[] = [];
  private y0 = 0;

  constructor(vrm: VRM, facing: number) {
    vrm.scene.updateMatrixWorld(true);
    // Model space that faces +Z for every VRM version (VRM 0.x faces -Z locally).
    const toScene = vrm.scene.matrixWorld.clone().invert().premultiply(new THREE.Matrix4().makeScale(facing, 1, facing));
    const shoulder = vrm.humanoid.getNormalizedBoneNode('leftUpperArm')?.getWorldPosition(new THREE.Vector3());
    // Near shoulder height the T-pose arms stick out, so only count a narrow core;
    // lower down there are no arms, so loose clothing at full width counts too.
    const shoulderX = shoulder ? Math.abs(shoulder.x) : 0.16;
    const armpitY = shoulder ? shoulder.y - 0.12 : 1.2;
    const limitAt = (y: number) => (y > armpitY ? shoulderX * 0.75 : shoulderX * 1.6);
    const box = new THREE.Box3().setFromObject(vrm.scene);
    this.y0 = box.min.y;
    const bins = Math.ceil((box.max.y - box.min.y) / BIN) + 1;
    this.front = new Array(bins).fill(-Infinity);
    this.back = new Array(bins).fill(Infinity);
    this.half = new Array(bins).fill(0);
    const v = new THREE.Vector3();
    vrm.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      const pos = mesh.isMesh ? (mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined) : undefined;
      if (!pos) return;
      const m = mesh.matrixWorld.clone().premultiply(toScene);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m);
        if (Math.abs(v.x) > limitAt(v.y)) continue;
        const b = Math.floor((v.y - this.y0) / BIN);
        if (b < 0 || b >= bins) continue;
        if (v.z > this.front[b]) this.front[b] = v.z;
        if (v.z < this.back[b]) this.back[b] = v.z;
        if (Math.abs(v.x) > this.half[b]) this.half[b] = Math.abs(v.x);
      }
    });
  }

  /** Body extent around height y (widest of the neighbouring bins), or null outside the body. */
  private at(y: number): { front: number; back: number; half: number } | null {
    const b = Math.floor((y - this.y0) / BIN);
    let front = -Infinity;
    let back = Infinity;
    let half = 0;
    for (let i = b - 2; i <= b + 2; i++) {
      if (i < 0 || i >= this.front.length || this.front[i] === -Infinity) continue;
      front = Math.max(front, this.front[i]);
      back = Math.min(back, this.back[i]);
      half = Math.max(half, this.half[i]);
    }
    return front === -Infinity ? null : { front, back, half };
  }

  /** Moves a point (model space) that is inside the body out through the nearest surface. */
  pushOut(p: THREE.Vector3, margin: number, exit?: 'front' | 'back' | 'side'): void {
    const b = this.at(p.y);
    if (!b) return;
    const inside = Math.abs(p.x) < b.half + margin && p.z < b.front + margin && p.z > b.back - margin;
    if (!inside) return;
    const toFront = b.front + margin - p.z;
    const toBack = p.z - (b.back - margin);
    const toSide = b.half + margin - Math.abs(p.x);
    const least = exit === 'front' ? toFront : exit === 'back' ? toBack : exit === 'side' ? toSide : Math.min(toFront, toBack, toSide);
    if (least === toFront) p.z = b.front + margin;
    else if (least === toBack) p.z = b.back - margin;
    else p.x = Math.sign(p.x || 1) * (b.half + margin);
  }
}

/** Upper + lower arm of a reference adult (~1.6 m tall), metres. */
const REFERENCE_ARM = 0.5;

interface Arm {
  upper: THREE.Object3D;
  lower: THREE.Object3D;
  hand: THREE.Object3D;
  /** Rest direction of each child, in its parent bone's local space. */
  dirUpper: THREE.Vector3;
  dirLower: THREE.Vector3;
  len1: number;
  len2: number;
}

const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const v3 = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const q2 = new THREE.Quaternion();

/**
 * Two-bone arm IK on the normalized humanoid. Goals from several layers (stance,
 * fidget, sitting) are requested each frame and blended in order on top of the
 * pose that was already applied; `solve` runs after `Pose.apply`.
 */
export class ArmIK {
  private arms: Partial<Record<Side, Arm>> = {};
  private frames: Partial<Record<Frame, THREE.Object3D>> = {};
  private goals: Record<Side, ArmGoal[]> = { left: [], right: [] };
  private scale = 1;
  private body: BodyProfile;
  /** +1 for VRM 1.0, -1 for VRM 0.x (faces -Z in its own space). */
  private facing: number;

  constructor(private vrm: VRM) {
    this.facing = vrm.meta.metaVersion === '0' ? -1 : 1;
    const n = (b: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(b);
    for (const side of ['left', 'right'] as const) {
      const upper = n(`${side}UpperArm`);
      const lower = n(`${side}LowerArm`);
      const hand = n(`${side}Hand`);
      if (!upper || !lower || !hand) continue;
      this.arms[side] = {
        upper,
        lower,
        hand,
        dirUpper: lower.position.clone().normalize(),
        dirLower: hand.position.clone().normalize(),
        len1: lower.position.length(),
        len2: hand.position.length(),
      };
    }
    const chest = n('chest') ?? n('upperChest') ?? n('spine');
    this.frames = { hips: n('hips') ?? undefined, chest: chest ?? undefined, head: n('head') ?? undefined };
    const a = this.arms.left ?? this.arms.right;
    if (a) this.scale = (a.len1 + a.len2) / REFERENCE_ARM;
    this.body = new BodyProfile(vrm, this.facing);
  }

  /** Shoulder position (world) and full arm length, for reach checks. */
  shoulder(side: Side): { pos: THREE.Vector3; length: number } | null {
    const a = this.arms[side];
    return a ? { pos: a.upper.getWorldPosition(new THREE.Vector3()), length: a.len1 + a.len2 } : null;
  }

  request(side: Side, goal: ArmGoal): void {
    if (goal.weight > 0.001) this.goals[side].push(goal);
  }

  /** `busy` (0..1 per side) fades IK out where a reaction or the grab moves that arm. */
  solve(busy: Record<Side, number>): void {
    let dirty = true;
    for (const side of ['left', 'right'] as const) {
      const arm = this.arms[side];
      const goals = this.goals[side];
      this.goals[side] = [];
      if (!arm || goals.length === 0) continue;
      const free = 1 - Math.min(1, busy[side]);
      if (free <= 0.001) continue;
      if (dirty) {
        this.vrm.scene.updateMatrixWorld(true);
        dirty = false;
      }
      for (const g of goals) this.aim(arm, g, g.weight * free);
    }
  }

  private aim(arm: Arm, g: ArmGoal, w: number) {
    const frame = g.frame === 'world' ? this.vrm.scene.parent ?? this.vrm.scene : this.frames[g.frame];
    if (!frame) return;
    if (g.frame === 'world') {
      this.solveTo(arm, new THREE.Vector3(...g.pos), new THREE.Vector3(...g.pole).normalize(), w);
      return;
    }
    const s = this.scale;
    const f = this.facing;
    // Goals are authored facing +Z; bone frames of a VRM 0.x model face -Z.
    const inFrame = new THREE.Vector3(g.pos[0] * s * f, g.pos[1] * s, g.pos[2] * s * f);
    // Target in (facing) model space: keep it out of the body, then apply the layer offset.
    const local = this.vrm.scene.worldToLocal(frame.localToWorld(inFrame));
    local.x *= f;
    local.z *= f;
    this.body.pushOut(local, SKIN_MARGIN * s, g.exit);
    local.z += (g.layer ?? 0) * s;
    local.x *= f;
    local.z *= f;
    const target = this.vrm.scene.localToWorld(local);
    const pole = new THREE.Vector3(g.pole[0] * f, g.pole[1], g.pole[2] * f)
      .applyQuaternion(frame.getWorldQuaternion(q1))
      .normalize();
    this.solveTo(arm, target, pole, w);
  }

  /** Two-bone solve to a world-space target with a world-space elbow hint. */
  private solveTo(arm: Arm, target: THREE.Vector3, pole: THREE.Vector3, w: number) {
    const shoulder = arm.upper.getWorldPosition(new THREE.Vector3());

    // Elbow from the two segment lengths (law of cosines), bent toward the pole.
    const { len1, len2 } = arm;
    const toTarget = v1.subVectors(target, shoulder);
    const d = THREE.MathUtils.clamp(toTarget.length(), Math.abs(len1 - len2) + 1e-4, (len1 + len2) * 0.999);
    const u = toTarget.normalize();
    const a = (len1 * len1 - len2 * len2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, len1 * len1 - a * a));
    const side = v2.copy(pole).addScaledVector(u, -pole.dot(u));
    if (side.lengthSq() < 1e-8) side.set(0, -1, 0);
    side.normalize();
    const elbow = new THREE.Vector3().copy(shoulder).addScaledVector(u, a).addScaledVector(side, h);
    const hand = new THREE.Vector3().copy(shoulder).addScaledVector(u, d);

    // Upper arm: rotate its rest child direction onto shoulder→elbow (in the parent's space).
    this.pointBone(arm.upper, arm.dirUpper, v3.subVectors(elbow, shoulder), w);
    arm.upper.updateWorldMatrix(false, true);
    // Lower arm: from where the elbow actually is now, aim at the hand target.
    const elbowNow = arm.lower.getWorldPosition(new THREE.Vector3());
    this.pointBone(arm.lower, arm.dirLower, v3.subVectors(hand, elbowNow), w);
    arm.lower.updateWorldMatrix(false, true);
  }

  /** Blends `bone`'s rotation toward one that points `restDir` along `worldDir`. */
  private pointBone(bone: THREE.Object3D, restDir: THREE.Vector3, worldDir: THREE.Vector3, w: number) {
    const parentInv = bone.parent!.getWorldQuaternion(q1).invert();
    const local = worldDir.clone().normalize().applyQuaternion(parentInv);
    q2.setFromUnitVectors(restDir, local);
    bone.quaternion.slerp(q2, w);
  }
}
