// To-dos and reminders (alarms, timers). Stored by the shell in planner.json;
// every window hears `planner-changed`. The avatar window fires due reminders.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { inTauri } from '../bridge';

export interface Todo {
  id: string;
  text: string;
  done: boolean;
  created: number;
}

export type ReminderKind = 'reminder' | 'alarm' | 'timer';

export interface Reminder {
  id: string;
  text: string;
  /** Epoch milliseconds. */
  at: number;
  kind: ReminderKind;
  /** Already fired (kept for the history list). */
  done: boolean;
}

/**
 * When a routine runs: every day (or on some weekdays) at a time, every N minutes, or
 * once at a moment. Days: 0 = Sunday .. 6 = Saturday; empty = every day.
 */
export type JobSchedule =
  | { kind: 'daily'; time: string; days: number[] }
  | { kind: 'every'; minutes: number }
  | { kind: 'once'; at: number };

/**
 * A routine (scheduled job, like cron): at its time the assistant runs `prompt` in a
 * session of its own (it cannot ask for permissions then, so anything that would ask
 * is refused), and she tells you the result.
 */
export interface Job {
  id: string;
  name: string;
  prompt: string;
  schedule: JobSchedule;
  enabled: boolean;
  created: number;
  /** Epoch ms of the next run (null = nothing scheduled). */
  nextRun: number | null;
  lastRun?: number;
  lastOk?: boolean;
  /** Her short report of the last run. */
  lastResult?: string;
  /** Read the result aloud (with voice on). */
  speak?: boolean;
}

export interface Planner {
  todos: Todo[];
  reminders: Reminder[];
  jobs: Job[];
}

let local: Planner = { todos: [], reminders: [], jobs: [] };
const subs = new Set<(p: Planner) => void>();

export const uid = () => Math.random().toString(36).slice(2, 10);

function normalize(raw: unknown): Planner {
  const r = (raw ?? {}) as Partial<Planner>;
  return {
    todos: Array.isArray(r.todos) ? r.todos.filter((t) => t && typeof t.text === 'string') : [],
    reminders: Array.isArray(r.reminders) ? r.reminders.filter((t) => t && typeof t.text === 'string' && typeof t.at === 'number') : [],
    jobs: Array.isArray(r.jobs) ? r.jobs.filter((j) => j && typeof j.prompt === 'string' && j.schedule && typeof j.schedule.kind === 'string') : [],
  };
}

export async function getPlanner(): Promise<Planner> {
  return inTauri ? normalize(await invoke('get_planner')) : structuredClone(local);
}

export async function savePlanner(p: Planner): Promise<void> {
  if (inTauri) await invoke('save_planner', { planner: p });
  else {
    local = structuredClone(p);
    subs.forEach((cb) => cb(local));
  }
}

export function onPlannerChanged(cb: (p: Planner) => void): void {
  if (inTauri) void listen('planner-changed', (e) => cb(normalize(e.payload)));
  else subs.add(cb);
}

/** Read-modify-write helper. */
export async function editPlanner(change: (p: Planner) => void): Promise<Planner> {
  const p = await getPlanner();
  change(p);
  await savePlanner(p);
  return p;
}

export function addTodo(p: Planner, text: string): Todo {
  const t: Todo = { id: uid(), text: text.trim(), done: false, created: Date.now() };
  p.todos.push(t);
  return t;
}

export function addReminder(p: Planner, text: string, at: number, kind: ReminderKind): Reminder {
  const r: Reminder = { id: uid(), text: text.trim() || (kind === 'timer' ? 'Timer' : 'Reminder'), at, kind, done: false };
  p.reminders.push(r);
  return r;
}

