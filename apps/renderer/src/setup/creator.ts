// Make a new character in one page: her model (drop a .vrm), name, a line about her,
// a personality to start from, her voice and her colour. Saved as a user character
// (<app data>/characters/<id>.json); everything can be refined later in Settings.
import { invoke } from '@tauri-apps/api/core';
import { inTauri } from '../bridge';
import { sendToAgent } from '../agent/client';
import { BUILTINS, DEFAULT_BEHAVIOUR, newId, normalize, saveCharacter, type Character, type ModelRef } from '../shared/characters';
import { VOICES, voiceLabel } from '../shared/voices';

interface Preset {
  label: string;
  personality: string;
  talk: string;
  energy: number;
  expressiveness: number;
  voice: number;
  color: string;
}

/** Personalities to start from (original archetypes; she can be rewritten freely). */
const PRESETS: Preset[] = [
  { label: 'Calm', personality: 'Calm, gentle and thoughtful. Notices small things, never rushes, quietly funny.', talk: 'Soft and short sentences. Few exclamation marks.', energy: 0.3, expressiveness: 0.7, voice: 21, color: '#4a5a8a' },
  { label: 'Cheerful', personality: 'Bright, bubbly and encouraging. Celebrates every small win and gets excited easily.', talk: 'Warm and lively, lots of energy, a cheerful "yay!" now and then.', energy: 0.85, expressiveness: 1, voice: 2, color: '#e0a33a' },
  { label: 'Shy', personality: 'Shy and sweet. Flustered by compliments, warms up slowly, very loyal.', talk: 'Hesitant at first ("um…"), gentle, opens up as you talk.', energy: 0.4, expressiveness: 0.8, voice: 6, color: '#d98fb0' },
  { label: 'Sassy', personality: 'Playful and a little sassy. Teases affectionately, quick comebacks, never mean, secretly caring.', talk: 'Witty, confident, a raised eyebrow in every line.', energy: 0.7, expressiveness: 0.95, voice: 3, color: '#b0405a' },
  { label: 'Sleepy', personality: 'Cozy and sleepy. Loves blankets, tea and naps, unhurried but sharp when it matters.', talk: 'Slow and soft, the odd yawn, comfy words.', energy: 0.25, expressiveness: 0.6, voice: 1, color: '#7a6fb0' },
  { label: 'Nerdy', personality: 'Curious and nerdy. Loves explaining how things work, lights up at clever code and fun facts.', talk: 'Precise but enthusiastic, the occasional "actually, fun fact…".', energy: 0.6, expressiveness: 0.85, voice: 9, color: '#3f9a8a' },
];

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const el = document.createElement(tag);
  Object.assign(el, props);
  el.append(...kids);
  return el;
}
const field = (label: string, control: HTMLElement, hint?: string) =>
  h('div', { className: 'field' }, h('label', { textContent: label }), control, ...(hint ? [h('div', { className: 'hint', textContent: hint })] : []));

/**
 * The creator page. `done(id)` gets the new character's id after saving, or null when
 * cancelled. `taken` are the ids already in use.
 */
