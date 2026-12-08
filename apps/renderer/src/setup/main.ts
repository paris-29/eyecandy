// The setup window: first run (profile, character, brain, personality, options), or
// "new" to add another profile. A profile = her character + brain (provider and model)
// + extra instructions; the project folder is shared by all of them.
import './setup.css';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { inTauri, shell } from '../bridge';
import { listCharacters, type Character } from '../shared/characters';
import { characterCreator } from './creator';
import { getSettings, profileId, saveProfile, setApiKey, updateSettings, type Profile, type Provider, type Settings } from '../shared/settings';

const modeParam = new URLSearchParams(location.search).get('mode');
/** first run, a new profile, or just making a character (from Settings). */
const mode: 'first' | 'new' | 'character' = modeParam === 'new' ? 'new' : modeParam === 'character' ? 'character' : 'first';
const app = document.querySelector<HTMLElement>('#app')!;

let settings: Settings;
let characters: Character[] = [];
const draft = {
  name: mode === 'first' ? 'My setup' : 'New profile',
  character: '',
  provider: 'claude' as Provider,
  baseUrl: 'http://localhost:11434',
  model: '',
  apiKey: '',
  systemPrompt: '',
  autostart: true,
  voice: false,
  desktop: false,
  music: true,
  activate: true,
};

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const el = document.createElement(tag);
  Object.assign(el, props);
  el.append(...kids);
  return el;
}
const field = (label: string, control: HTMLElement, hint?: string) =>
  h('div', { className: 'field' }, h('label', { textContent: label }), control, ...(hint ? [h('div', { className: 'hint', textContent: hint })] : []));
function input(value: string, set: (v: string) => void, props: Partial<HTMLInputElement> = {}) {
  const i = h('input', { value, ...props });
  i.addEventListener('input', () => set(i.value));
  return i;
}
function toggleRow(label: string, hint: string, get: () => boolean, set: (v: boolean) => void) {
  const box = h('input', { type: 'checkbox', checked: get() });
  box.addEventListener('change', () => set(box.checked));
  const sw = h('label', { className: 'switch' }, box, h('span'));
  return h('div', { className: 'row' }, h('div', { className: 'row-text' }, h('div', { className: 'row-label', textContent: label }), h('div', { className: 'row-hint', textContent: hint })), h('div', { className: 'row-control' }, sw));
}

// ---- pages ---------------------------------------------------------------------------------
type Page = { title: string; ok?: () => string | null; render: () => HTMLElement };

