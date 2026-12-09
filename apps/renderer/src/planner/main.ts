import '../settings/settings.css';
import './planner.css';
import { emit, listen } from '@tauri-apps/api/event';
import { getSettings, onSettingsChanged } from '../shared/settings';
import { applyTheme } from '../shared/theme';
import { inTauri, suppressNativeContextMenu } from '../bridge';
import {
  addJob,
  describeSchedule,
  nextRun,
  type Job,
  type JobSchedule,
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
type Tab = 'todo' | 'reminders' | 'timer' | 'routines';
const app = document.querySelector<HTMLElement>('#app')!;
let planner: Planner = { todos: [], reminders: [], jobs: [] };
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
    ...(['todo', 'reminders', 'timer', 'routines'] as Tab[]).map((t) => {
      const b = h('button', { type: 'button', textContent: { todo: 'To-do', reminders: 'Reminders', timer: 'Timer', routines: 'Routines' }[t] });
      b.setAttribute('aria-pressed', String(t === tab));
      b.addEventListener('click', () => {
        tab = t;
        render();
      });
      return b;
    }),
  );
  body.replaceChildren(tab === 'todo' ? todoView() : tab === 'reminders' ? remindersView() : tab === 'routines' ? routinesView() : timerView());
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

// ---- routines (scheduled jobs) ------------------------------------------------------------------
// The form lives outside render() so a planner update (a routine finishing) never wipes what
// you are typing.
const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_TITLES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const rName = h('input', { type: 'text', placeholder: 'Name, e.g. Morning brief', maxLength: 80 });
const rPrompt = h('textarea', { rows: 3, placeholder: 'What should she do? e.g. “Look at my to-dos and reminders and give me a short plan for today.”', maxLength: 2000 });
const rKind = h('select', {}, h('option', { value: 'daily', textContent: 'At a time' }), h('option', { value: 'every', textContent: 'Every…' }), h('option', { value: 'once', textContent: 'Once' }));
const rTime = h('input', { type: 'time', value: '09:00' });
const rDays = new Set<number>([0, 1, 2, 3, 4, 5, 6]);
const rDayBtns = DAY_LETTERS.map((l, i) => {
  const b = h('button', { type: 'button', className: 'day', textContent: l, title: DAY_TITLES[i] });
  b.addEventListener('click', () => {
    if (rDays.has(i) && rDays.size > 1) rDays.delete(i);
    else rDays.add(i);
    syncForm();
  });
  return b;
});
const rEvery = h('input', { type: 'number', min: 5, max: 1440, value: '60' });
const rUnit = h('select', {}, h('option', { value: '1', textContent: 'minutes' }), h('option', { value: '60', textContent: 'hours', selected: true }));
rEvery.value = '2';
const rOnce = h('input', { type: 'datetime-local' });
const rSpeak = h('input', { type: 'checkbox' });
const rHint = h('span', { className: 'next-hint' });
const rWhenDaily = h('div', { className: 'row-inline' }, rTime, h('div', { className: 'days' }, ...rDayBtns));
const rWhenEvery = h('div', { className: 'row-inline' }, h('span', { textContent: 'Every' }), rEvery, rUnit);
const rWhenOnce = h('div', { className: 'row-inline' }, rOnce);
const rForm = h(
  'form',
  { className: 'add stack routine-form' },
  rName,
  rPrompt,
  h('div', { className: 'row-inline' }, rKind, rHint),
  rWhenDaily,
  rWhenEvery,
  rWhenOnce,
  h('div', { className: 'row-inline spread' }, h('label', { className: 'check' }, rSpeak, h('span', { textContent: 'Read the result aloud (voice on)' })), h('button', { type: 'submit', className: 'primary', textContent: 'Add routine' })),
);
function formSchedule(): JobSchedule | null {
  if (rKind.value === 'every') {
    const minutes = Math.round(Number(rEvery.value) * Number(rUnit.value));
    return minutes >= 5 ? { kind: 'every', minutes } : null;
  }
  if (rKind.value === 'once') {
    const at = new Date(rOnce.value).getTime();
    return Number.isFinite(at) ? { kind: 'once', at } : null;
  }
  return /^\d{2}:\d{2}$/.test(rTime.value) ? { kind: 'daily', time: rTime.value, days: rDays.size === 7 ? [] : [...rDays].sort() } : null;
}
function syncForm() {
  rWhenDaily.hidden = rKind.value !== 'daily';
  rWhenEvery.hidden = rKind.value !== 'every';
  rWhenOnce.hidden = rKind.value !== 'once';
  rDayBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(rDays.has(i))));
  const s = formSchedule();
  const next = s && nextRun(s, Date.now());
  rHint.textContent = s ? `${describeSchedule(s)}${next ? ` · first ${formatWhen(next)}` : ' · in the past'}` : '';
}
for (const el of [rKind, rTime, rEvery, rUnit, rOnce]) el.addEventListener('input', syncForm);
{
  const soon = new Date(Date.now() + 60 * 60_000);
  soon.setSeconds(0, 0);
  rOnce.value = new Date(soon.getTime() - soon.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
rForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const schedule = formSchedule();
  const prompt = rPrompt.value.trim();
  if (!schedule || !prompt) {
    rHint.textContent = !prompt ? 'Write what she should do.' : 'Pick when it runs.';
    return;
  }
  void editPlanner((p) => addJob(p, rName.value, prompt, schedule, rSpeak.checked));
  rName.value = '';
  rPrompt.value = '';
});
syncForm();

