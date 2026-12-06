import * as THREE from 'three';
import { VRMSpringBoneCollider, VRMSpringBoneColliderShapeCapsule, type VRM } from '@pixiv/three-vrm';

const OUR_GROUP = 'eyecandy-thighs';

interface JointLike {
  bone: THREE.Object3D;
  colliderGroups: Array<{ colliders: VRMSpringBoneCollider[]; name?: string }>;
  settings: { dragForce: number; stiffness: number; gravityPower: number; gravityDir: THREE.Vector3 };
}

interface Original {
  dragForce: number;
  stiffness: number;
  gravityPower: number;
  gravityDir: THREE.Vector3;
}

interface SkirtJoint {
  joint: JointLike;
  /** -1 (back of the skirt) .. 1 (front), from its rest position around the hips. */
  front: number;
}

/**
 * Keeps skirts and hair (VRM spring bones) well-behaved:
 * - `calm`: while her body is moved by something other than her own motion (chair
 *   spins, sitting down), damping and stiffness go up, then ease back.
 * - `drape`: while she sits, the skirt's springs are pulled forward along her thighs
 *   instead of straight down. Without this, models that have no leg colliders let
 *   the rising thighs pass straight through the skirt.
 * - Thigh colliders: every skirt joint also collides with a capsule along each thigh,
 *   so the skirt rests on her legs when she sits, even on models that ship without
 *   leg colliders (their thighs would otherwise pass straight through the skirt).
 * Skirt joints are found by position at rest: between the knees and just above the
 * hips, near the body's centre line, and not part of the head (long hair).
 */
export class ClothCalm {
  private orig = new Map<JointLike, Original>();
  private skirt: SkirtJoint[] = [];
  private calm = 0;
  private drape = 0;
  private thighColliders: VRMSpringBoneCollider[] = [];

  constructor(vrm: VRM) {
    const joints = [...(vrm.springBoneManager?.joints ?? [])] as unknown as JointLike[];
    for (const j of joints) {
      this.orig.set(j, {
        dragForce: j.settings.dragForce,
        stiffness: j.settings.stiffness,
        gravityPower: j.settings.gravityPower,
        gravityDir: j.settings.gravityDir.clone(),
      });
    }
    const h = vrm.humanoid;
    vrm.scene.updateMatrixWorld(true);
    const hips = h.getRawBoneNode('hips');
    const knee = h.getRawBoneNode('leftLowerLeg');
    const head = h.getRawBoneNode('head');
    if (!hips || !knee) return;
    const hipsPos = hips.getWorldPosition(new THREE.Vector3());
    const kneeY = knee.getWorldPosition(new THREE.Vector3()).y;
    const k = Math.max(0.5, hipsPos.y / 0.85);
    const p = new THREE.Vector3();
    const underHead = (o: THREE.Object3D) => {
      for (let n: THREE.Object3D | null = o; n; n = n.parent) if (n === head) return true;
      return false;
    };
    for (const j of joints) {
      j.bone.getWorldPosition(p);
      const inBand = p.y > kneeY && p.y < hipsPos.y + 0.12 * k;
      const central = Math.abs(p.x - hipsPos.x) < 0.3 * k;
      if (!inBand || !central || underHead(j.bone)) continue;
      const front = Math.max(-1, Math.min(1, (p.z - hipsPos.z) / (0.08 * k)));
      this.skirt.push({ joint: j, front });
    }
    this.addThighColliders(vrm, k);
    this.resortJoints(vrm);
  }

  /**
   * The manager caches its joint update order, including which colliders each joint
   * depends on (their matrices are only refreshed through that list). After changing
   * collider groups, re-add the joints so the order is rebuilt.
   */
  private resortJoints(vrm: VRM) {
    const m = vrm.springBoneManager as unknown as { deleteJoint(j: unknown): void; addJoint(j: unknown): void } | undefined;
    if (!m) return;
    for (const { joint } of this.skirt) {
      m.deleteJoint(joint);
      m.addJoint(joint);
    }
  }

  /** A capsule from hip to knee on each thigh, added to every skirt joint. */
  private addThighColliders(vrm: VRM, k: number) {
    if (this.skirt.length === 0) return;
    const colliders: VRMSpringBoneCollider[] = [];
    for (const side of ['left', 'right'] as const) {
      const thigh = vrm.humanoid.getRawBoneNode(`${side}UpperLeg`);
      const knee = vrm.humanoid.getRawBoneNode(`${side}LowerLeg`);
      if (!thigh || !knee || knee.parent !== thigh) continue;
      const collider = new VRMSpringBoneCollider(
        new VRMSpringBoneColliderShapeCapsule({
          radius: 0.055 * k,
          offset: new THREE.Vector3(0, 0, 0),
          tail: knee.position.clone(), // the knee, in the thigh bone's own space
        }),
      );
      collider.name = `${OUR_GROUP}-${side}`;
      thigh.add(collider);
      colliders.push(collider);
    }
    if (colliders.length === 0) return;
    this.thighColliders = colliders;
    const group = { colliders, name: OUR_GROUP };
    for (const { joint } of this.skirt) joint.colliderGroups = [...joint.colliderGroups, group];
  }

