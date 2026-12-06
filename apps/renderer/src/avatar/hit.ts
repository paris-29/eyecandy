import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';

export type Region = 'head' | 'body' | 'legs';
export interface Hit {
  region: Region;
  /** World-space point on the model. */
  point: THREE.Vector3;
}

/**
 * Exact hit test (raycast against the skinned meshes), used on clicks, plus a
 * cheap screen-space head circle used for hover petting every pointer move.
 */
export function createHitTester(vrm: VRM, camera: THREE.Camera, canvas: HTMLCanvasElement) {
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const meshes: THREE.Object3D[] = [];
  vrm.scene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o);
  });
  const v = new THREE.Vector3();
  const boneY = (name: 'neck' | 'hips') =>
    vrm.humanoid.getRawBoneNode(name)?.getWorldPosition(v).y ?? (name === 'neck' ? 1.35 : 0.85);

  const toNdc = (clientX: number, clientY: number) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  };

  const toScreen = (p: THREE.Vector3) => {
    const s = p.clone().project(camera);
    return { x: ((s.x + 1) / 2) * canvas.clientWidth, y: ((1 - s.y) / 2) * canvas.clientHeight };
  };

  return {
    hitTest(clientX: number, clientY: number): Hit | null {
      toNdc(clientX, clientY);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObjects(meshes, false)[0];
      if (!hit) return null;
      const y = hit.point.y;
      const region: Region = y >= boneY('neck') - 0.02 ? 'head' : y >= boneY('hips') - 0.05 ? 'body' : 'legs';
      return { region, point: hit.point.clone() };
    },
    /** The head as a circle in CSS px: centre a little above the head bone. */
    headCircle(): { x: number; y: number; r: number } | null {
      const head = vrm.humanoid.getRawBoneNode('head');
      if (!head) return null;
      const c = head.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.09, 0));
      const centre = toScreen(c);
      const edge = toScreen(c.clone().add(new THREE.Vector3(0.12, 0, 0)));
      return { ...centre, r: Math.abs(edge.x - centre.x) };
    },
  };
}