const pages: Page[] = [
  {
    title: 'Welcome',
    ok: () => (draft.name.trim() ? null : 'Give this setup a name.'),
    render: () =>
      h(
        'div',
        {},
        h('h1', { textContent: mode === 'first' ? 'Hi! Let’s set up your companion' : 'A new profile' }),
        h('p', {
          textContent:
            'A profile is who she is (her character), her brain (which AI she thinks with) and how she should act with you. You can make several and switch between them from her menu.',
        }),
        field('Profile name', input(draft.name, (v) => (draft.name = v), { placeholder: 'e.g. Work, Chill, Night owl' })),
      ),
  },
  {
    title: 'Character',
    ok: () => (draft.character ? null : 'Pick a character.'),
    render: () => {
      const grid = h('div', { className: 'cards' });
      const holder = h('div', {});
      const openCreator = () => {
        holder.replaceChildren(
          characterCreator(
            characters.map((c) => c.id),
            settings.voiceEnabled,
            async (id) => {
              if (id) {
                characters = await listCharacters();
                draft.character = id;
              }
              render();
            },
          ),
        );
        app.querySelector('footer')?.setAttribute('hidden', '');
        holder.scrollIntoView();
      };
      const paint = () =>
        grid.replaceChildren(
          ...characters.map((c) => {
            const b = h(
              'button',
              { type: 'button', className: `card${c.id === draft.character ? ' on' : ''}` },
              h('span', { className: 'dot', style: `background:${c.couchColor}` } as never),
              h('b', { textContent: c.name }),
              h('small', { textContent: c.tagline || '' }),
            );
            b.addEventListener('click', () => {
              draft.character = c.id;
              paint();
            });
            return b;
          }),
          (() => {
            const add = h('button', { type: 'button', className: 'card add' }, h('b', { textContent: '+ New character' }), h('small', { textContent: 'Your own model, name, personality and voice.' }));
            add.addEventListener('click', openCreator);
            return add;
          })(),
        );
      paint();
      const make = h('button', { type: 'button', textContent: 'Edit characters in Settings…' });
      make.addEventListener('click', () => void shell.openSettings());
      return h(
        'div',
        {},
        h('h1', { textContent: 'Who is she?' }),
        h('p', { textContent: 'Her look, personality and voice. Characters (and your own models) are made in Settings › Character.' }),
        grid,
        h('div', { className: 'field', style: 'margin-top:12px' } as never, make),
        holder,
      );
    },
  },
  {
    title: 'Brain',
    ok: () => {
      if (draft.provider === 'anthropic' && !draft.apiKey.trim()) return 'Paste your Anthropic API key.';
      if (draft.provider === 'custom' && !/^https?:\/\//.test(draft.baseUrl.trim())) return 'Enter the server address (http://…).';
      if (draft.provider === 'custom' && !draft.model.trim()) return 'Pick or type the model name.';
      return null;
    },
    render: () => {
      const options: [Provider, string, string][] = [
        ['claude', 'Claude Code', 'Uses your Claude Code login on this computer. The easiest choice, and the most capable.'],
        ['anthropic', 'Anthropic API key', 'Bills your Anthropic Console account. The key is stored only on this computer, outside her settings.'],
        ['custom', 'Local or custom model', 'Ollama, LM Studio or any server that speaks the Anthropic Messages API. Runs offline; small models are much weaker at tools.'],
      ];
      const wrap = h('div', {});
      const extra = h('div', {});
      const cards = h('div', { className: 'cards brains' });
      const paintExtra = () => {
        extra.replaceChildren();
        if (draft.provider === 'claude') {
          extra.append(field('Model (optional)', input(draft.model, (v) => (draft.model = v), { placeholder: 'empty = Claude Code’s default' })));
        } else if (draft.provider === 'anthropic') {
          extra.append(
            field('API key', input(draft.apiKey, (v) => (draft.apiKey = v), { type: 'password', placeholder: 'sk-ant-…', autocomplete: 'off' })),
            field('Model (optional)', input(draft.model, (v) => (draft.model = v), { placeholder: 'empty = default' })),
          );
        } else {
          const url = input(draft.baseUrl, (v) => (draft.baseUrl = v), { placeholder: 'http://localhost:11434' });
          const presets = h('div', { className: 'chips' });
          for (const [label, u] of [
            ['Ollama', 'http://localhost:11434'],
            ['LM Studio', 'http://localhost:1234'],
          ]) {
            const c = h('button', { type: 'button', className: 'chip', textContent: label });
            c.addEventListener('click', () => {
              draft.baseUrl = u;
              url.value = u;
            });
            presets.append(c);
          }
          const model = input(draft.model, (v) => (draft.model = v), { placeholder: 'e.g. qwen3-coder:30b' });
          const list = h('datalist', { id: 'models' });
          model.setAttribute('list', 'models');
          const status = h('div', { className: 'status' });
          const find = h('button', { type: 'button', textContent: 'Find models' });
          find.addEventListener('click', async () => {
            status.className = 'status';
            status.textContent = 'Looking…';
            const names = await findModels(draft.baseUrl.trim());
            list.replaceChildren(...names.map((n) => h('option', { value: n })));
            status.className = `status ${names.length ? 'ok' : 'bad'}`;
            status.textContent = names.length ? `Found ${names.length}: ${names.slice(0, 4).join(', ')}${names.length > 4 ? '…' : ''}` : 'No server answered there (is it running?).';
            if (names.length && !draft.model) {
              draft.model = names[0];
              model.value = names[0];
            }
          });
          extra.append(
            field('Server', h('div', { className: 'inline' }, url), 'Where the model server runs.'),
            presets,
            field('Model', h('div', { className: 'inline' }, model, find), 'The server’s name for the model.'),
            list,
            status,
            field('Token (optional)', input(draft.apiKey, (v) => (draft.apiKey = v), { type: 'password', placeholder: 'only if your server needs one', autocomplete: 'off' })),
          );
        }
      };
      const paint = () => {
        cards.replaceChildren(
          ...options.map(([id, name, hint]) => {
            const b = h(
              'button',
              { type: 'button', className: `card${draft.provider === id ? ' on' : ''}` },
              h('div', {}, h('b', { textContent: name }), h('br'), h('small', { textContent: hint })),
            );
            b.addEventListener('click', () => {
              draft.provider = id;
              paint();
              paintExtra();
            });
            return b;
          }),
        );
      };
      paint();
      paintExtra();
      wrap.append(h('h1', { textContent: 'Her brain' }), h('p', { textContent: 'Which AI she thinks and works with in this profile.' }), cards, h('div', { style: 'height:12px' } as never), extra);
      return wrap;
    },
  },
  {
    title: 'Personality',
    render: () => {
      const ta = h('textarea', { value: draft.systemPrompt, placeholder: 'Anything about how she should be with you. Optional.' });
      ta.addEventListener('input', () => (draft.systemPrompt = ta.value));
      const ideas = [
        'Call me by my name: ',
        'Keep answers short and casual.',
        'Be extra playful and tease me a little.',
        'Remind me to take breaks and drink water.',
        'Speak gently; I like calm.',
        'When I code, be a strict senior reviewer.',
        'Answer in Hindi when I write in Hindi.',
      ];
      const chips = h('div', { className: 'chips' });
      for (const idea of ideas) {
        const c = h('button', { type: 'button', className: 'chip', textContent: idea.replace(/: $/, '…') });
        c.addEventListener('click', () => {
          ta.value = (ta.value.trim() ? `${ta.value.trim()}\n` : '') + idea;
          draft.systemPrompt = ta.value;
          ta.focus();
        });
        chips.append(c);
      }
      return h(
        'div',
        {},
        h('h1', { textContent: 'How should she be with you?' }),
        h('p', { textContent: 'Extra instructions for this profile, on top of her character. She also remembers things about you by herself as you talk.' }),
        field('Instructions', ta),
        chips,
      );
    },
  },
  ...(mode === 'first'
    ? [
        {
          title: 'Options',
          render: () =>
            h(
              'div',
              {},
              h('h1', { textContent: 'A few options' }),
              h('p', { textContent: 'All of these can be changed later in Settings.' }),
              h(
                'section',
                {},
                toggleRow('Start at login', 'She is there when you log in.', () => draft.autostart, (v) => (draft.autostart = v)),
                toggleRow('Voice', 'Talk with her and hear her answer, offline. Downloads about 460 MB the first time.', () => draft.voice, (v) => (draft.voice = v)),
                toggleRow('Desktop control', 'She may click and type for you (every action still asks you first).', () => draft.desktop, (v) => (draft.desktop = v)),
                toggleRow('Music', 'Headphones on and a little dance when you play music.', () => draft.music, (v) => (draft.music = v)),
              ),
            ),
        } as Page,
      ]
    : []),
  {
    title: 'Done',
    render: () => {
      const ch = characters.find((c) => c.id === draft.character);
      const brain = draft.provider === 'claude' ? 'Claude Code' : draft.provider === 'anthropic' ? 'Anthropic API' : `${draft.model} at ${draft.baseUrl}`;
      const rows: [string, string][] = [
        ['Profile', draft.name],
        ['Character', ch?.name ?? draft.character],
        ['Brain', brain + (draft.provider !== 'custom' && draft.model ? ` (${draft.model})` : '')],
        ['Instructions', draft.systemPrompt.trim() ? `${draft.systemPrompt.trim().slice(0, 60)}${draft.systemPrompt.length > 60 ? '…' : ''}` : 'none'],
      ];
      const kids: HTMLElement[] = [
        h('h1', { textContent: mode === 'first' ? 'All set!' : 'Ready' }),
        h('p', { textContent: mode === 'first' ? 'Right-click her (or press M) for her menu. Switch profiles from Character › Profiles.' : 'Save the profile and switch to it.' }),
        h('div', { className: 'summary' }, ...rows.map(([k, v]) => h('div', {}, h('span', { textContent: k }), h('b', { textContent: v })))),
      ];
      if (mode === 'new') kids.push(h('section', { style: 'margin-top:12px' } as never, toggleRow('Switch to it now', 'Otherwise it is saved for later.', () => draft.activate, (v) => (draft.activate = v))));
      return h('div', {}, ...kids);
    },
  },
];

/** Model names a local server offers (Ollama's /api/tags, or the OpenAI-style /v1/models). */
async function findModels(base: string): Promise<string[]> {
  const url = base.replace(/\/+$/, '');
  const get = async (path: string) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 2500);
    try {
      const r = await fetch(url + path, { signal: ctl.signal });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  };
  const ollama = (await get('/api/tags')) as { models?: { name: string }[] } | null;
  if (ollama?.models?.length) return ollama.models.map((m) => m.name);
  const openai = (await get('/v1/models')) as { data?: { id: string }[] } | null;
  return openai?.data?.map((m) => m.id) ?? [];
}

