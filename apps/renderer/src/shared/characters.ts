// Character profiles: model + persona + behaviour. Built-ins come from the repo's
// characters/<id>/ folders (bundled at build time); user profiles are stored by the
// shell and override a built-in with the same id.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { inTauri } from '../bridge';

export type Fidget = 'lookAround' | 'tilt' | 'stretch' | 'bounce' | 'yawn' | 'hairTouch';
export const FIDGETS: readonly Fidget[] = ['lookAround', 'tilt', 'stretch', 'bounce', 'yawn', 'hairTouch'];
export type Stance = 'relaxed' | 'folded' | 'behind' | 'hip' | 'crossed';
export const STANCES: readonly Stance[] = ['relaxed', 'folded', 'behind', 'hip', 'crossed'];
export type ModelRef = { kind: 'bundled'; path: string } | { kind: 'user'; file: string };

export interface Behaviour {
  /** 0 = very still, 1 = restless: idle motion size and speed, weight shifts, fidget rate. */
  energy: number;
  /** Multiplier on every facial expression, 0.3..1. */
  expressiveness: number;
  /** How much the head turns toward the cursor, 0..1. */
  headFollow: number;
  /** Average seconds between fidgets. */
  fidgetEvery: number;
  fidgets: Record<Fidget, boolean>;
  /** How much they like each standing pose (0 = never). They drift between them. */
  stances: Record<Stance, number>;
  /** Face shown when patted. */
  patMood: 'happy' | 'relaxed';
  /** Pokes within 4 s before she gets annoyed. */
  pokeTolerance: number;
  /** 0 = small wave close to the body, 1 = big arm-up wave. */
  waveSize: number;
  greeting: 'wave' | 'nod' | 'none';
  /** Seconds without interaction before they sit on their couch by themselves (0 = never). */
  sitsAfter: number;
  /** Seconds on the couch before they get up by themselves (0 = they stay). */
  standsAfter: number;
}

export interface Character {
  id: string;
  name: string;
  tagline: string;
  model: ModelRef;
  /** Bundled stand-in (assets/models/...) shown until the character's own model exists. */
  placeholder: string | null;
  persona: string;
  /** Upholstery colour of their couch. */
  couchColor: string;
  /** Speaking voice: a Kokoro speaker (see shared/voices.ts) and speed. */
  voice: { id: number; speed: number };
  behaviour: Behaviour;
  /** Ships with Eyecandy (from characters/). */
  builtin: boolean;
  /** A built-in the user has edited (their copy wins; "Reset" deletes it). */
  overridden: boolean;
}

export const DEFAULT_BEHAVIOUR: Behaviour = {
  energy: 0.5,
  expressiveness: 0.85,
  headFollow: 1,
  fidgetEvery: 14,
  fidgets: { lookAround: true, tilt: true, stretch: true, bounce: true, yawn: true, hairTouch: true },
  stances: { relaxed: 3, folded: 2, behind: 2, hip: 1, crossed: 1 },
  patMood: 'happy',
  pokeTolerance: 3,
  waveSize: 0.75,
  greeting: 'wave',
  sitsAfter: 150,
  standsAfter: 0,
};

const clamp = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
const oneOf = <T extends string>(v: unknown, options: readonly T[], d: T): T =>
  options.includes(v as T) ? (v as T) : d;

