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

export interface Planner {
  todos: Todo[];
  reminders: Reminder[];
}

let local: Planner = { todos: [], reminders: [] };
const subs = new Set<(p: Planner) => void>();

export const uid = () => Math.random().toString(36).slice(2, 10);

function normalize(raw: unknown): Planner {
  const r = (raw ?? {}) as Partial<Planner>;
  return {
    todos: Array.isArray(r.todos) ? r.todos.filter((t) => t && typeof t.text === 'string') : [],
    reminders: Array.isArray(r.reminders) ? r.reminders.filter((t) => t && typeof t.text === 'string' && typeof t.at === 'number') : [],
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