export function characterCreator(taken: string[], voiceOn: boolean, done: (id: string | null) => void): HTMLElement {
  let preset = PRESETS[0];
  let model: ModelRef | null = null;
  let modelName = '';
  const name = h('input', { placeholder: 'Her name', maxLength: 32 });
  const tagline = h('input', { placeholder: 'One line about her (e.g. “Night owl and tea snob”)', maxLength: 80 });
  const persona = h('textarea', { rows: 6 });
  const voice = h('select', {});
  for (const v of VOICES) voice.append(h('option', { value: String(v.id), textContent: voiceLabel(v) }));
  const color = h('input', { type: 'color' });
  const status = h('div', { className: 'status' });

  const writePersona = () => {
    const n = name.value.trim() || 'She';
    persona.value = `# ${n}\n\n${tagline.value.trim() || preset.personality.split('.')[0] + '.'}\n\n## Personality\n${preset.personality}\n\n## How ${n} talks\n${preset.talk}\n`;
  };
  // Presets fill the persona, voice and colour (until you edit the persona yourself).
  let personaEdited = false;
  persona.addEventListener('input', () => (personaEdited = true));
  const chips = h('div', { className: 'chips' });
  const paintChips = () =>
    chips.replaceChildren(
      ...PRESETS.map((p) => {
        const c = h('button', { type: 'button', className: `chip${p === preset ? ' on' : ''}`, textContent: p.label });
        c.addEventListener('click', () => {
          preset = p;
          voice.value = String(p.voice);
          color.value = p.color;
          if (!personaEdited) writePersona();
          paintChips();
        });
        return c;
      }),
    );
  voice.value = String(preset.voice);
  color.value = preset.color;
  writePersona();
  paintChips();
  for (const el of [name, tagline]) el.addEventListener('input', () => !personaEdited && writePersona());

  // Her model: drop a .vrm here or choose one; without one she borrows a stand-in.
  const drop = h('button', { type: 'button', className: 'dropzone' }, h('b', { textContent: 'Drop a .vrm model here' }), h('small', { textContent: 'or click to choose a file. Make one free in VRoid Studio. Without one she uses a stand-in.' }));
  const file = h('input', { type: 'file', accept: '.vrm' });
  file.hidden = true;
  const take = async (f: File | undefined) => {
    if (!f) return;
    if (!/\.vrm$/i.test(f.name)) {
      status.className = 'status bad';
      status.textContent = 'That is not a .vrm file.';
      return;
    }
    status.className = 'status';
    status.textContent = `Importing ${f.name}…`;
    try {
      const safe = f.name.replace(/[^\w.\- ]/g, '_');
      const bytes = new Uint8Array(await f.arrayBuffer());
      const saved = inTauri ? await invoke<string>('import_model', bytes, { headers: { 'x-file-name': safe } }) : safe;
      model = { kind: 'user', file: saved };
      modelName = saved;
      drop.classList.add('has');
      drop.replaceChildren(h('b', { textContent: `✓ ${saved}` }), h('small', { textContent: `${(f.size / 1e6).toFixed(1)} MB · click to pick another` }));
      status.textContent = 'Model imported. Check its licence in Settings › Character.';
      status.className = 'status ok';
    } catch (e) {
      status.className = 'status bad';
      status.textContent = `Import failed: ${e instanceof Error ? e.message : e}`;
    }
  };
  drop.addEventListener('click', () => file.click());
  file.addEventListener('change', () => void take(file.files?.[0]));
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    void take(e.dataTransfer?.files?.[0]);
  });

  const preview = h('button', { type: 'button', textContent: 'Hear it' });
  preview.disabled = !voiceOn;
  preview.title = voiceOn ? '' : 'Turn Voice on (Settings) to hear voices.';
  preview.addEventListener('click', () => {
    const n = name.value.trim() || 'your new companion';
    sendToAgent({ type: 'say', text: `Hi! I'm ${n}. Nice to meet you!`, voice: Number(voice.value) }).catch(() => {});
  });

  const save = h('button', { type: 'button', className: 'primary', textContent: 'Create character' });
  const cancel = h('button', { type: 'button', className: 'ghost', textContent: 'Cancel' });
  cancel.addEventListener('click', () => done(null));
  save.addEventListener('click', async () => {
    const n = name.value.trim();
    if (!n) {
      status.className = 'status bad';
      status.textContent = 'Give her a name.';
      name.focus();
      return;
    }
    const id = newId(n, taken);
    const fallback = BUILTINS[0];
    const c: Character = normalize({
      id,
      name: n,
      tagline: tagline.value.trim() || preset.personality.split('.')[0],
      model: model ?? fallback?.model ?? { kind: 'bundled', path: 'models/Nyx.vrm' },
      placeholder: model ? null : (fallback?.placeholder ?? null),
      persona: persona.value.trim(),
      couchColor: color.value,
      voice: { id: Number(voice.value), speed: 1 },
      behaviour: { ...DEFAULT_BEHAVIOUR, energy: preset.energy, expressiveness: preset.expressiveness },
    });
    save.disabled = true;
    status.className = 'status';
    status.textContent = 'Saving…';
    try {
      await saveCharacter(c);
      done(id);
    } catch (e) {
      save.disabled = false;
      status.className = 'status bad';
      status.textContent = `Could not save: ${e instanceof Error ? e.message : e}`;
    }
  });
  void modelName;

  return h(
    'div',
    { className: 'creator' },
    h('h1', { textContent: 'A new character' }),
    h('p', { textContent: 'Start from a personality and make her yours. Everything can be changed later in Settings › Character.' }),
    drop,
    file,
    field('Name', name),
    field('About her', tagline),
    field('Personality', chips, 'A starting point: it fills in the description below, her voice and colour.'),
    field('Description', persona, 'Who she is and how she talks. This is her character prompt.'),
    field('Voice', h('div', { className: 'inline' }, voice, preview)),
    field('Colour', color, 'Her couch, chair and accents.'),
    status,
    h('div', { className: 'creator-actions' }, cancel, save),
  );
}