/** Ready-made routines that only need her own tools and the web (no permissions to ask). */
const TEMPLATES: Array<{ icon: string; name: string; prompt: string; schedule: JobSchedule }> = [
  { icon: '☀️', name: 'Morning brief', prompt: 'Give me a short morning brief: the date, my open to-dos and today’s reminders from the planner, and one line of encouragement.', schedule: { kind: 'daily', time: '09:00', days: [] } },
  { icon: '🌙', name: 'Evening wrap-up', prompt: 'Look at my to-dos: what is still open? Suggest the three most important ones for tomorrow, in one short message.', schedule: { kind: 'daily', time: '21:30', days: [] } },
  { icon: '📰', name: 'Tech news', prompt: 'Search the web for the three most important tech news stories of today and give me one line each, with the source.', schedule: { kind: 'daily', time: '13:00', days: [1, 2, 3, 4, 5] } },
  { icon: '💧', name: 'Water & stretch check', prompt: 'Say one short, varied line reminding me to drink water and stretch. Use the time of day.', schedule: { kind: 'every', minutes: 120 } },
];

function routinesView(): HTMLElement {
  const templates = h(
    'div',
    { className: 'templates' },
    ...TEMPLATES.map((t) => {
      const b = h('button', { type: 'button', className: 'template', title: t.prompt });
      b.append(h('span', { textContent: t.icon }), h('span', { textContent: t.name }), h('small', { textContent: describeSchedule(t.schedule) }));
      b.addEventListener('click', () => {
        rName.value = t.name;
        rPrompt.value = t.prompt;
        if (t.schedule.kind === 'daily') {
          rKind.value = 'daily';
          rTime.value = t.schedule.time;
          rDays.clear();
          (t.schedule.days.length ? t.schedule.days : [0, 1, 2, 3, 4, 5, 6]).forEach((d) => rDays.add(d));
        } else if (t.schedule.kind === 'every') {
          rKind.value = 'every';
          rEvery.value = String(t.schedule.minutes % 60 === 0 ? t.schedule.minutes / 60 : t.schedule.minutes);
          rUnit.value = t.schedule.minutes % 60 === 0 ? '60' : '1';
        }
        syncForm();
        rPrompt.focus();
      });
      return b;
    }),
  );
  const list = h('ul', { className: 'items routines' });
  for (const j of [...planner.jobs].sort((a, b) => (a.nextRun ?? Infinity) - (b.nextRun ?? Infinity))) list.append(routineItem(j));
  return h(
    'div',
    {},
    h('p', { className: 'intro', textContent: 'Routines are jobs she runs on a schedule, like cron: she does the task on her own and tells you the result. She can’t ask for permission then, so anything that would need your OK is skipped (allow it in Settings › Access if you trust it). You can also just tell her: “every weekday at 6 check…”.' }),
    templates,
    rForm,
    planner.jobs.length ? list : h('p', { className: 'empty', textContent: 'No routines yet. Start from an idea above, or write your own.' }),
  );
}

function routineItem(j: Job): HTMLElement {
  const on = h('input', { type: 'checkbox', checked: j.enabled, title: j.enabled ? 'On' : 'Paused' });
  on.setAttribute('aria-label', `${j.name} on`);
  on.addEventListener('change', () =>
    void editPlanner((p) => {
      const x = p.jobs.find((y) => y.id === j.id);
      if (!x) return;
      x.enabled = on.checked;
      // Turned back on: the next run counts from now (no burst of missed runs).
      if (on.checked) x.nextRun = nextRun(x.schedule, Date.now());
    }),
  );
  const run = h('button', { type: 'button', textContent: 'Run now', title: 'Run it now (its schedule stays)' });
  run.addEventListener('click', () => {
    run.disabled = true;
    run.textContent = 'Started';
    if (inTauri) void emit('routine-run', { id: j.id });
  });
  const del = h('button', { type: 'button', className: 'icon danger', textContent: '✕', title: 'Delete' });
  del.addEventListener('click', () => {
    if (confirm(`Delete the routine “${j.name}”?`)) void editPlanner((p) => (p.jobs = p.jobs.filter((x) => x.id !== j.id)));
  });
  const meta = [describeSchedule(j.schedule), j.enabled ? (j.nextRun ? `next ${formatWhen(j.nextRun)}` : 'nothing scheduled') : 'paused'].join(' · ');
  const last = j.lastRun
    ? h('details', { className: `last ${j.lastOk ? 'ok' : 'failed'}` }, h('summary', { textContent: `${j.lastOk ? '✓' : '⚠'} Last run ${formatWhen(j.lastRun)}` }), h('p', { textContent: j.lastResult || '(still running or no report)' }))
    : '';
  return h(
    'li',
    { className: `routine${j.enabled ? '' : ' paused'}` },
    h('label', { className: 'switch small' }, on, h('span')),
    h('div', { className: 'what' }, h('b', { textContent: j.name }), h('div', { className: 'meta', textContent: meta }), h('div', { className: 'prompt', textContent: j.prompt }), last),
    h('div', { className: 'routine-actions' }, run, del),
  );
}

async function main() {
  planner = await getPlanner();
  applyTheme((await getSettings()).theme);
  onSettingsChanged((s) => applyTheme(s.theme));
  app.append(
    h('header', {}, h('img', { src: '/icon.png', alt: '' }), h('div', {}, h('h1', { textContent: 'Planner' }), h('p', { textContent: 'To-dos, reminders, timers and routines. She tells you when something is due.' }))),
    tabs,
    body,
  );
  render();
  onPlannerChanged((p) => {
    planner = p;
    // Typing in the to-do / reminder inputs: those views are rebuilt, the routine form is not.
    render();
  });
  if (inTauri) void listen<string>('planner-tab', (e) => {
    tab = e.payload as Tab;
    render();
  });
}
void main();
