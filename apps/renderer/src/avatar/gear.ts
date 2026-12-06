import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';

export type GearKind = 'headband' | 'none';

/** Head measurements from the model's own mesh, in world space at rest (T-pose). */
interface HeadShape {
  center: THREE.Vector3; // middle of the head at eye height
  eyeY: number;
  halfWidth: number; // incl. hair, at eye height
  front: number; // z of the face surface
  back: number; // z of the back of the head (incl. hair)
  k: number; // model scale vs a 1.6 m reference
}

function measureHead(vrm: VRM): HeadShape {
  vrm.scene.updateMatrixWorld(true);
  const head = vrm.humanoid.getRawBoneNode('head')!.getWorldPosition(new THREE.Vector3());
  const box = new THREE.Box3().setFromObject(vrm.scene);
  const top = box.max.y;
  const k = (top - box.min.y) / 1.6;
  const eyeY = head.y + (top - head.y) * 0.38;
  let halfWidth = 0.07 * k;
  let front = head.z + 0.06 * k;
  let back = head.z - 0.08 * k;
  const v = new THREE.Vector3();
  vrm.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    const pos = mesh.isMesh ? (mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined) : undefined;
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      if (Math.abs(v.y - eyeY) > 0.03 * k || Math.abs(v.x - head.x) > 0.16 * k) continue;
      halfWidth = Math.max(halfWidth, Math.abs(v.x - head.x));
      front = Math.max(front, v.z);
      back = Math.min(back, v.z);
    }
  });
  return { center: new THREE.Vector3(head.x, eyeY, (front + back) / 2), eyeY, halfWidth, front, back, k };
}

function buildHeadband(h: HeadShape): THREE.Group {
  const g = new THREE.Group();
  const red = new THREE.MeshBasicMaterial({ color: '#d7263d' });
  const redDark = new THREE.MeshBasicMaterial({ color: '#9e1428' });
  const rx = h.halfWidth * 1.04;
  const rz = (h.front - h.back) / 2 + 0.008 * h.k;
  // Unit ring scaled to the head on every axis (the tube must not grow with it).
  const band = new THREE.Mesh(new THREE.TorusGeometry(1, 0.13, 8, 48), red);
  band.rotation.x = Math.PI / 2;
  band.scale.set(rx, rz, rx * 1.6);
  g.add(band);
  // Knot and two tails at the back.
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.018 * h.k, 12, 8), redDark);
  knot.position.set(0, 0, -rz);
  g.add(knot);
  for (const sx of [-1, 1]) {
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.022 * h.k, 0.09 * h.k, 0.004 * h.k), red);
    tail.position.set(sx * 0.018 * h.k, -0.04 * h.k, -rz - 0.01 * h.k);
    tail.rotation.set(0.3, 0, sx * 0.35);
    g.add(tail);
  }
  return g;
}

/**
 * Focus gear worn while the assistant works: a red headband.
 * Built to the model's head size and moved with the head each frame (relative to
 * the head bone's rest pose, so it works for any rig and both VRM versions).
 */
export class FocusGear {
  readonly group = new THREE.Group();
  private head: THREE.Object3D;
  private restQuatInv: THREE.Quaternion;
  private offset: THREE.Vector3;
  private shape: HeadShape;
  private kind: GearKind = 'none';
  private accent = '';
  private weight = 0;

  constructor(vrm: VRM, parent: THREE.Object3D) {
    this.shape = measureHead(vrm);
    this.head = vrm.humanoid.getRawBoneNode('head')!;
    const restPos = this.head.getWorldPosition(new THREE.Vector3());
    this.restQuatInv = this.head.getWorldQuaternion(new THREE.Quaternion()).invert();
    this.offset = this.shape.center.clone().sub(restPos);
    parent.add(this.group);
    this.group.visible = false;
  }

  setKind(kind: GearKind, accent: string) {
    if (kind === this.kind && accent === this.accent) return;
    this.kind = kind;
    this.accent = accent;
    this.group.clear();
    if (kind === 'headband') {
      const band = buildHeadband(this.shape);
      band.position.y = 0.034 * this.shape.k; // forehead, just above the eyebrows
      this.group.add(band);
    }
  }

  dispose() {
    this.group.removeFromParent();
  }

  update(dt: number, on: boolean) {
    this.weight += ((on && this.kind !== 'none' ? 1 : 0) - this.weight) * (1 - Math.exp(-dt * 8));
    this.group.visible = this.weight > 0.02;
    if (!this.group.visible) return;
    // Follow the head: its rotation since rest, applied to the rest offset.
    const q = this.head.getWorldQuaternion(new THREE.Quaternion()).multiply(this.restQuatInv);
    const p = this.head.getWorldPosition(new THREE.Vector3()).add(this.offset.clone().applyQuaternion(q));
    const parent = this.group.parent!;
    parent.updateMatrixWorld();
    this.group.position.copy(parent.worldToLocal(p));
    const parentQ = parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    this.group.quaternion.copy(parentQ.multiply(q));
    const pop = this.weight < 1 ? 0.6 + 0.4 * this.weight : 1;
    this.group.scale.setScalar(pop);
  }
}
