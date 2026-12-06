import '../settings/settings.css';
import './planner.css';
import { listen } from '@tauri-apps/api/event';
import { inTauri, suppressNativeContextMenu } from '../bridge';
import {
  addReminder,
  addTodo,
  editPlanner,
  formatWhen,
  getPlanner,
  onPlannerChanged,
  type Planner,
  type ReminderKind,
} from '../shared/planner';

suppressNativeContextMenu();
type Tab = 'todo' | 'reminders' | 'timer';
const app = document.querySelector<HTMLElement>('#app')!;
let planner: Planner = { todos: [], reminders: [] };
let tab: Tab = (new URLSearchParams(location.search).get('tab') as Tab) || 'todo';

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  Object.assign(el, props);
  el.append(...kids);
  return el;
}

const tabs = h('nav', { className: 'tabs' });
const body = h('section', { className: 'tab-body' });

function render() {
  tabs.replaceChildren(
    ...(['todo', 'reminders', 'timer'] as Tab[]).map((t) => {
      const b = h('button', { type: 'button', textContent: t === 'todo' ? 'To-do' : t === 'reminders' ? 'Reminders' : 'Timer' });
      b.setAttribute('aria-pressed', String(t === tab));
      b.addEventListener('click', () => {
        tab = t;
        render();
      });
      return b;
    }),
  );
  body.replaceChildren(tab === 'todo' ? todoView() : tab === 'reminders' ? remindersView() : timerView());
}

function todoView(): HTMLElement {
  const input = h('input', { type: 'text', placeholder: 'Add a to-do…', maxLength: 200 });
  const form = h('form', { className: 'add' }, input, h('button', { type: 'submit', className: 'primary', textContent: 'Add' }));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    void editPlanner((p) => addTodo(p, text));
  });
  const open = planner.todos.filter((t) => !t.done);
  const done = planner.todos.filter((t) => t.done);
  const list = h('ul', { className: 'items' });
  for (const t of [...open, ...done]) {
    const box = h('input', { type: 'checkbox', checked: t.done });
    box.setAttribute('aria-label', `Done: ${t.text}`);
    box.addEventListener('change', () => void editPlanner((p) => p.todos.forEach((x) => x.id === t.id && (x.done = box.checked))));
    const del = h('button', { type: 'button', className: 'icon danger', textContent: '✕', title: 'Delete' });
    del.addEventListener('click', () => void editPlanner((p) => (p.todos = p.todos.filter((x) => x.id !== t.id))));
    list.append(h('li', { className: t.done ? 'done' : '' }, h('label', {}, box, h('span', { textContent: t.text })), del));
  }
  const clear = h('button', { type: 'button', textContent: `Clear ${done.length} done`, disabled: done.length === 0 });
  clear.addEventListener('click', () => void editPlanner((p) => (p.todos = p.todos.filter((x) => !x.done))));
  return h('div', {}, form, open.length + done.length ? list : h('p', { className: 'empty', textContent: 'Nothing to do. Add something above, or ask her in chat.' }), h('div', { className: 'foot' }, clear));
}

function remindersView(): HTMLElement {
  const text = h('input', { type: 'text', placeholder: 'What should she remind you of?', maxLength: 200 });
  const when = h('input', { type: 'datetime-local' });
  const soon = new Date(Date.now() + 30 * 60_000);
  soon.setSeconds(0, 0);
  when.value = new Date(soon.getTime() - soon.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const kind = h('select', {}, h('option', { value: 'reminder', textContent: 'Reminder' }), h('option', { value: 'alarm', textContent: 'Alarm (rings)' }));
  const form = h('form', { className: 'add stack' }, text, h('div', { className: 'row-inline' }, when, kind, h('button', { type: 'submit', className: 'primary', textContent: 'Add' })));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const at = new Date(when.value).getTime();
    if (!Number.isFinite(at)) return;
    void editPlanner((p) => addReminder(p, text.value, at, kind.value as ReminderKind));
    text.value = '';
  });
  const upcoming = planner.reminders.filter((r) => !r.done).sort((a, b) => a.at - b.at);
  const past = planner.reminders.filter((r) => r.done).sort((a, b) => b.at - a.at).slice(0, 10);
  const item = (r: (typeof planner.reminders)[number]) => {
    const del = h('button', { type: 'button', className: 'icon danger', textContent: '✕', title: 'Delete' });
    del.addEventListener('click', () => void editPlanner((p) => (p.reminders = p.reminders.filter((x) => x.id !== r.id))));
    return h(
      'li',
      { className: r.done ? 'done' : '' },
      h('span', { className: `when kind-${r.kind}`, textContent: formatWhen(r.at) }),
      h('span', { className: 'what', textContent: r.text }),
      del,
    );
  };
  return h(
    'div',
    {},
    form,
    upcoming.length ? h('ul', { className: 'items' }, ...upcoming.map(item)) : h('p', { className: 'empty', textContent: 'No reminders coming up.' }),
    past.length ? h('div', {}, h('h3', { textContent: 'Earlier' }), h('ul', { className: 'items' }, ...past.map(item))) : '',
  );
}

function timerView(): HTMLElement {
  const label = h('input', { type: 'text', placeholder: 'Label (optional), e.g. Tea', maxLength: 80 });
  const start = (minutes: number) => {
    if (!(minutes > 0)) return;
    void editPlanner((p) => addReminder(p, label.value || `${minutes} min timer`, Date.now() + minutes * 60_000, 'timer'));
    label.value = '';
  };
  const presets = h('div', { className: 'presets' }, ...[1, 5, 10, 15, 25, 45, 60].map((m) => {
    const b = h('button', { type: 'button', textContent: `${m} min` });
    b.addEventListener('click', () => start(m));
    return b;
  }));
  const custom = h('input', { type: 'number', min: 1, max: 1440, placeholder: 'min' });
  const go = h('button', { type: 'button', className: 'primary', textContent: 'Start' });
  go.addEventListener('click', () => start(Number(custom.value)));
  const running = planner.reminders.filter((r) => r.kind === 'timer' && !r.done).sort((a, b) => a.at - b.at);
  const list = h('ul', { className: 'items timers' });
  for (const r of running) {
    const left = h('span', { className: 'when' });
    const tick = () => {
      const s = Math.max(0, Math.round((r.at - Date.now()) / 1000));
      left.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };
    tick();
    const iv = setInterval(() => (document.contains(left) ? tick() : clearInterval(iv)), 1000);
    const del = h('button', { type: 'button', className: 'icon danger', textContent: '✕', title: 'Cancel' });
    del.addEventListener('click', () => void editPlanner((p) => (p.reminders = p.reminders.filter((x) => x.id !== r.id))));
    list.append(h('li', {}, left, h('span', { className: 'what', textContent: r.text }), del));
  }
  return h('div', {}, label, presets, h('div', { className: 'row-inline' }, custom, go), running.length ? list : h('p', { className: 'empty', textContent: 'No timers running.' }));
}

async function main() {
  planner = await getPlanner();
  app.append(
    h('header', {}, h('img', { src: '/icon.png', alt: '' }), h('div', {}, h('h1', { textContent: 'Planner' }), h('p', { textContent: 'To-dos, reminders and timers. She tells you when something is due.' }))),
    tabs,
    body,
  );
  render();
  onPlannerChanged((p) => {
    planner = p;
    if (!(document.activeElement instanceof HTMLInputElement)) render();
    else render();
  });
  if (inTauri) void listen<string>('planner-tab', (e) => {
    tab = e.payload as Tab;
    render();
  });
}
void main();
