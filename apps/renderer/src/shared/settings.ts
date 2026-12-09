// Settings shared by every window. The Rust shell owns the file; in a plain
// browser (`pnpm dev:web`) an in-memory copy stands in.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { inTauri } from '../bridge';

export type Gpu = 'integrated' | 'nvidia';
export type Provider = 'claude' | 'anthropic' | 'custom';
export type Policy = 'ask' | 'allow' | 'never';

/** A connector (MCP server); secret env/headers live in the shell (`mcp:<id>`). */
export interface McpServer {
  id: string;
  name: string;
  enabled: boolean;
  kind: 'stdio' | 'http' | 'sse';
  command: string;
  args: string[];
  url: string;
  policy: Policy;
}
export interface Tools {
  desktop: boolean;
  planner: boolean;
  avatar: boolean;
  memory: boolean;
  web: boolean;
}
export interface Access {
  commands: Policy;
  edits: Policy;
  web: Policy;
  screen: Policy;
  desktop: Policy;
}

/** A saved setup (mirrors `Profile` in settings.rs). API keys live in the shell only. */
export interface Profile {
  id: string;
  name: string;
  character: string;
  provider: Provider;
  baseUrl: string;
  model: string;
  systemPrompt: string;
}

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
  voiceEnabled: boolean;
  wakeWord: boolean;
  voiceConversation: boolean;
  speakReplies: boolean;
  /** Mic switch off: closed except for an explicit Talk (one request). */
  micMuted: boolean;
  /** She strikes poses that fit her mood (peace sign, arms crossed...). */
  moodPoses: boolean;
  /** Look of the panel, chat window, Settings and Planner (shared/theme.ts). */
  theme: string;
  /** Chat mode opens the chat in its own window, and she sits on top of it. */
  chatWindow: boolean;
  chatCollapsed: boolean;
  music: boolean;
  care: boolean;
  talksFirst: boolean;
  wanders: boolean;
  hops: boolean;
  stroll: boolean;
  agentCwd: string;
  agentModel: string;
  /** The live brain, copied from the active profile. */
  provider: Provider;
  providerUrl: string;
  systemPrompt: string;
  profiles: Profile[];
  activeProfile: string;
  autostart: boolean;
  setupDone: boolean;
  mcpServers: McpServer[];
  tools: Tools;
  access: Access;
  /** Extra names that wake her, besides her own. */
  wakeNames: string[];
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
  voiceEnabled: false,
  wakeWord: false,
  voiceConversation: true,
  speakReplies: false,
  micMuted: false,
  moodPoses: true,
  theme: 'holo',
  chatWindow: true,
  chatCollapsed: false,
  music: true,
  care: true,
  talksFirst: true,
  wanders: true,
  hops: true,
  stroll: true,
  agentCwd: '',
  agentModel: '',
  provider: 'claude',
  providerUrl: '',
  systemPrompt: '',
  profiles: [],
  activeProfile: 'default',
  autostart: false,
  setupDone: false,
  mcpServers: [],
  tools: { desktop: true, planner: true, avatar: true, memory: true, web: true },
  access: { commands: 'ask', edits: 'ask', web: 'allow', screen: 'ask', desktop: 'ask' },
  wakeNames: [],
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

// ---- profiles ------------------------------------------------------------------------------

/** The live settings that a profile sets. */
export function profilePatch(p: Profile): Partial<Settings> {
  return { activeProfile: p.id, character: p.character, provider: p.provider, providerUrl: p.baseUrl, agentModel: p.model, systemPrompt: p.systemPrompt };
}

/** Switches to a profile: her character, brain and instructions change together. */
export async function switchProfile(s: Settings, id: string): Promise<Settings> {
  const p = s.profiles.find((x) => x.id === id);
  // A different profile starts a fresh conversation.
  return p ? updateSettings({ ...profilePatch(p), agentSession: s.activeProfile === id ? s.agentSession : null }) : s;
}

/** Saves a profile (new or changed); when it is the active one, the live settings follow. */
export async function saveProfile(s: Settings, p: Profile, activate = false): Promise<Settings> {
  const profiles = s.profiles.some((x) => x.id === p.id) ? s.profiles.map((x) => (x.id === p.id ? p : x)) : [...s.profiles, p];
  const live = activate || s.activeProfile === p.id;
  return updateSettings({ profiles, ...(live ? profilePatch(p) : {}) });
}

export async function deleteProfile(s: Settings, id: string): Promise<Settings> {
  const profiles = s.profiles.filter((x) => x.id !== id);
  if (!profiles.length) return s;
  const next = await updateSettings({ profiles });
  void setApiKey(id, null);
  return s.activeProfile === id ? switchProfile(next, profiles[0].id) : next;
}

/** A new profile id from its name ("Work Mode" -> "work-mode", made unique). */
export function profileId(name: string, taken: string[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'profile';
  let id = base;
  for (let i = 2; taken.includes(id); i++) id = `${base}-${i}`;
  return id;
}

export async function setApiKey(profile: string, key: string | null): Promise<void> {
  if (inTauri) await invoke('set_api_key', { profile, key });
}
export async function hasApiKey(profile: string): Promise<boolean> {
  return inTauri ? invoke<boolean>('has_api_key', { profile }) : false;
}
export async function openSetup(mode: 'first' | 'new' | 'character' = 'new'): Promise<void> {
  if (inTauri) await invoke('open_setup', { mode });
}

export async function setSecret(key: string, value: string | null): Promise<void> {
  if (inTauri) await invoke('set_secret', { key, value });
}
export async function secretNames(key: string): Promise<string[]> {
  return inTauri ? invoke<string[]>('secret_names', { key }) : [];
}