/** Fills defaults and clamps ranges, so old or hand-edited files still load. */
export function normalize(raw: Record<string, unknown>, extra: Partial<Character> = {}): Character {
  const b = (raw.behaviour ?? {}) as Record<string, unknown>;
  const f = (b.fidgets ?? {}) as Record<string, unknown>;
  const d = DEFAULT_BEHAVIOUR;
  const m = raw.model as Record<string, unknown> | undefined;
  const model: ModelRef =
    m?.kind === 'user' && typeof m.file === 'string'
      ? { kind: 'user', file: m.file }
      : { kind: 'bundled', path: typeof m?.path === 'string' ? m.path : 'models/Nyx.vrm' };
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? 'Unnamed').slice(0, 32),
    tagline: String(raw.tagline ?? ''),
    model,
    placeholder: typeof raw.placeholder === 'string' ? raw.placeholder : null,
    persona: typeof raw.persona === 'string' ? raw.persona : '',
    voice: (() => {
      const v = (raw.voice ?? {}) as Record<string, unknown>;
      return { id: Math.round(clamp(v.id, 0, 27, 3)), speed: clamp(v.speed, 0.7, 1.4, 1) };
    })(),
    couchColor:
      typeof raw.couchColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.couchColor) ? raw.couchColor : '#8a6f9e',
    behaviour: {
      energy: clamp(b.energy, 0, 1, d.energy),
      expressiveness: clamp(b.expressiveness, 0.3, 1, d.expressiveness),
      headFollow: clamp(b.headFollow, 0, 1, d.headFollow),
      fidgetEvery: clamp(b.fidgetEvery, 5, 60, d.fidgetEvery),
      fidgets: Object.fromEntries(
        FIDGETS.map((k) => [k, f[k] === undefined ? d.fidgets[k] : Boolean(f[k])]),
      ) as Record<Fidget, boolean>,
      stances: Object.fromEntries(
        STANCES.map((k) => [k, clamp((b.stances as Record<string, unknown> | undefined)?.[k], 0, 5, d.stances[k])]),
      ) as Record<Stance, number>,
      patMood: oneOf(b.patMood, ['happy', 'relaxed'] as const, d.patMood),
      pokeTolerance: Math.round(clamp(b.pokeTolerance, 2, 8, d.pokeTolerance)),
      waveSize: clamp(b.waveSize, 0, 1, d.waveSize),
      greeting: oneOf(b.greeting, ['wave', 'nod', 'none'] as const, d.greeting),
      sitsAfter: Math.round(clamp(b.sitsAfter, 0, 1800, d.sitsAfter)),
      standsAfter: Math.round(clamp(b.standsAfter, 0, 1800, d.standsAfter)),
    },
    builtin: false,
    overridden: false,
    ...extra,
  };
}

// Built-ins: characters/<id>/character.json + persona.md, bundled by Vite.
const jsonFiles = import.meta.glob<Record<string, unknown>>('../../../../characters/*/character.json', {
  eager: true,
  import: 'default',
});
const personaFiles = import.meta.glob<string>('../../../../characters/*/persona.md', {
  eager: true,
  query: '?raw',
  import: 'default',
});

export const BUILTINS: Character[] = Object.entries(jsonFiles)
  .map(([path, raw]) => {
    const persona = personaFiles[path.replace('character.json', 'persona.md')] ?? '';
    return normalize({ ...raw, persona }, { builtin: true });
  })
  .sort((a, b) => (a.id === 'nyx' ? -1 : b.id === 'nyx' ? 1 : a.name.localeCompare(b.name)));

/** Stand-in for the shell's character folder when running in a plain browser. */
let localUser: Record<string, unknown>[] = [];
const localSubs = new Set<() => void>();

/** Built-ins (with user overrides applied) first, then the user's own characters. */
export async function listCharacters(): Promise<Character[]> {
  const raw = inTauri ? await invoke<Record<string, unknown>[]>('list_user_characters') : localUser;
  const user = new Map(raw.map((r) => [String(r.id), r]));
  const out: Character[] = BUILTINS.map((b) => {
    const o = user.get(b.id);
    user.delete(b.id);
    return o ? normalize(o, { builtin: true, overridden: true }) : b;
  });
  for (const r of user.values()) out.push(normalize(r));
  return out;
}

export function findCharacter(list: Character[], id: string): Character {
  return list.find((c) => c.id === id) ?? list[0] ?? BUILTINS[0];
}

/** Saves a profile; editing a built-in saves the user's own copy of it. */
export async function saveCharacter(c: Character): Promise<void> {
  const { builtin: _b, overridden: _o, ...data } = c;
  if (inTauri) {
    await invoke('save_character', { character: data });
  } else {
    localUser = [...localUser.filter((x) => x.id !== c.id), data];
    localSubs.forEach((cb) => cb());
  }
}

/** Deletes a user character, or resets an edited built-in to its shipped version. */
export async function deleteCharacter(id: string): Promise<void> {
  if (inTauri) {
    await invoke('delete_character', { id });
  } else {
    localUser = localUser.filter((x) => x.id !== id);
    localSubs.forEach((cb) => cb());
  }
}

export function onCharactersChanged(cb: () => void): void {
  if (inTauri) void listen('characters-changed', () => cb());
  else localSubs.add(cb);
}

/** A url-safe id from a name, made unique against existing ids. */
export function newId(name: string, taken: string[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30) || 'character';
  let id = base;
  for (let i = 2; taken.includes(id); i++) id = `${base}-${i}`;
  return id;
}