export function formatWhen(at: number): string {
  const d = new Date(at);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return sameDay ? time : `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}

// ---- routines (scheduled jobs) ----------------------------------------------------------------
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAYS = [1, 2, 3, 4, 5];

/** The first run strictly after `after` (epoch ms), or null when there is none. */
export function nextRun(s: JobSchedule, after: number): number | null {
  if (s.kind === 'once') return s.at > after ? s.at : null;
  if (s.kind === 'every') {
    const m = Math.max(5, Math.round(s.minutes));
    return after + m * 60_000;
  }
  const [hh, mm] = s.time.split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  const d = new Date(after);
  for (let i = 0; i < 8; i++) {
    const c = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, hh, mm, 0, 0);
    if (c.getTime() <= after) continue;
    if (s.days.length && !s.days.includes(c.getDay())) continue;
    return c.getTime();
  }
  return null;
}

/** "Every day at 09:00", "Weekdays at 18:30", "Every 2 h", "Once, Tue 10 Dec 14:00". */
export function describeSchedule(s: JobSchedule): string {
  if (s.kind === 'once') return `Once, ${formatWhen(s.at)}`;
  if (s.kind === 'every') return s.minutes % 60 === 0 ? `Every ${s.minutes / 60 === 1 ? 'hour' : `${s.minutes / 60} h`}` : `Every ${s.minutes} min`;
  const days = [...s.days].sort();
  const when =
    !days.length || days.length === 7
      ? 'Every day'
      : days.join() === WEEKDAYS.join()
        ? 'Weekdays'
        : days.join() === '0,6'
          ? 'Weekends'
          : days.map((d) => DAY_NAMES[d]).join(', ');
  return `${when} at ${s.time}`;
}

export function addJob(p: Planner, name: string, prompt: string, schedule: JobSchedule, speak = false): Job {
  const j: Job = {
    id: uid(),
    name: name.trim().slice(0, 80) || prompt.trim().slice(0, 40),
    prompt: prompt.trim().slice(0, 2000),
    schedule,
    enabled: true,
    created: Date.now(),
    nextRun: nextRun(schedule, Date.now()),
    speak,
  };
  p.jobs.push(j);
  return j;
}

/**
 * Reads a schedule written by a person or the assistant: "daily 09:00", "weekdays 18:30",
 * "mon,wed,fri 07:15", "every 30m", "every 2h", "once 2026-12-10T09:00", or a cron line
 * "M H * * DOW" (minute and hour numbers; DOW * or a list / range of 0-6).
 */
export function parseSchedule(text: string): JobSchedule | null {
  const t = text.trim().toLowerCase();
  let m = /^every\s+(\d+)\s*(m|min|mins|minutes?|h|hr|hrs|hours?)$/.exec(t);
  if (m) {
    const n = Number(m[1]) * (m[2].startsWith('h') ? 60 : 1);
    return n >= 5 ? { kind: 'every', minutes: n } : null;
  }
  m = /^once\s+(.+)$/.exec(t);
  if (m) {
    const at = new Date(m[1].trim().replace(' ', 'T')).getTime();
    return Number.isFinite(at) ? { kind: 'once', at } : null;
  }
  const time = (s: string) => (/^([01]?\d|2[0-3]):[0-5]\d$/.test(s) ? s.padStart(5, '0') : null);
  m = /^(daily|every day|weekdays|weekends|[a-z, ]+?)\s+(?:at\s+)?(\d{1,2}:\d{2})$/.exec(t);
  if (m && time(m[2])) {
    const word = m[1].trim();
    const names = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    let days: number[] | null = null;
    if (word === 'daily' || word === 'every day') days = [];
    else if (word === 'weekdays') days = WEEKDAYS;
    else if (word === 'weekends') days = [0, 6];
    else {
      const parts = word.split(/[ ,]+/).filter(Boolean).map((w) => names.indexOf(w.slice(0, 3)));
      if (parts.length && parts.every((i) => i >= 0)) days = [...new Set(parts)];
    }
    if (days) return { kind: 'daily', time: time(m[2])!, days };
  }
  // Cron: minute hour day-of-month month day-of-week (only "*" for day and month).
  const c = t.split(/\s+/);
  if (c.length === 5 && c[2] === '*' && c[3] === '*') {
    const min = Number(c[0]);
    const hour = Number(c[1]);
    if (c[1] === '*' && /^\*\/\d+$/.test(c[0])) return { kind: 'every', minutes: Math.max(5, Number(c[0].slice(2))) };
    if (c[0] === '0' && /^\*\/\d+$/.test(c[1])) return { kind: 'every', minutes: 60 * Number(c[1].slice(2)) };
    if (Number.isInteger(min) && Number.isInteger(hour) && min >= 0 && min < 60 && hour >= 0 && hour < 24) {
      const days: number[] = [];
      if (c[4] !== '*') {
        for (const part of c[4].split(',')) {
          const r = /^(\d)(?:-(\d))?$/.exec(part);
          if (!r) return null;
          for (let d = Number(r[1]); d <= Number(r[2] ?? r[1]); d++) days.push(d % 7);
        }
      }
      return { kind: 'daily', time: `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`, days: [...new Set(days)] };
    }
  }
  return null;
}
