import './settings.css';
import { invoke } from '@tauri-apps/api/core';
import { inTauri, shell, suppressNativeContextMenu } from '../bridge';
import {
  deleteProfile,
  getSettings,
  hasApiKey,
  onSettingsChanged,
  openSetup,
  saveProfile,
  secretNames,
  setSecret,
  setApiKey,
  switchProfile,
  updateSettings,
  type Profile,
  type Settings,
} from '../shared/settings';
import {
  BUILTINS,
  deleteCharacter,
  findCharacter,
  listCharacters,
  onCharactersChanged,
  saveCharacter,
  type Behaviour,
  type Character,
  type Fidget,
  type ModelRef,
} from '../shared/characters';
import type { ModelInfo } from '../shared/modelInfo';
import { onAgent, sendToAgent } from '../agent/client';
import { VOICES, voiceLabel } from '../shared/voices';
import { aboutPage, accessPage, connectorsPage, homePage, memoryPage, type Ctx } from './pages';
import { gallerySections } from './gallery';
import { applyTheme, THEMES } from '../shared/theme';

suppressNativeContextMenu();

const app = document.querySelector<HTMLElement>('#app')!;
let settings: Settings;
let characters: Character[] = [];
let current: Character;
/** Controls re-read state when it changes (here, in the avatar menu, or elsewhere). */
const refreshers: Array<() => void> = [];
const refresh = () => refreshers.forEach((f) => f());

/** Tiny element builder: properties are assigned as-is (className, textContent, type...). */
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...kids: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  Object.assign(el, props);
  el.append(...kids);
  return el;
}

// ---- status line ---------------------------------------------------------------
const status = h('div', { className: 'status', role: 'status' });
function setStatus(text: string, error = false) {
  status.textContent = text;
  status.classList.toggle('error', error);
}
const fail = (what: string) => (e: unknown) => setStatus(`${what}: ${e}`, true);

const save = (patch: Partial<Settings>) => updateSettings(patch).catch(fail('Could not save'));

/** Saves a change to the current character (a built-in becomes the user's own copy). */
function editCharacter(change: (c: Character) => void) {
  const next: Character = structuredClone(current);
  change(next);
  current = next;
  refresh();
  void saveCharacter(next).catch(fail('Could not save character'));
}
const editBehaviour = <K extends keyof Behaviour>(key: K, value: Behaviour[K]) =>
  editCharacter((c) => {
    c.behaviour[key] = value;
  });

// ---- generic controls -----------------------------------------------------------
function row(label: string, hint: string | null, control: Node): HTMLElement {
  const text = h('div', { className: 'row-text' }, h('div', { className: 'row-label', textContent: label }));
  if (hint) text.append(h('div', { className: 'row-hint', textContent: hint }));
  return h('div', { className: 'row' }, text, h('div', { className: 'row-control' }, control));
}

function toggle(label: string, hint: string | null, get: () => boolean, set: (v: boolean) => void): HTMLElement {
  const input = h('input', { type: 'checkbox' });
  input.setAttribute('aria-label', label);
  input.addEventListener('change', () => set(input.checked));
  refreshers.push(() => (input.checked = get()));
  return row(label, hint, h('label', { className: 'switch' }, input, h('span')));
}

function slider(
  label: string,
  hint: string,
  [min, max, step]: [number, number, number],
  fmt: (v: number) => string,
  get: () => number,
  set: (v: number) => void,
): HTMLElement {
  const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step) });
  input.setAttribute('aria-label', label);
  const out = h('span', { className: 'value' });
  input.addEventListener('input', () => (out.textContent = fmt(Number(input.value))));
  input.addEventListener('change', () => set(Number(input.value)));
  refreshers.push(() => {
    input.value = String(get());
    out.textContent = fmt(get());
  });
  return row(label, hint, h('div', { className: 'row-control' }, input, out));
}

function segmented<V extends string | number>(
  label: string,
  hint: string | null,
  options: Array<[V, string]>,
  get: () => V,
  set: (v: V) => void,
): HTMLElement {
  const group = h('div', { className: 'segmented' });
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  const buttons = options.map(([value, text]) => {
    const b = h('button', { type: 'button', textContent: text });
    b.addEventListener('click', () => set(value));
    group.append(b);
    return [value, b] as const;
  });
  refreshers.push(() => buttons.forEach(([v, b]) => b.setAttribute('aria-pressed', String(v === get()))));
  return row(label, hint, group);
}

