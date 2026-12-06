// Settings shared by every window. The Rust shell owns the file; in a plain
// browser (`pnpm dev:web`) an in-memory copy stands in.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { inTauri } from '../bridge';

export type Gpu = 'integrated' | 'nvidia';

/** Mirrors `Settings` in apps/shell/src/settings.rs (camelCase). */
export interface Settings {
  /** Active character id (see shared/characters.ts). Default: nyx. */
  character: string;
  scale: number;
  reactions: boolean;
  eyeTracking: boolean;
  headFollow: boolean;
  swing: number;
  lockPosition: boolean;
  perchOnWindows: boolean;
  couch: boolean;
  reachCursor: boolean;
  codingMode: boolean;
  chatMode: boolean;
  stroll: boolean;
  focusGear: 'headband' | 'none';
  agentCwd: string;
  agentModel: string;
  desktopControl: boolean;
  agentSession: string | null;
  sideTable: boolean;
  alwaysOnTop: boolean;
  allWorkspaces: boolean;
  fps: 30 | 60;
  gpu: Gpu;
  showFps: boolean;
}

export const DEFAULTS: Settings = {
  character: 'nyx',
  scale: 1,
  reactions: true,
  eyeTracking: true,
  headFollow: true,
  swing: 1,
  lockPosition: false,
  perchOnWindows: true,
  couch: true,
  reachCursor: true,
  codingMode: false,
  chatMode: false,
  stroll: true,
  focusGear: 'headband',
  agentCwd: '',
  agentModel: '',
  desktopControl: false,
  agentSession: null,
  sideTable: false,
  alwaysOnTop: true,
  allWorkspaces: true,
  fps: 30,
  gpu: 'integrated',
  showFps: false,
};

let local: Settings = { ...DEFAULTS };
const localSubs = new Set<(s: Settings) => void>();

export async function getSettings(): Promise<Settings> {
  return inTauri ? invoke<Settings>('get_settings') : { ...local };
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  if (inTauri) return invoke<Settings>('update_settings', { patch });
  local = { ...local, ...patch };
  localSubs.forEach((cb) => cb(local));
  return local;
}

export function onSettingsChanged(cb: (s: Settings) => void): void {
  if (inTauri) void listen<Settings>('settings-changed', (e) => cb(e.payload));
  else localSubs.add(cb);
}
