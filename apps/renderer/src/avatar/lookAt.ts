import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { CursorPos } from '../bridge';
import type { Pose } from './pose';

const MAX_YAW = 0.7;
const MAX_PITCH = 0.4;
const clamp = (v: number, a: number) => Math.max(-a, Math.min(a, v));

export interface LookOptions {
  eyes: boolean;
  head: boolean;
  /** 0..1 multiplier on head turning (lowered while she is held). */
  headWeight: number;
  /** An emotion's gaze (down / up / away) blended over the cursor. */
  gaze?: { dir: 'down' | 'up' | 'away'; side: number; weight: number } | null;
  /**
   * Replaces the cursor entirely (coding mode): look at the user (camera), the
   * holo display at her right (screen left), the keys in her lap, or up while thinking.
   */
  focus?: 'user' | 'panel' | 'keys' | 'up' | null;
}

/**
 * Eyes and head follow the global cursor. The cursor (window CSS px, possibly
 * outside the window) is projected onto a plane just in front of the face.
 */
export function createLookAt(vrm: VRM, camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement) {
  const target = new THREE.Object3D();
  vrm.scene.add(target);
  if (vrm.lookAt) vrm.lookAt.target = target;

  const headPos = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const hit = new THREE.Vector3();

  let cursor: CursorPos | null = null;
  let yaw = 0;
  let pitch = 0;
  // Saccades: tiny eye darts so the gaze never looks frozen.
  const dart = new THREE.Vector3();
  let nextDart = 0;
  let time = 0;
  const gazeAt = new THREE.Vector3();

  return {
    setCursor(pos: CursorPos) {
      cursor = pos;
    },
    update(dt: number, pose: Pose, opts: LookOptions) {
      const rawHead = vrm.humanoid.getRawBoneNode('head');
      if (!rawHead) return;
      rawHead.getWorldPosition(headPos);

      let wantYaw = 0;
      let wantPitch = 0;
      let aimed = false;
      if (cursor && !opts.focus) {
        ndc.set((cursor.x / canvas.clientWidth) * 2 - 1, -(cursor.y / canvas.clientHeight) * 2 + 1);
        ray.setFromCamera(ndc, camera);
        plane.constant = -(headPos.z + 0.8);
        aimed = !!ray.ray.intersectPlane(plane, hit);
      }
      time += dt;
      if (time >= nextDart) {
        dart.set((Math.random() - 0.5) * 0.05, (Math.random() - 0.5) * 0.03, 0);
        nextDart = time + 0.6 + Math.random() * 1.8;
      }
      let eyeTarget = aimed && opts.eyes ? hit.clone() : headPos.clone().add(new THREE.Vector3(0, 0, 1));
      if (opts.focus) {
        const f = opts.focus;
        eyeTarget =
          f === 'user'
            ? camera.position.clone()
            : headPos.clone().add(
                f === 'panel' ? new THREE.Vector3(-0.75, -0.12, 0.55) : f === 'keys' ? new THREE.Vector3(0, -0.6, 0.45) : new THREE.Vector3(0.15, 0.45, 0.8),
              );
        hit.copy(eyeTarget);
        aimed = true;
      }
      eyeTarget.add(dart);
      const g = opts.gaze;
      if (g && g.weight > 0) {
        // Emotion gaze, relative to the face: down at the floor, up at the sky, away to a side.
        const off = g.dir === 'down' ? [0.05 * g.side, -0.55, 0.8] : g.dir === 'up' ? [0.2 * g.side, 0.45, 0.8] : [0.7 * g.side, -0.08, 0.7];
        gazeAt.copy(headPos).add(new THREE.Vector3(off[0], off[1], off[2]));
        eyeTarget.lerp(gazeAt, g.weight);
      }
      vrm.scene.worldToLocal(target.position.copy(eyeTarget));
      if (aimed && opts.head) {
        const dx = hit.x - headPos.x;
        const dy = hit.y - headPos.y;
        const dz = hit.z - headPos.z;
        wantYaw = clamp(Math.atan2(dx, dz), MAX_YAW) * opts.headWeight;
        wantPitch = clamp(-Math.atan2(dy, Math.hypot(dx, dz)), MAX_PITCH) * opts.headWeight;
      }
      if (g && g.weight > 0) {
        // The head follows an emotion's gaze less than the eyes do.
        wantYaw *= 1 - g.weight;
        wantPitch *= 1 - g.weight;
      }
      const k = 1 - Math.exp(-dt * 6);
      yaw += (wantYaw - yaw) * k;
      pitch += (wantPitch - pitch) * k;
      pose.add('neck', pitch * 0.4, yaw * 0.4, 0);
      pose.add('head', pitch * 0.6, yaw * 0.6, 0);
    },
  };
}
