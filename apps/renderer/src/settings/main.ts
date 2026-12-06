import './settings.css';
import { invoke } from '@tauri-apps/api/core';
import { inTauri, shell, suppressNativeContextMenu } from '../bridge';
import { getSettings, onSettingsChanged, updateSettings, type Settings } from '../shared/settings';
import {
  BUILTINS,
  deleteCharacter,
  findCharacter,
  listCharacters,
  newId,
  normalize,
  onCharactersChanged,
  saveCharacter,
  type Behaviour,
  type Character,
  type Fidget,
  type ModelRef,
} from '../shared/characters';
import type { ModelInfo } from '../shared/modelInfo';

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
const newBtn = h('button', { type: 'button', textContent: 'New' });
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
newBtn.addEventListener('click', async () => {
  const name = 'New character';
  const c = normalize(
    { ...structuredClone(current), id: newId(name, characters.map((x) => x.id)), name, tagline: '' },
    { builtin: false },
  );
  try {
    await saveCharacter(c);
    await save({ character: c.id });
    setStatus(`Created "${name}" from ${current.name}. Rename it and give it a model and personality.`);
  } catch (e) {
    fail('Could not create character')(e);
  }
});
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

async function main() {
  settings = await getSettings();
  startedGpu = settings.gpu;
  await loadImported();
  characters = await listCharacters();
  current = findCharacter(characters, settings.character);

  const b = () => current.behaviour;
  app.append(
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
      toggle('Lock position', 'Stops them from being picked up or moved.', () => settings.lockPosition, (v) => void save({ lockPosition: v })),
      toggle('Sit on windows', 'Drop them on the top edge of a window (or the bottom of the screen) and they sit there, riding along when the window moves. Hyprland only for now.', () => settings.perchOnWindows, (v) => void save({ perchOnWindows: v })),
    ),
    h(
      'section',
      {},
      h('h2', { textContent: 'Assistant' }),
      toggle('Coding mode', 'They sit at a holographic display where you type to them. Requests go to Claude Code, using your Claude Code login.', () => settings.codingMode, (v) => void save({ codingMode: v })),
      textField('Workspace folder', 'Where they read, write and run things. Empty = your home folder.', 300, () => settings.agentCwd, (v) => void save({ agentCwd: v }), true),
      textField('Model', 'Claude model id. Empty = whatever your Claude Code uses.', 60, () => settings.agentModel, (v) => void save({ agentModel: v }), true),
      segmented('Focus headband', 'A red headband while they work.', [['headband', 'On'], ['none', 'Off']], () => settings.focusGear, (v) => void save({ focusGear: v })),
      toggle(
        'Desktop control',
        'Lets them click, type and press keys on your desktop and start apps. Every action still asks you first (Allow once / for this session / Deny). Looking at the screen also asks.',
        () => settings.desktopControl,
        (v) => void save({ desktopControl: v }),
      ),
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
  );

  onSettingsChanged((next) => {
    const switched = next.character !== settings.character;
    settings = next;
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