// ---- flow ----------------------------------------------------------------------------------
// `?step=N&brain=custom` opens a page directly (development screenshots).
const q = new URLSearchParams(location.search);
let at = Math.max(0, Math.min(pages.length - 1, Number(q.get('step')) || 0));
if (q.get('brain')) draft.provider = q.get('brain') as Provider;
function render() {
  const p = pages[at];
  const steps = h('div', { className: 'steps' }, ...pages.map((_, i) => h('i', { className: i <= at ? 'done' : '' })));
  const err = h('div', { className: 'status bad' });
  const back = h('button', { type: 'button', className: 'ghost', textContent: at === 0 ? (mode === 'first' ? 'Skip setup' : 'Cancel') : 'Back' });
  const next = h('button', { type: 'button', className: 'primary', textContent: at === pages.length - 1 ? (mode === 'first' ? 'Start' : 'Save profile') : 'Next' });
  back.addEventListener('click', () => {
    if (at === 0) void finish(false);
    else {
      at--;
      render();
    }
  });
  next.addEventListener('click', () => {
    const problem = p.ok?.() ?? null;
    if (problem) {
      err.textContent = problem;
      return;
    }
    if (at === pages.length - 1) void finish(true);
    else {
      at++;
      render();
    }
  });
  app.replaceChildren(steps, h('div', { className: 'page' }, p.render()), h('footer', {}, back, err, next));
  (app.querySelector('.page input, .page textarea') as HTMLElement | null)?.focus();
}