function textField(
  label: string,
  hint: string,
  maxLength: number,
  get: () => string,
  set: (v: string) => void,
  allowEmpty = false,
) {
  const input = h('input', { type: 'text', maxLength, spellcheck: false });
  input.setAttribute('aria-label', label);
  input.addEventListener('change', () => {
    const v = input.value.trim();
    if ((v || allowEmpty) && v !== get()) set(v);
    else input.value = get();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
  });
  refreshers.push(() => {
    if (document.activeElement !== input) input.value = get();
  });
  return row(label, hint, input);
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

// ---- character picker ---------------------------------------------------------------
const charSelect = h('select');
charSelect.setAttribute('aria-label', 'Character');
const newBtn = h('button', { type: 'button', textContent: 'New…' });
const resetBtn = h('button', { type: 'button', className: 'danger' });
const title = h('h1');
const tagline = h('p');

refreshers.push(() => {
  charSelect.replaceChildren(
    ...characters.map((c) =>
      h('option', { value: c.id, textContent: c.name + (c.builtin ? '' : ' (yours)') + (c.overridden ? ' (edited)' : '') }),
    ),
  );
  charSelect.value = current.id;
  title.textContent = current.name;
  tagline.textContent = current.tagline || 'Eyecandy · your desktop companion';
  if (current.builtin) {
    resetBtn.textContent = 'Reset';
    resetBtn.disabled = !current.overridden;
    resetBtn.title = 'Undo your edits to this built-in character';
  } else {
    resetBtn.textContent = 'Delete';
    resetBtn.disabled = false;
    resetBtn.title = 'Delete this character';
  }
});

charSelect.addEventListener('change', () => void save({ character: charSelect.value }));
// New: the character creator (model, name, personality, voice, colour in one page).
newBtn.addEventListener('click', () => void openSetup('character'));
resetBtn.addEventListener('click', async () => {
  const c = current;
  const question = c.builtin
    ? `Reset ${c.name} to how Eyecandy ships her? Your edits to this character are lost.`
    : `Delete ${c.name}? Imported model files are kept.`;
  if (!confirm(question)) return;
  try {
    await deleteCharacter(c.id);
    if (!c.builtin) await save({ character: BUILTINS[0].id });
    setStatus(c.builtin ? `${c.name} reset.` : `${c.name} deleted.`);
  } catch (e) {
    fail('Could not change character')(e);
  }
});

// ---- model ------------------------------------------------------------------------------
const modelSelect = h('select');
modelSelect.setAttribute('aria-label', 'Model');
const importBtn = h('button', { type: 'button', textContent: 'Import VRM…' });
const removeModelBtn = h('button', { type: 'button', className: 'danger', textContent: 'Remove file' });
const fileInput = h('input', { type: 'file', accept: '.vrm', hidden: true });
const licence = h('dl', { className: 'licence' });
let imported: Array<{ file: string; sizeBytes: number }> = [];

const refKey = (m: ModelRef) => (m.kind === 'user' ? `user:${m.file}` : `bundled:${m.path}`);
const fromKey = (k: string): ModelRef =>
  k.startsWith('user:') ? { kind: 'user', file: k.slice(5) } : { kind: 'bundled', path: k.slice(8) };

async function loadImported() {
  imported = inTauri ? await invoke<typeof imported>('list_models') : [];
}

refreshers.push(() => {
  const bundled = new Map<string, string>();
  const shipped = BUILTINS.find((b) => b.id === current.id);
  if (shipped?.model.kind === 'bundled') bundled.set(shipped.model.path, `${shipped.name}'s model`);
  if (current.model.kind === 'bundled' && !bundled.has(current.model.path)) bundled.set(current.model.path, 'Bundled model');
  if (!bundled.has('models/Nyx.vrm')) bundled.set('models/Nyx.vrm', 'Default avatar');
  modelSelect.replaceChildren(
    ...[...bundled].map(([path, label]) => h('option', { value: `bundled:${path}`, textContent: label })),
    ...imported.map((m) =>
      h('option', {
        value: `user:${m.file}`,
        textContent: `${m.file.replace(/\.vrm$/i, '')} (${(m.sizeBytes / 1048576).toFixed(1)} MB)`,
      }),
    ),
  );
  modelSelect.value = refKey(current.model);
  removeModelBtn.disabled = current.model.kind !== 'user';
});

modelSelect.addEventListener('change', () => {
  setStatus('Loading model…');
  editCharacter((c) => (c.model = fromKey(modelSelect.value)));
});
importBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file) return;
  const name = file.name.replace(/[^\w.\- ]/g, '_');
  setStatus(`Importing ${name}…`);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const saved = await invoke<string>('import_model', bytes, { headers: { 'x-file-name': name } });
    await loadImported();
    editCharacter((c) => (c.model = { kind: 'user', file: saved }));
    setStatus(`Imported ${saved} as ${current.name}'s model.`);
  } catch (e) {
    fail('Import failed')(e);
  }
});
removeModelBtn.addEventListener('click', async () => {
  if (current.model.kind !== 'user') return;
  const file = current.model.file;
  const users = characters.filter((c) => c.model.kind === 'user' && c.model.file === file).map((c) => c.name);
  if (!confirm(`Remove ${file} from Eyecandy? Used by: ${users.join(', ')}. They switch back to a bundled model. The file you imported from is not touched.`)) return;
  try {
    for (const c of characters.filter((x) => x.model.kind === 'user' && x.model.file === file)) {
      const shipped = BUILTINS.find((b) => b.id === c.id);
      await saveCharacter({ ...c, model: shipped?.model ?? { kind: 'bundled', path: 'models/Nyx.vrm' } });
    }
    await invoke('delete_model', { file });
    await loadImported();
    refresh();
    setStatus(`Removed ${file}.`);
  } catch (e) {
    fail('Could not remove')(e);
  }
});

