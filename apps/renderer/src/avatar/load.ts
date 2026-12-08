import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm';
import { invoke } from '@tauri-apps/api/core';
import { inTauri, shell } from '../bridge';
import type { ModelRef } from '../shared/characters';

/** Bundled candidates, relative to assets/. First one that loads wins. */
function bundledCandidates(preferred?: string, placeholder?: string | null): string[] {
  const fromEnv = import.meta.env.VITE_EYECANDY_MODEL;
  const list = [fromEnv, preferred, placeholder, 'models/Nyx.vrm', 'models/AvatarSample_D.vrm', 'models/dev-sample.vrm'];
  return [...new Set(list.filter((p): p is string => typeof p === 'string' && p.length > 0))];
}

function loader(): GLTFLoader {
  const l = new GLTFLoader();
  l.register((parser) => new VRMLoaderPlugin(parser));
  return l;
}

function prepare(gltf: GLTF, label: string): VRM {
  const vrm = gltf.userData.vrm as VRM | undefined;
  if (!vrm) throw new Error(`${label} is not a VRM file`);
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  // VRM 0.x models face -Z; turn them to face +Z like VRM 1.0.
  if (vrm.meta.metaVersion === '0') VRMUtils.rotateVRM0(vrm);
  vrm.scene.traverse((o) => {
    o.frustumCulled = false;
  });
  return vrm;
}

export interface Loaded {
  vrm: VRM;
  /** Human-readable origin, e.g. "bundled: models/Nyx.vrm". */
  source: string;
  /** False when a fallback was loaded instead of the requested model. */
  exact: boolean;
}

/** The character's model; falls back through the bundled defaults if it is missing. */
export async function loadAvatar(model: ModelRef, placeholder: string | null = null): Promise<Loaded> {
  const errors: string[] = [];
  const userModel = model.kind === 'user' ? model.file : null;
  if (userModel) {
    try {
      const bytes = await shell.readModel(userModel);
      return { vrm: prepare(await loader().parseAsync(bytes, ''), userModel), source: userModel, exact: true };
    } catch (err) {
      errors.push(`${userModel}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  for (const path of bundledCandidates(model.kind === 'bundled' ? model.path : undefined, placeholder)) {
    try {
      const exact = model.kind === 'bundled' && path === model.path;
      return { vrm: prepare(await loader().loadAsync(path), path), source: `bundled: ${path}`, exact };
    } catch (err) {
      errors.push(`${path}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // Installed (release) builds ship no sample models: borrow one of the user's own as a stand-in.
  if (inTauri) {
    const own = await invoke<{ file: string }[]>('list_models').catch(() => []);
    for (const { file } of own) {
      if (file === userModel) continue;
      try {
        const bytes = await shell.readModel(file);
        return { vrm: prepare(await loader().parseAsync(bytes, ''), file), source: file, exact: false };
      } catch (err) {
        errors.push(`${file}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  throw new Error(`No VRM model could be loaded.\n${errors.join('\n')}`);
}

export function disposeAvatar(vrm: VRM): void {
  vrm.scene.removeFromParent();
  VRMUtils.deepDispose(vrm.scene);
}
