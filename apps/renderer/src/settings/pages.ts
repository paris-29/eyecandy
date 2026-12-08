// Settings pages that are new in the app layout: Home, Connectors (built-in tools + MCP),
// Memory, Access and About. They share the settings window's helpers through `Ctx`.
import { invoke } from '@tauri-apps/api/core';
import { onAgent } from '../agent/client';
import { inTauri, shell } from '../bridge';
import { portrait } from '../stage/stage';
import type { Character } from '../shared/characters';
import { openSetup, secretNames, setSecret, type McpServer, type Policy, type Settings } from '../shared/settings';

type H = <K extends keyof HTMLElementTagNameMap>(tag: K, props?: Partial<HTMLElementTagNameMap[K]> & Record<string, unknown>, ...kids: (Node | string)[]) => HTMLElementTagNameMap[K];

export interface Ctx {
  h: H;
  row(label: string, hint: string | null, control: Node): HTMLElement;
  toggle(label: string, hint: string | null, get: () => boolean, set: (v: boolean) => void): HTMLElement;
  segmented<V extends string | number>(label: string, hint: string | null, options: [V, string][], get: () => V, set: (v: V) => void): HTMLElement;
  save(patch: Partial<Settings>): Promise<unknown>;
  settings(): Settings;
  character(): Character;
  refreshers: Array<() => void>;
  setStatus(text: string, error?: boolean): void;
  go(page: string): void;
}

const POLICIES: [Policy, string][] = [
  ['ask', 'Ask'],
  ['allow', 'Allow'],
  ['never', 'Never'],
];

// ---- Home ---------------------------------------------------------------------------------
export function homePage(c: Ctx): HTMLElement[] {
  const { h } = c;
  const name = h('div', { className: 'home-name' });
  const sub = h('div', { className: 'home-sub' });
  const state = h('span', { className: 'pill' });
  // Her portrait (rendered once and cached), on her colour.
  const face = h('img', { className: 'home-portrait', alt: '' });
  const dot = h('span', { className: 'swatch home-pic' }, face);
  let portraitFor = '';
  onAgent((m) => {
    if (m.type !== 'status') return;
    const label: Record<string, string> = { starting: 'Starting…', idle: 'Ready', thinking: 'Thinking…', working: 'Working…', waiting: 'Needs you', error: 'Error', stopped: 'Offline' };
    state.textContent = label[m.state] ?? m.state;
    state.dataset.state = m.state;
  });
  c.refreshers.push(() => {
    const s = c.settings();
    const ch = c.character();
    const p = s.profiles.find((x) => x.id === s.activeProfile);
    const brain = s.provider === 'claude' ? 'Claude Code' : s.provider === 'anthropic' ? 'Anthropic API' : `Gateway · ${s.agentModel || 'model?'}`;
    name.textContent = ch.name;
    sub.textContent = `${ch.tagline} — profile “${p?.name ?? 'Default'}”, ${brain}${s.agentModel && s.provider !== 'custom' ? ` (${s.agentModel})` : ''}`;
    dot.style.background = ch.couchColor;
    const key = JSON.stringify(ch.model) + ch.id;
    if (key !== portraitFor) {
      portraitFor = key;
      face.hidden = true;
      portrait(ch.model, ch.behaviour.energy > 0.55 ? 'peace' : ch.behaviour.energy > 0.35 ? 'behindHead' : 'shy', { placeholder: ch.placeholder ?? null })
        .then((p) => {
          face.src = p.image;
          face.hidden = false;
        })
        .catch(() => {});
    }
    if (!state.textContent) state.textContent = 'Offline';
  });
  const mode = (label: string, hint: string, get: () => boolean, patch: (on: boolean) => Partial<Settings>) =>
    c.toggle(label, hint, get, (v) => void c.save(patch(v)));
  const actions = h(
    'div',
    { className: 'home-actions' },
    ...(
      [
        ['Profiles & brain', 'brain'],
        ['Character', 'character'],
        ['Voice', 'voice'],
        ['Connectors', 'connectors'],
        ['Memory', 'memory'],
        ['Access', 'access'],
      ] as const
    ).map(([label, page]) => Object.assign(h('button', { type: 'button', textContent: label }), { onclick: () => c.go(page) })),
  );
  return [
    h('section', { className: 'home-card' }, h('div', { className: 'home-top' }, dot, h('div', { className: 'home-text' }, name, sub), state), actions),
    h(
      'section',
      {},
      h('h2', { textContent: 'Right now' }),
      mode('Chat', 'A chat window she sits on (or a panel beside her).', () => c.settings().chatMode, (v) => ({ chatMode: v, codingMode: false })),
      mode('Coding mode', 'Her floating chair and holographic display.', () => c.settings().codingMode, (v) => ({ codingMode: v, chatMode: false })),
      c.toggle('Voice', 'Talk with her out loud.', () => c.settings().voiceEnabled, (v) => void c.save({ voiceEnabled: v })),
      c.row(
        'Planner',
        'To-dos, reminders, alarms and timers.',
        Object.assign(h('button', { type: 'button', textContent: 'Open planner' }), { onclick: () => void (inTauri ? invoke('open_planner', { tab: 'todo' }) : null) }),
      ),
      c.row('Setup', 'Walk through the first-run setup again (makes or updates a profile).', Object.assign(h('button', { type: 'button', textContent: 'Run setup…' }), { onclick: () => void openSetup('new') })),
    ),
  ];
}

