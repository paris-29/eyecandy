import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm';

type Rot = [number, number, number];

/**
 * One frame of procedural animation. Idle, look-at, reactions and grab each add
 * Euler offsets (radians, normalized-bone space) and a root lift; `apply` writes
 * the sum to the bones. Bones nobody touched this frame return to rest.
 */
export class Pose {
  private rots = new Map<VRMHumanBoneName, Rot>();
  private touched = new Set<VRMHumanBoneName>();
  /** Root offsets in metres: rootY for hops and squats, rootX for weight shifts. */
  rootY = 0;
  rootX = 0;

  add(bone: VRMHumanBoneName, x = 0, y = 0, z = 0): void {
    const r = this.rots.get(bone);
    if (r) {
      r[0] += x;
      r[1] += y;
      r[2] += z;
    } else {
      this.rots.set(bone, [x, y, z]);
    }
  }

  apply(vrm: VRM): void {
    const h = vrm.humanoid;
    // Offsets are authored for VRM 1.0, where the model faces +Z. A VRM 0.x model
    // faces -Z in its own space (three-vrm only turns the whole scene round), so
    // mirror the rotation like three-vrm's own animation loader: negate X and Z.
    const f = vrm.meta.metaVersion === '0' ? -1 : 1;
    for (const bone of this.touched) {
      if (!this.rots.has(bone)) h.getNormalizedBoneNode(bone)?.rotation.set(0, 0, 0);
    }
    this.touched.clear();
    for (const [bone, [x, y, z]] of this.rots) {
      h.getNormalizedBoneNode(bone)?.rotation.set(x * f, y, z * f);
      this.touched.add(bone);
    }
    this.rots.clear();
  }

  /** Clears per-frame values that are not bone rotations. */
  reset(): void {
    this.rootY = 0;
    this.rootX = 0;
  }
}

/** 0→1→0 envelope over progress p ∈ [0,1], smoothed, with given in/out fractions. */
export function envelope(p: number, fadeIn = 0.15, fadeOut = 0.3): number {
  const a = Math.min(1, p / fadeIn);
  const b = Math.min(1, (1 - p) / fadeOut);
  const v = Math.max(0, Math.min(a, b));
  return v * v * (3 - 2 * v);
}