  /**
   * `calm` 0..1: how much calming this frame needs (rises fast, settles over ~1 s).
   * `seated` 0..1: how far into a sitting pose she is. `yaw`: her body's turn (rad),
   * so "forward" follows her when she is turned.
   */
  update(dt: number, calm: number, seated = 0, yaw = 0): void {
    const c = Math.min(1, Math.max(0, calm));
    this.calm += (c - this.calm) * (1 - Math.exp(-dt * (c > this.calm ? 12 : 1.5)));
    this.drape += (seated - this.drape) * (1 - Math.exp(-dt * 6));
    if (this.calm < 0.001 && this.drape < 0.001 && c === 0 && seated === 0) {
      if (this.calm !== 0 || this.drape !== 0) {
        this.calm = 0;
        this.drape = 0;
        this.apply(0, 0, 0);
      }
      return;
    }
    this.apply(this.calm, this.drape, yaw);
  }

  private apply(l: number, d: number, yaw: number) {
    const skirt = new Set(this.skirt.map((x) => x.joint));
    for (const [j, o] of this.orig) {
      j.settings.dragForce = o.dragForce + (Math.max(o.dragForce, 0.85) - o.dragForce) * l;
      // Skirts only get damping while calming: extra stiffness would hold them
      // straight down while the thighs rise through them.
      j.settings.stiffness = skirt.has(j) ? o.stiffness : o.stiffness * (1 + 3 * l);
      j.settings.gravityPower = o.gravityPower;
      j.settings.gravityDir.copy(o.gravityDir);
    }
    if (d < 0.001) return;
    // Over the lap: forward (her facing, turned by yaw) and a little down.
    // Mostly down with a forward lean: enough to settle the front panels on the lap
    // (the thigh colliders keep it out of the legs) without lifting the skirt.
    const lap = new THREE.Vector3(0, -1, 0.55).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    for (const { joint, front } of this.skirt) {
      const o = this.orig.get(joint)!;
      const f = Math.max(0, front);
      const amount = d * (0.25 + 0.75 * f); // front panels most, sides a little
      joint.settings.gravityDir.copy(o.gravityDir).lerp(lap, amount).normalize();
      // Stiffness pulls a joint back to hanging straight down; relax it so the
      // pull toward the lap wins and the front of the skirt lies over the thighs.
      joint.settings.stiffness = o.stiffness * (1 - 0.35 * d * f);
      joint.settings.gravityPower = o.gravityPower + (Math.max(o.gravityPower, 0.45) - o.gravityPower) * d * f;
    }
  }

  /**
   * Diagnostics: how many skirt joint positions are inside a thigh (closer to the
   * hip-knee segment than the capsule radius), out of how many.
   */
  insideThighs(): { inside: number; under: number; front: number; total: number } {
    let inside = 0;
    let under = 0;
    let frontCount = 0;
    const p = new THREE.Vector3();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const seg = new THREE.Line3();
    const closest = new THREE.Vector3();
    for (const { joint, front } of this.skirt) {
      joint.bone.getWorldPosition(p);
      let nearest = Infinity;
      let below = false;
      for (const c of this.thighColliders) {
        const shape = c.shape as VRMSpringBoneColliderShapeCapsule;
        a.copy(shape.offset).applyMatrix4(c.matrixWorld);
        b.copy(shape.tail).applyMatrix4(c.matrixWorld);
        seg.set(a, b).closestPointToPoint(p, true, closest);
        const dist = closest.distanceTo(p);
        if (dist < shape.radius * 0.8) inside++;
        if (dist < nearest) {
          nearest = dist;
          below = p.y < closest.y - 0.01;
        }
      }
      // A front joint below its thigh = the skirt ended up under the leg.
      if (front > 0.3 && joint.bone.parent && !this.skirt.some((x) => x.joint.bone === joint.bone.parent)) continue;
      if (front > 0.3) {
        frontCount++;
        if (below) under++;
      }
    }
    return { inside, under, front: frontCount, total: this.skirt.length };
  }

  /** Number of joints recognised as skirt (for diagnostics). */
  get skirtJoints(): number {
    return this.skirt.length;
  }

  /**
   * Dev demo: drop the model's own colliders from the skirt (keeps ours), to test
   * models that have none. `ours` false also drops ours (the unfixed worst case).
   */
  demoNoColliders(vrm: VRM, ours = true): void {
    for (const { joint } of this.skirt) {
      joint.colliderGroups = joint.colliderGroups.filter((g) => ours && g.name === OUR_GROUP);
    }
    this.resortJoints(vrm);
  }
}