// ---- Connectors ---------------------------------------------------------------------------
/** "a b 'c d'" -> ["a", "b", "c d"] */
function splitArgs(s: string): string[] {
  return (s.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((a) => a.replace(/^(["'])(.*)\1$/, '$2'));
}
const joinArgs = (a: string[]) => a.map((x) => (/\s/.test(x) ? `"${x}"` : x)).join(' ');
/** "KEY=value" (env) or "Name: value" (headers), one per line. */
function parsePairs(text: string, sep: '=' | ':'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf(sep);
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

const PRESETS: { label: string; server: Partial<McpServer>; secretHint?: string }[] = [
  { label: 'Files (a folder)', server: { name: 'Files', kind: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '~'] } },
  { label: 'Browser (Playwright)', server: { name: 'Browser', kind: 'stdio', command: 'npx', args: ['@playwright/mcp@latest'] } },
  { label: 'GitHub', server: { name: 'GitHub', kind: 'http', url: 'https://api.githubcopilot.com/mcp/' }, secretHint: 'Authorization: Bearer <your GitHub token>' },
];

export function connectorsPage(c: Ctx): HTMLElement[] {
  const { h } = c;
  const s = () => c.settings();
  const tools = (k: keyof Settings['tools'], label: string, hint: string) =>
    c.toggle(label, hint, () => s().tools[k], (v) => void c.save({ tools: { ...s().tools, [k]: v } }));
  const builtins = h(
    'section',
    {},
    h('h2', { textContent: 'Built in' }),
    tools('web', 'Web', 'Search the web and read pages.'),
    tools('desktop', 'Desktop', 'Screenshots, clicks, typing, opening apps and links (each still follows Access).'),
    tools('planner', 'Planner', 'Your to-dos, reminders, alarms and timers.'),
    tools('memory', 'Memory', 'Remembering things about you between sessions.'),
    tools('avatar', 'Her body', 'Moving herself: feelings, waving, hiding, switching modes.'),
  );

  // The list of connectors.
  const list = h('div', {});
  const paint = () => {
    const servers = s().mcpServers;
    list.replaceChildren(
      ...(servers.length
        ? servers.map((m) => {
            const on = h('input', { type: 'checkbox', checked: m.enabled });
            on.addEventListener('change', () => void c.save({ mcpServers: s().mcpServers.map((x) => (x.id === m.id ? { ...x, enabled: on.checked } : x)) }));
            const sw = h('label', { className: 'switch', title: 'On / off' }, on, h('span'));
            const pol = h('select', {}, ...POLICIES.map(([v, l]) => h('option', { value: v, textContent: l })));
            pol.value = m.policy;
            pol.title = 'When she uses it';
            pol.addEventListener('change', () => void c.save({ mcpServers: s().mcpServers.map((x) => (x.id === m.id ? { ...x, policy: pol.value as Policy } : x)) }));
            const edit = Object.assign(h('button', { type: 'button', textContent: 'Edit' }), { onclick: () => openForm(m) });
            const del = h('button', { type: 'button', className: 'danger', textContent: 'Remove' });
            del.addEventListener('click', async () => {
              if (!del.dataset.armed) {
                del.dataset.armed = '1';
                del.textContent = 'Sure?';
                return;
              }
              await setSecret(`mcp:${m.id}`, null);
              await c.save({ mcpServers: s().mcpServers.filter((x) => x.id !== m.id) });
            });
            const what = m.kind === 'stdio' ? `${m.command} ${joinArgs(m.args)}` : `${m.kind.toUpperCase()} ${m.url}`;
            return c.row(m.name, what, h('div', { className: 'row-control' }, pol, edit, del, sw));
          })
        : [h('div', { className: 'empty', textContent: 'No connectors yet. Add one to give her more tools (files, a browser, GitHub, your own MCP servers).' })]),
    );
  };
  c.refreshers.push(paint);

  // Add / edit form.
  const form = h('section', { className: 'form' });
  form.hidden = true;
  let editing: McpServer | null = null;
  const fName = h('input', { type: 'text', placeholder: 'Name, e.g. Files' });
  let kind: McpServer['kind'] = 'stdio';
  const kindBox = h('div', { className: 'segmented' });
  const fCommand = h('input', { type: 'text', placeholder: 'npx -y @modelcontextprotocol/server-filesystem ~', className: 'wide' });
  const fUrl = h('input', { type: 'text', placeholder: 'https://…/mcp', className: 'wide' });
  const fSecret = h('textarea', { rows: 3, placeholder: 'API_KEY=…  (one per line)', className: 'wide' });
  const secretHint = h('div', { className: 'row-hint' });
  const commandRow = c.row('Command', 'The program and its arguments.', fCommand);
  const urlRow = c.row('URL', 'The server address.', fUrl);
  const secretRow = h('div', { className: 'row column' }, h('div', { className: 'row-text' }, h('div', { className: 'row-label', textContent: 'Secrets' }), secretHint), fSecret);
  const paintKind = () => {
    kindBox.replaceChildren(
      ...(
        [
          ['stdio', 'Command'],
          ['http', 'HTTP'],
          ['sse', 'SSE'],
        ] as const
      ).map(([v, l]) => {
        const b = h('button', { type: 'button', textContent: l });
        b.setAttribute('aria-pressed', String(kind === v));
        b.addEventListener('click', () => {
          kind = v;
          paintKind();
        });
        return b;
      }),
    );
    commandRow.hidden = kind !== 'stdio';
    urlRow.hidden = kind === 'stdio';
    fSecret.placeholder = kind === 'stdio' ? 'API_KEY=…   (environment variables, one per line)' : 'Authorization: Bearer …   (headers, one per line)';
  };
  const save = h('button', { type: 'button', className: 'primary', textContent: 'Save connector' });
  const cancel = Object.assign(h('button', { type: 'button', textContent: 'Cancel' }), { onclick: () => (form.hidden = true) });
  const openForm = async (m: McpServer | null, preset?: (typeof PRESETS)[number]) => {
    editing = m;
    const base = m ?? (preset?.server as McpServer | undefined);
    fName.value = base?.name ?? '';
    kind = base?.kind ?? 'stdio';
    fCommand.value = base?.kind === 'stdio' || !base ? [base?.command ?? '', joinArgs(base?.args ?? [])].join(' ').trim() : '';
    fUrl.value = base?.url ?? '';
    fSecret.value = '';
    const names = m ? await secretNames(`mcp:${m.id}`) : [];
    secretHint.textContent = names.length
      ? `Set: ${names.join(', ')}. Leave empty to keep them; type new lines to replace them all.`
      : preset?.secretHint
        ? `Needs: ${preset.secretHint}`
        : 'Tokens and keys it needs. Kept only on this computer, never shown again.';
    paintKind();
    form.hidden = false;
    fName.focus();
  };
  save.addEventListener('click', async () => {
    const name = fName.value.trim();
    if (!name) return c.setStatus('Give the connector a name.', true);
    const [command, ...args] = splitArgs(fCommand.value.trim());
    if (kind === 'stdio' && !command) return c.setStatus('Enter the command that starts it.', true);
    if (kind !== 'stdio' && !/^https?:\/\//.test(fUrl.value.trim())) return c.setStatus('Enter its URL (http… or https…).', true);
    const taken = s().mcpServers.map((x) => x.id);
    const id = editing?.id ?? newConnectorId(name, taken);
    const server: McpServer = {
      id,
      name,
      enabled: editing?.enabled ?? true,
      kind,
      command: kind === 'stdio' ? command : '',
      args: kind === 'stdio' ? args : [],
      url: kind === 'stdio' ? '' : fUrl.value.trim(),
      policy: editing?.policy ?? 'ask',
    };
    if (fSecret.value.trim()) {
      const pairs = kind === 'stdio' ? { env: parsePairs(fSecret.value, '='), headers: {} } : { env: {}, headers: parsePairs(fSecret.value, ':') };
      await setSecret(`mcp:${id}`, JSON.stringify(pairs));
    }
    const servers = editing ? s().mcpServers.map((x) => (x.id === id ? server : x)) : [...s().mcpServers, server];
    await c.save({ mcpServers: servers });
    form.hidden = true;
    c.setStatus(`Saved ${name}. Her session restarts with it.`);
  });
  form.append(
    h('h2', { textContent: 'Connector' }),
    c.row('Name', null, fName),
    c.row('Type', 'A command on this computer, or a server at a URL.', kindBox),
    commandRow,
    urlRow,
    secretRow,
    h('div', { className: 'form-actions' }, cancel, save),
  );
  const add = Object.assign(h('button', { type: 'button', className: 'primary', textContent: 'Add connector…' }), { onclick: () => void openForm(null) });
  const presets = h(
    'div',
    { className: 'chips' },
    ...PRESETS.map((p) => Object.assign(h('button', { type: 'button', className: 'chip', textContent: `+ ${p.label}` }), { onclick: () => void openForm(null, p) })),
  );
  return [
    builtins,
    h(
      'section',
      {},
      h('h2', { textContent: 'Connectors (MCP)' }),
      h('p', { className: 'section-hint', textContent: 'MCP servers give her more tools. Each one asks before she uses it unless you set it to Allow.' }),
      list,
      h('div', { className: 'add-row' }, add, presets),
    ),
    form,
  ];
}
function newConnectorId(name: string, taken: string[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'connector';
  let id = base;
  for (let i = 2; taken.includes(id); i++) id = `${base}-${i}`;
  return id;
}

// ---- Memory -------------------------------------------------------------------------------
interface Fact {
  id: string;
  text: string;
  at: number;
}
export function memoryPage(c: Ctx): HTMLElement[] {
  const { h } = c;
  const list = h('div', { className: 'facts' });
  const count = h('span', { className: 'pill' });
  const load = async (): Promise<Fact[]> => (inTauri ? invoke<Fact[]>('get_memory') : []);
  const store = async (facts: Fact[]) => {
    if (inTauri) await invoke('save_memory', { facts });
  };
  const paint = async () => {
    const facts = await load();
    count.textContent = `${facts.length} ${facts.length === 1 ? 'thing' : 'things'}`;
    list.replaceChildren(
      ...(facts.length
        ? facts
            .slice()
            .reverse()
            .map((f) => {
              const input = h('input', { type: 'text', value: f.text, className: 'wide' });
              input.addEventListener('change', async () => {
                const all = await load();
                await store(all.map((x) => (x.id === f.id ? { ...x, text: input.value.trim() } : x)));
                c.setStatus('Saved.');
                void paint();
              });
              const del = Object.assign(h('button', { type: 'button', className: 'danger', textContent: 'Forget' }), {
                onclick: async () => {
                  await store((await load()).filter((x) => x.id !== f.id));
                  void paint();
                },
              });
              const when = f.at ? new Date(f.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
              return h('div', { className: 'fact' }, input, h('span', { className: 'fact-date', textContent: when }), del);
            })
        : [h('div', { className: 'empty', textContent: 'She does not remember anything about you yet. She learns as you talk, or add something here.' })]),
    );
  };
  const addInput = h('input', { type: 'text', placeholder: 'Something she should know, e.g. “My name is Paris and I study IoT.”', className: 'wide' });
  const addBtn = Object.assign(h('button', { type: 'button', className: 'primary', textContent: 'Add' }), {
    onclick: async () => {
      const text = addInput.value.trim();
      if (!text) return;
      await store([...(await load()), { id: `m${Date.now().toString(36)}`, text, at: Date.now() }]);
      addInput.value = '';
      void paint();
    },
  });
  addInput.addEventListener('keydown', (e) => e.key === 'Enter' && addBtn.click());
  const wipe = h('button', { type: 'button', className: 'danger', textContent: 'Forget everything' });
  wipe.addEventListener('click', async () => {
    if (!wipe.dataset.armed) {
      wipe.dataset.armed = '1';
      wipe.textContent = 'Really forget everything?';
      return;
    }
    await store([]);
    wipe.dataset.armed = '';
    wipe.textContent = 'Forget everything';
    void paint();
  });
  void paint();
  window.addEventListener('focus', () => void paint());
  return [
    h(
      'section',
      {},
      h('div', { className: 'section-head' }, h('h2', { textContent: 'What she remembers about you' }), count),
      h('p', { className: 'section-hint', textContent: 'She keeps these between sessions and reads them at the start of each one. Edit a line to correct it.' }),
      h('div', { className: 'add-row' }, addInput, addBtn),
      list,
      h('div', { className: 'form-actions' }, wipe),
    ),
  ];
}

// ---- Access -------------------------------------------------------------------------------
export function accessPage(c: Ctx): HTMLElement[] {
  const s = () => c.settings();
  const rule = (k: keyof Settings['access'], label: string, hint: string) =>
    c.segmented<Policy>(label, hint, POLICIES, () => s().access[k], (v) => void c.save({ access: { ...s().access, [k]: v } }));
  return [
    c.h(
      'section',
      {},
      c.h('h2', { textContent: 'What she may do' }),
      c.h('p', { className: 'section-hint', textContent: 'Ask shows a card each time (Allow once / this session / Deny). Reading files and her own planner, memory and body never ask.' }),
      rule('commands', 'Run commands', 'Shell commands in your workspace folder. Allow only if you trust what she runs.'),
      rule('edits', 'Edit files', 'Create and change files.'),
      rule('web', 'Use the web', 'Search and read web pages.'),
      rule('screen', 'See the screen', 'Take screenshots.'),
      c.toggle(
        'Desktop control',
        'Click, type, press keys, open apps and links on your desktop. Off = never, whatever the rule below says.',
        () => s().desktopControl,
        (v) => void c.save({ desktopControl: v }),
      ),
      rule('desktop', 'Control the desktop', 'When desktop control is on.'),
    ),
    c.h(
      'section',
      {},
      c.h('h2', { textContent: 'Connectors' }),
      c.h('p', { className: 'section-hint', textContent: 'Each connector has its own rule in Connectors.' }),
      c.row('Connectors', null, Object.assign(c.h('button', { type: 'button', textContent: 'Open Connectors' }), { onclick: () => c.go('connectors') })),
    ),
  ];
}

// ---- About --------------------------------------------------------------------------------
export function aboutPage(c: Ctx): HTMLElement[] {
  const { h } = c;
  return [
    h(
      'section',
      {},
      h('h2', { textContent: 'Eyecandy' }),
      h('p', {
        className: 'section-hint',
        textContent:
          'A desktop companion: an animated character on your desktop, with a mind that can chat, code and help (Claude Code by default). Right-click her or press M for her menu, T to talk, H to hide at the edge, J to hop onto a window. Scroll over her to resize.',
      }),
      c.row('Setup', 'The first-run walkthrough.', Object.assign(h('button', { type: 'button', textContent: 'Run setup…' }), { onclick: () => void openSetup('new') })),
      c.row('Quit', 'Close Eyecandy (her window, chat and planner).', Object.assign(h('button', { type: 'button', className: 'danger', textContent: 'Quit Eyecandy' }), { onclick: () => void shell.quit() })),
    ),
  ];
}