async function finish(save: boolean) {
  if (save) {
    const taken = settings.profiles.map((p) => p.id);
    // The first run turns the starting profile into this one; "new" adds one.
    const id = mode === 'first' ? settings.activeProfile || 'default' : profileId(draft.name, taken);
    const profile: Profile = {
      id,
      name: draft.name.trim(),
      character: draft.character,
      provider: draft.provider,
      baseUrl: draft.provider === 'custom' ? draft.baseUrl.trim() : '',
      model: draft.model.trim(),
      systemPrompt: draft.systemPrompt.trim(),
    };
    await setApiKey(id, draft.provider === 'claude' ? null : draft.apiKey.trim() || null);
    settings = await saveProfile(settings, profile, mode === 'first' || draft.activate);
    if (mode === 'first') {
      settings = await updateSettings({ setupDone: true, autostart: draft.autostart, voiceEnabled: draft.voice, desktopControl: draft.desktop, music: draft.music });
    }
  } else if (mode === 'first') {
    await updateSettings({ setupDone: true });
  }
  if (inTauri) await getCurrentWindow().close();
}

async function init() {
  settings = await getSettings();
  characters = await listCharacters();
  draft.character = settings.character || characters[0]?.id || '';
  if (mode === 'character') {
    document.title = 'New character';
    app.replaceChildren(
      h(
        'div',
        { className: 'page' },
        characterCreator(
          characters.map((c) => c.id),
          settings.voiceEnabled,
          async (id) => {
            // Made from Settings: switch to her, then close.
            if (id) await updateSettings({ character: id });
            if (inTauri) await getCurrentWindow().close();
          },
        ),
      ),
    );
    return;
  }
  render();
}
void init();