const LABELS: Record<string, string> = {
  personalNonProfit: 'Personal, non-profit only',
  personalProfit: 'Personal, profit allowed',
  corporation: 'Allowed, including companies',
  Allow: 'Allowed',
  Disallow: 'Not allowed',
  onlyAuthor: 'Only the author',
  OnlyAuthor: 'Only the author',
  onlySeparatelyLicensedPerson: 'Only people licensed separately',
  ExplicitlyLicensedPerson: 'Only people licensed separately',
  everyone: 'Everyone',
  Everyone: 'Everyone',
};
const standInNote = h('div', { className: 'note', hidden: true });
function showInfo(info: ModelInfo) {
  standInNote.hidden = !info.standIn;
  standInNote.textContent = info.standIn
    ? `${info.standIn} Build it from docs/characters/${current.id}.md, or import a VRM for this character.`
    : '';
  const entries: Array<[string, string | null]> = [
    ['Model', `${info.name} (VRM ${info.vrmVersion})`],
    ['Author', info.authors],
    ['Licence', info.license],
    ['Commercial use', info.commercialUse && (LABELS[info.commercialUse] ?? info.commercialUse)],
    ['Redistribution', info.redistribution],
    ['Who may use it', info.avatarPermission && (LABELS[info.avatarPermission] ?? info.avatarPermission)],
    ['Other terms', info.otherTerms],
    ['Loaded from', info.source],
  ];
  licence.replaceChildren();
  for (const [k, v] of entries) {
    if (!v) continue;
    const dd = h('dd');
    if (/^https?:\/\//.test(v)) dd.append(h('a', { href: v, textContent: v, target: '_blank', rel: 'noreferrer' }));
    else dd.textContent = v;
    licence.append(h('dt', { textContent: k }), dd);
  }
  if (status.textContent?.startsWith('Loading model')) setStatus('');
}

// ---- personality -----------------------------------------------------------------------
const persona = h('textarea', { rows: 10, spellcheck: true });
persona.setAttribute('aria-label', 'Personality');
persona.addEventListener('change', () => editCharacter((c) => (c.persona = persona.value)));
refreshers.push(() => {
  if (document.activeElement !== persona) persona.value = current.persona;
});

// ---- GPU ----------------------------------------------------------------------------------
const gpuRow = h('div');
const restartNote = h('div', { className: 'note', hidden: true }, h('span', { textContent: 'The GPU change applies after a restart.' }));
const restartBtn = h('button', { type: 'button', className: 'primary', textContent: 'Restart now' });
restartBtn.addEventListener('click', () => void invoke('restart_app'));
restartNote.append(restartBtn);
let startedGpu: Settings['gpu'];

async function setupGpu() {
  if (!inTauri) return;
  const info = await invoke<{ label: string; nvidiaPresent: boolean }>('gpu_info');
  if (!info.nvidiaPresent) return;
  gpuRow.replaceChildren(
    segmented(
      'Graphics card',
      `Now rendering on: ${info.label}. The integrated GPU uses less power; NVIDIA keeps the dedicated card awake.`,
      [
        ['integrated', 'Integrated'],
        ['nvidia', 'NVIDIA'],
      ],
      () => settings.gpu,
      (v) => void save({ gpu: v }),
    ),
    restartNote,
  );
  refreshers.push(() => (restartNote.hidden = settings.gpu === startedGpu));
  refresh();
}

// ---- profiles ---------------------------------------------------------------------------------
/** The profile in use (a default one before any is saved). */
const active = (): Profile =>
  settings.profiles.find((p) => p.id === settings.activeProfile) ??
  settings.profiles[0] ?? {
    id: settings.activeProfile || 'default',
    name: 'Default',
    character: settings.character,
    provider: settings.provider,
    baseUrl: settings.providerUrl,
    model: settings.agentModel,
    systemPrompt: settings.systemPrompt,
  };
async function editProfile(patch: Partial<Profile>) {
  const p = active();
  if (!p) return;
  settings = await saveProfile(settings, { ...p, ...patch });
}
const profileList = h('div', { className: 'profile-list' });
refreshers.push(() => {
  profileList.replaceChildren(
    ...settings.profiles.map((p) => {
      const brain = p.provider === 'claude' ? 'Claude Code' : p.provider === 'anthropic' ? 'API key' : `Local · ${p.model || '?'}`;
      const on = p.id === settings.activeProfile;
      const use = h('button', { type: 'button', textContent: on ? 'In use' : 'Use', disabled: on });
      use.addEventListener('click', () => void switchProfile(settings, p.id).then((s) => (settings = s)));
      const del = h('button', { type: 'button', textContent: 'Delete', disabled: settings.profiles.length < 2 });
      del.addEventListener('click', () => {
        if (del.dataset.armed) void deleteProfile(settings, p.id).then((s) => (settings = s));
        else {
          del.dataset.armed = '1';
          del.textContent = 'Sure?';
        }
      });
      const charName = characters.find((c) => c.id === p.character)?.name ?? p.character;
      const r = row(p.name, `${charName} · ${brain}`, h('span', { className: 'row-control' }, use, del));
      r.classList.toggle('active-profile', on);
      return r;
    }),
  );
});
const providerUrl = h('input', { type: 'text', placeholder: 'http://localhost:11434', spellcheck: false });
providerUrl.addEventListener('change', () => void editProfile({ baseUrl: providerUrl.value.trim() }));
const providerUrlRow = row('Server', 'Where the local or custom model server runs (Ollama: localhost:11434, LM Studio: localhost:1234).', providerUrl);
const keyInput = h('input', { type: 'password', placeholder: 'paste to set or replace', autocomplete: 'off' });
const keyState = h('span', { className: 'row-hint' });
const keySave = h('button', { type: 'button', textContent: 'Save key' });
keySave.addEventListener('click', async () => {
  await setApiKey(active().id, keyInput.value.trim() || null);
  keyInput.value = '';
  await refreshKey();
  setStatus('Key saved; she restarts her session with it.');
  // Same config again: the shell adds the new key, the sidecar restarts the session.
  void updateSettings({ agentSession: null });
});
const apiKeyRow = row('API key', 'Kept only on this computer, outside her settings. Needed for API key; optional for Local.', h('span', { className: 'row-control' }, keyInput, keySave, keyState));
async function refreshKey() {
  const p = active();
  keyState.textContent = p && (await hasApiKey(p.id)) ? '✓ set' : '';
}
const instructions = h('textarea', { rows: 4, placeholder: 'How she should be with you in this profile (optional).' });
instructions.addEventListener('change', () => void editProfile({ systemPrompt: instructions.value.trim() }));
const instructionsRow = h('div', { className: 'row column' }, h('div', { className: 'row-text' }, h('div', { className: 'row-label', textContent: 'Instructions' }), h('div', { className: 'row-hint', textContent: 'Added to her character for this profile.' })), instructions);
refreshers.push(() => {
  const p = active();
  if (!p) return;
  providerUrlRow.hidden = settings.provider !== 'custom';
  apiKeyRow.hidden = settings.provider === 'claude';
  if (document.activeElement !== providerUrl) providerUrl.value = settings.providerUrl;
  if (document.activeElement !== instructions) instructions.value = p.systemPrompt;
  void refreshKey();
});

// ---- voice ----------------------------------------------------------------------------------
const voiceStatus = h('div', { className: 'row-hint voice-status' });
const previewBtn = h('button', { type: 'button', textContent: 'Preview' });
previewBtn.addEventListener('click', () => {
  if (!settings.voiceEnabled) {
    setStatus('Turn Voice on first.');
    return;
  }
  sendToAgent({ type: 'stop-speaking' }).catch(() => {});
  sendToAgent({ type: 'say', text: `Hi, I'm ${current.name}. This is how I sound when we talk. Nice to meet you!`, voice: current.voice.id }).catch(
    fail('Preview failed'),
  );
});
const voiceSelect = h('select', { ariaLabel: 'Voice' });
for (const v of VOICES) voiceSelect.append(h('option', { value: String(v.id), textContent: voiceLabel(v) }));
voiceSelect.addEventListener('change', () => editCharacter((c) => (c.voice.id = Number(voiceSelect.value))));
refreshers.push(() => (voiceSelect.value = String(current.voice.id)));
onAgent((m) => {
  if (m.type !== 'voice-state') return;
  const text: Record<string, string> = {
    off: '',
    downloading: `${m.detail ?? 'Downloading'} ${Math.round((m.progress ?? 0) * 100)}%`,
    loading: 'Loading voice…',
    idle: 'Voice ready.',
    wake: 'Voice ready, listening for the wake word.',
    listening: 'Listening…',
    hearing: 'Hearing you…',
    transcribing: 'Understanding…',
    replying: 'Thinking of an answer…',
    speaking: 'Speaking…',
    error: `Voice problem: ${m.detail ?? 'unknown error'}`,
  };
  voiceStatus.textContent = text[m.state] ?? '';
  voiceStatus.classList.toggle('error', m.state === 'error');
});

// ---- layout ---------------------------------------------------------------------------------
const FIDGET_LABELS: Array<[Fidget, string]> = [
  ['lookAround', 'Looks around'],
  ['tilt', 'Tilts her head'],
  ['stretch', 'Stretches'],
  ['bounce', 'Bounces on her toes'],
];

async function reloadCharacters() {
  characters = await listCharacters();
  current = findCharacter(characters, settings.character);
  refresh();
}

// ---- the app layout: a sidebar of pages ----------------------------------------------------
const PAGES: { id: string; label: string; icon: string }[] = [
  { id: 'home', label: 'Home', icon: 'M3 11l9-7 9 7v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z' },
  { id: 'brain', label: 'Profiles & brain', icon: 'M9 3a3 3 0 00-3 3 3 3 0 00-2 5 3 3 0 002 5 3 3 0 006 1V4a3 3 0 00-3-1zm6 0a3 3 0 013 3 3 3 0 012 5 3 3 0 01-2 5 3 3 0 01-6 1' },
  { id: 'character', label: 'Character', icon: 'M12 12a4 4 0 100-8 4 4 0 000 8zm-7 9a7 7 0 0114 0' },
  { id: 'voice', label: 'Voice', icon: 'M12 3a3 3 0 00-3 3v6a3 3 0 006 0V6a3 3 0 00-3-3zM5 11a7 7 0 0014 0M12 18v3' },
  { id: 'connectors', label: 'Connectors', icon: 'M9 7V3m6 4V3M7 7h10v4a5 5 0 01-10 0zm5 9v5' },
  { id: 'memory', label: 'Memory', icon: 'M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z' },
  { id: 'access', label: 'Access', icon: 'M12 3l7 3v6c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6z' },
  { id: 'behaviour', label: 'Behaviour', icon: 'M12 21s-7-4.5-9-9c-1.5-3.5 1-7 4.5-7 2 0 3.5 1 4.5 2.5C13 6 14.5 5 16.5 5 20 5 22.5 8.5 21 12c-2 4.5-9 9-9 9z' },
  { id: 'display', label: 'Display', icon: 'M3 5h18v11H3zM8 20h8M12 16v4' },
  { id: 'about', label: 'About', icon: 'M12 21a9 9 0 100-18 9 9 0 000 18zm0-11v6m0-9v.01' },
];
/** Which page each existing section (by its heading) belongs to. */
const SECTION_PAGE: Record<string, string> = {
  Character: 'character',
  'How they act': 'character',
  Interaction: 'behaviour',
  Furniture: 'behaviour',
  Voice: 'voice',
  Profiles: 'brain',
  'This profile': 'brain',
  Assistant: 'brain',
  Window: 'display',
  Performance: 'display',
  Debug: 'display',
};
let showPage: (id: string) => void = () => {};

function layoutApp(parts: HTMLElement[]) {
  const [header, ...rest] = parts;
  const byPage = new Map<string, HTMLElement[]>(PAGES.map((p) => [p.id, []]));
  for (const el of rest) {
    if (el.tagName !== 'SECTION') continue;
    const title = el.querySelector('h2')?.textContent ?? '';
    byPage.get(SECTION_PAGE[title] ?? 'behaviour')!.push(el);
  }
  // Extra rows on existing pages.
  byPage.get('brain')!.splice(2, 0, gatewaySection());
  byPage.get('voice')!.push(wakeSection());
  byPage.get('display')!.unshift(themeSection());
  // Character page, visual first: her on a stage with poses, character cards, models.
  byPage.get('character')!.unshift(
    ...gallerySections({
      h: h as never,
      characters: () => characters,
      current: () => current,
      settings: () => settings,
      save,
      newCharacter: () => void openSetup('character'),
      refreshers,
      setStatus,
    }),
  );
  void header;
  const ctx: Ctx = {
    h: h as Ctx['h'],
    row,
    toggle,
    segmented,
    save,
    settings: () => settings,
    character: () => current,
    refreshers,
    setStatus,
    go: (id) => showPage(id),
  };
  byPage.set('home', homePage(ctx));
  byPage.set('connectors', connectorsPage(ctx));
  byPage.set('memory', memoryPage(ctx));
  byPage.set('access', accessPage(ctx));
  byPage.set('about', aboutPage(ctx));

  const nav = h('nav', { className: 'sidebar' }, h('div', { className: 'brand' }, h('img', { src: '/icon.png', alt: '' }), h('b', { textContent: 'Eyecandy' })));
  const content = h('div', { className: 'content' });
  const pageTitle = h('h1', { className: 'page-title' });
  const buttons = new Map<string, HTMLButtonElement>();
  for (const p of PAGES) {
    const b = h('button', { type: 'button', className: 'nav-item' });
    b.innerHTML = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${p.icon}"/></svg><span></span>`;
    b.querySelector('span')!.textContent = p.label;
    b.addEventListener('click', () => showPage(p.id));
    buttons.set(p.id, b);
    nav.append(b);
  }
  showPage = (id) => {
    const page = PAGES.find((p) => p.id === id) ?? PAGES[0];
    for (const [pid, b] of buttons) b.classList.toggle('on', pid === page.id);
    pageTitle.textContent = page.label;
    content.replaceChildren(pageTitle, ...(byPage.get(page.id) ?? []), status);
    content.scrollTop = 0;
    location.hash = page.id;
  };
  app.classList.add('app');
  app.replaceChildren(nav, content);
  showPage(location.hash.slice(1) || 'home');
}

/** Gateway headers for the active profile (kept in the shell's secrets, never shown again). */
function gatewaySection(): HTMLElement {
  const box = h('textarea', { rows: 3, placeholder: 'x-api-key: …\nx-gateway-team: …' });
  const state = h('span', { className: 'row-hint' });
  const saveBtn = h('button', { type: 'button', textContent: 'Save headers' });
  const refreshState = async () => {
    state.textContent = (await secretNames(`headers:${settings.activeProfile}`)).length ? '✓ headers set' : '';
  };
  saveBtn.addEventListener('click', async () => {
    await setSecret(`headers:${settings.activeProfile}`, box.value.trim() || null);
    box.value = '';
    await refreshState();
    setStatus('Headers saved; her session restarts with them.');
    void save({ agentSession: settings.agentSession });
  });
  const sec = h(
    'section',
    {},
    h('h2', { textContent: 'Gateway' }),
    h('div', { className: 'row column' }, h('div', { className: 'row-text' }, h('div', { className: 'row-label', textContent: 'Extra headers' }), h('div', { className: 'row-hint', textContent: 'For Gateway / local only: headers your gateway needs, one “Name: value” per line. Kept only on this computer. Empty + Save removes them.' })), box),
    h('div', { className: 'form-actions' }, state, saveBtn),
  );
  refreshers.push(() => {
    sec.hidden = settings.provider !== 'custom';
    void refreshState();
  });
  return sec;
}

/** Theme cards: the look of her chat, Settings and the Planner. */
function themeSection(): HTMLElement {
  const grid = h('div', { className: 'theme-grid' });
  const cards = THEMES.map((t) => {
    const sw = h('div', { className: 'theme-swatch' }, h('i', { style: `width:46%;background:${t.swatch[1]}` }), h('i', { style: `width:22%;background:${t.swatch[1]};opacity:.5` }));
    sw.style.background = t.swatch[0];
    const b = h('button', { type: 'button', className: 'theme-card' }, sw, h('b', { textContent: t.label }), h('small', { textContent: t.hint }));
    b.addEventListener('click', () => void save({ theme: t.id }));
    grid.append(b);
    return [t.id, b] as const;
  });
  refreshers.push(() => cards.forEach(([id, b]) => b.setAttribute('aria-pressed', String(settings.theme === id))));
  return h('section', {}, h('h2', { textContent: 'Theme' }), h('p', { className: 'section-hint', textContent: 'How her chat, this window and the Planner look. Also: /theme <name> in the chat.' }), grid);
}

/** Extra wake names ("Hey <name>"), besides her own. */
function wakeSection(): HTMLElement {
  const input = h('input', { type: 'text', placeholder: 'e.g. buddy, assistant', className: 'wide' });
  input.addEventListener('change', () => {
    const names = input.value
      .split(',')
      .map((n) => n.trim())
      .filter(Boolean)
      .slice(0, 6);
    void save({ wakeNames: names });
  });
  refreshers.push(() => {
    if (document.activeElement !== input) input.value = settings.wakeNames.join(', ');
  });
  return h(
    'section',
    {},
    h('h2', { textContent: 'Wake words' }),
    row('Extra names', 'Besides her own name, these also wake her (“Hey buddy”). Comma-separated.', input),
  );
}

async function main() {
  settings = await getSettings();
  applyTheme(settings.theme);
  startedGpu = settings.gpu;
  await loadImported();
  characters = await listCharacters();
  current = findCharacter(characters, settings.character);

  const b = () => current.behaviour;
  const parts: HTMLElement[] = [
    h('header', {}, h('img', { src: '/icon.png', alt: '' }), h('div', {}, title, tagline)),
    h(
      'section',
      {},
      h('h2', { textContent: 'Character' }),
      row('Character', 'Each character has their own model, personality and habits.', h('div', { className: 'row-control' }, charSelect, newBtn, resetBtn)),
      textField('Name', 'Shown in menus and, later, in conversation.', 32, () => current.name, (v) => editCharacter((c) => (c.name = v))),
      textField('Tagline', 'One line about who they are.', 80, () => current.tagline, (v) => editCharacter((c) => (c.tagline = v))),
      row('Model', 'The VRM this character uses.', h('div', { className: 'row-control' }, modelSelect, removeModelBtn)),
      row('Add a model', 'Copies a .vrm file into Eyecandy and gives it to this character. Check its licence first.', h('div', {}, importBtn, fileInput)),
      standInNote,
      licence,
      h('div', { className: 'row stacked' },
        h('div', { className: 'row-text' },
          h('div', { className: 'row-label', textContent: 'Personality' }),
          h('div', { className: 'row-hint', textContent: 'How they talk and what they care about. The assistant reads this once chat arrives.' }),
        ),
        persona,
      ),
    ),
    h(
      'section',
      {},
      h('h2', { textContent: 'How they act' }),
      slider('Energy', 'Still and calm, or restless and bouncy.', [0, 1, 0.05], pct, () => b().energy, (v) => editBehaviour('energy', v)),
      slider('Expressiveness', 'How strongly their face shows feelings.', [0.3, 1, 0.05], pct, () => b().expressiveness, (v) => editBehaviour('expressiveness', v)),
      slider('Head follows cursor', 'How far they turn to watch the pointer.', [0, 1, 0.05], pct, () => b().headFollow, (v) => editBehaviour('headFollow', v)),
      segmented('Greeting', 'What they do when they appear.', [['wave', 'Wave'], ['nod', 'Nod'], ['none', 'Nothing']], () => b().greeting, (v) => editBehaviour('greeting', v)),
      slider('Wave', 'A small wave by the body, or a big arm-up wave.', [0, 1, 0.05], (v) => (v < 0.34 ? 'small' : v < 0.67 ? 'medium' : 'big'), () => b().waveSize, (v) => editBehaviour('waveSize', v)),
      segmented('When patted', null, [['happy', 'Beams'], ['relaxed', 'Melts']], () => b().patMood, (v) => editBehaviour('patMood', v)),
      slider('Patience', 'Pokes in a row before they get annoyed.', [2, 8, 1], (v) => `${v}`, () => b().pokeTolerance, (v) => editBehaviour('pokeTolerance', v)),
      slider('Sits on the couch after', 'Quiet time before they sit on their couch by themselves.', [0, 600, 15], (v) => (v === 0 ? 'never' : v < 60 ? `${v} s` : `${Math.round(v / 6) / 10} min`), () => b().sitsAfter, (v) => editBehaviour('sitsAfter', v)),
      slider('Gets up after', 'Time on the couch before they get up again.', [0, 600, 15], (v) => (v === 0 ? 'stays' : v < 60 ? `${v} s` : `${Math.round(v / 6) / 10} min`), () => b().standsAfter, (v) => editBehaviour('standsAfter', v)),
      slider('Fidgets', 'About how often they do something on their own.', [5, 60, 1], (v) => `${Math.round(v)} s`, () => b().fidgetEvery, (v) => editBehaviour('fidgetEvery', v)),
      ...FIDGET_LABELS.map(([f, label]) =>
        toggle(label, null, () => b().fidgets[f], (v) => editCharacter((c) => (c.behaviour.fidgets[f] = v))),
      ),
    ),
    h(
      'section',
      {},
      h('h2', { textContent: 'Interaction' }),
      toggle('Reactions', 'Pat their head, poke them, double-click to wave.', () => settings.reactions, (v) => void save({ reactions: v })),
      toggle('Eyes follow the cursor', null, () => settings.eyeTracking, (v) => void save({ eyeTracking: v })),
      toggle('Head follows the cursor', null, () => settings.headFollow, (v) => void save({ headFollow: v })),
      toggle('Reaches for the cursor', 'Their hand reaches out when the pointer comes close, and holds it if you rest it there.', () => settings.reachCursor, (v) => void save({ reachCursor: v })),
      slider('Swing when carried', 'How much they sway while you drag them.', [0, 2, 0.1], pct, () => settings.swing, (v) => void save({ swing: v })),
      toggle('Walks around', 'Now and then they take a little walk along the screen when idle.', () => settings.stroll, (v) => void save({ stroll: v })),
      toggle('Music', 'When you play music (any media player), they put on headphones, bob along and sing a little.', () => settings.music, (v) => void save({ music: v })),
      toggle('Jumps onto windows', 'Now and then they hop onto the top of a window nearby and sit there (following it). They hop down when it closes or goes fullscreen.', () => settings.hops, (v) => void save({ hops: v })),
      toggle('Wanders off', 'Now and then, when you are busy elsewhere, they walk off the side of the screen for a few minutes and come back.', () => settings.wanders, (v) => void save({ wanders: v })),
      toggle('Takes care of you', 'Reminds you to take a break, drink water and go to sleep when it is late.', () => settings.care, (v) => void save({ care: v })),
      toggle('Mood poses', 'Strikes a pose that fits how she feels: a peace sign when happy, arms crossed when pouting, rubbing her eyes when sleepy.', () => settings.moodPoses, (v) => void save({ moodPoses: v })),
      toggle('Talks first', 'Now and then they start a conversation themselves (a question, a thought). Uses the assistant, so only when it is set up.', () => settings.talksFirst, (v) => void save({ talksFirst: v })),
      toggle('Lock position', 'Stops them from being picked up or moved.', () => settings.lockPosition, (v) => void save({ lockPosition: v })),
      toggle('Sit on windows', 'Drop them on the top edge of a window (or the bottom of the screen) and they sit there, riding along when the window moves. Hyprland only for now.', () => settings.perchOnWindows, (v) => void save({ perchOnWindows: v })),
    ),
    h(
      'section',
      {},
      h('h2', { textContent: 'Voice' }),
      toggle(
        'Voice',
        'Talk with them out loud and hear them answer. Speech runs offline on your computer; the first time it downloads about 460 MB of speech models.',
        () => settings.voiceEnabled,
        (v) => void save({ voiceEnabled: v }),
      ),
      voiceStatus,
      toggle(
        'Wake word',
        'Keeps the microphone open and listens for "Hey <name>" (e.g. "Hey Nyx, what time is it?"). Without it, use Talk in the menu, the mic button or the T key. A red dot shows whenever the mic is open; Esc stops them talking.',
        () => settings.wakeWord,
        (v) => void save({ wakeWord: v }),
      ),
      toggle(
        'Conversation',
        'After they answer, they keep listening for a few seconds so you can simply reply, like a phone call. Talk over them to interrupt; say "stop" to make them stop.',
        () => settings.voiceConversation,
        (v) => void save({ voiceConversation: v }),
      ),
      toggle('Read typed replies aloud', 'Also speak the answers to messages you type (spoken questions always get spoken answers).', () => settings.speakReplies, (v) => void save({ speakReplies: v })),
      row('Their voice', `Which voice ${'this character'} speaks with. Press Preview to hear it.`, voiceSelect),
      slider('Speaking speed', 'Slower or quicker speech.', [0.7, 1.4, 0.05], (v) => `${v.toFixed(2)}×`, () => current.voice.speed, (v) => editCharacter((c) => (c.voice.speed = v))),
      row('Preview', 'Hear this voice say a sample line.', previewBtn),
    ),
    h(
      'section',
      {},
      h('h2', { textContent: 'Profiles' }),
      profileList,
      row('New profile', 'Another setup: its own character, brain and instructions.', h('button', { type: 'button', textContent: 'New profile…', onclick: () => void openSetup('new') })),
    ),
    h(
      'section',
      {},
      h('h2', { textContent: 'This profile' }),
      textField('Name', 'Shown in her menu.', 40, () => active().name, (v) => void editProfile({ name: v })),
      segmented(
        'Brain',
        'Claude Code uses your Claude Code login. API key bills your Anthropic account. Gateway / local: any endpoint that speaks the Anthropic Messages API (an LLM gateway, Ollama, LM Studio).',
        [
          ['claude', 'Claude Code'],
          ['anthropic', 'API key'],
          ['custom', 'Gateway / local'],
        ],
        () => settings.provider,
        (v) => void editProfile({ provider: v }),
      ),
      providerUrlRow,
      textField('Model', 'Model id. Empty = the default (for Local, the server’s model name, e.g. qwen3-coder:30b).', 80, () => settings.agentModel, (v) => void editProfile({ model: v }), true),
      apiKeyRow,
      instructionsRow,
    ),
    h(
      'section',
      {},
      h('h2', { textContent: 'Assistant' }),
toggle('Chat in its own window', 'In chat mode the chat opens as a window of its own and they sit on top of it (and follow it when you move it). Off: the chat panel sits beside them.', () => settings.chatWindow, (v) => void save({ chatWindow: v })),
            toggle('Coding mode', 'They sit at a holographic display where you type to them. Requests go to Claude Code, using your Claude Code login.', () => settings.codingMode, (v) => void save({ codingMode: v })),
      textField('Workspace folder', 'Where they read, write and run things. Empty = your home folder.', 300, () => settings.agentCwd, (v) => void save({ agentCwd: v }), true),

      toggle(
        'Desktop control',
        'Lets them click, type and press keys on your desktop and start apps. Every action still asks you first (Allow once / for this session / Deny). Looking at the screen also asks.',
        () => settings.desktopControl,
        (v) => void save({ desktopControl: v }),
      ),
      toggle('Start at login', 'Eyecandy starts when you log in.', () => settings.autostart, (v) => void save({ autostart: v })),
    ),
    h(
      'section',
      {},
      h('h2', { textContent: 'Furniture' }),
      toggle('Couch', 'They have their own couch, in their colour. It pops in when they sit down to relax (by themselves after a quiet spell, or from the menu) and pops away when you pick them up.', () => settings.couch, (v) => void save({ couch: v })),
      toggle('Side table', 'A little table with a mug and books (makes the window wider).', () => settings.sideTable, (v) => void save(v ? { sideTable: true, couch: true } : { sideTable: false })),
    ),
    h(
      'section',
      {},
      h('h2', { textContent: 'Window' }),
      slider('Size', 'How big they are on screen.', [0.5, 2, 0.05], pct, () => settings.scale, (v) => void save({ scale: v })),
      toggle('Always on top', null, () => settings.alwaysOnTop, (v) => void save({ alwaysOnTop: v })),
      toggle('Show on all workspaces', null, () => settings.allWorkspaces, (v) => void save({ allWorkspaces: v })),
    ),
    h(
      'section',
      {},
      h('h2', { textContent: 'Performance' }),
      segmented('Frame rate when idle', '30 fps looks the same for idle motion and uses about half the power. Always 60 while being carried.', [
        [30, '30 fps'],
        [60, '60 fps'],
      ], () => settings.fps, (v) => void save({ fps: v })),
      gpuRow,
    ),
    h('section', {}, h('h2', { textContent: 'Debug' }), toggle('Show frame rate on the avatar', null, () => settings.showFps, (v) => void save({ showFps: v }))),
    status,
    h(
      'footer',
      {},
      h('span', { textContent: 'Right-click the avatar (or press M) for the quick menu. Scroll over them to resize.' }),
      Object.assign(h('button', { type: 'button', className: 'danger', textContent: 'Quit Eyecandy' }), {
        onclick: () => void shell.quit(),
      }),
    ),
  ];
  layoutApp(parts);

  onSettingsChanged((next) => {
    const switched = next.character !== settings.character;
    settings = next;
    applyTheme(next.theme);
    if (switched) void reloadCharacters();
    else refresh();
  });
  onCharactersChanged(() => void reloadCharacters());
  shell.listen<ModelInfo>('model-info', showInfo);
  refresh();
  await setupGpu();
  void shell.emit('model-info-request');
}

main().catch(fail('Settings failed to load'));
