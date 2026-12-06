// Thin layer over Tauri so the renderer also runs in a plain browser (`pnpm dev:web`).
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';

export const inTauri = '__TAURI_INTERNALS__' in window;

/** Cursor position relative to this window's top-left, in CSS pixels. May lie outside the window. */
export type CursorPos = { x: number; y: number };

/** Global cursor feed: from the Rust shell in Tauri, from mousemove in a browser. */
export function onCursor(cb: (pos: CursorPos) => void): void {
  if (inTauri) {
    void listen<CursorPos>('cursor', (e) => cb(e.payload));
  } else {
    window.addEventListener('mousemove', (e) => cb({ x: e.clientX, y: e.clientY }));
  }
}

/** Window moves (physical px), used to swing the avatar while dragged. */
export function onWindowMoved(cb: (x: number, y: number) => void): void {
  if (inTauri) void getCurrentWindow().onMoved(({ payload }) => cb(payload.x, payload.y));
}

/** Hands the window to the OS for moving; true if that happened. */
export function startWindowDrag(): boolean {
  if (!inTauri) return false;
  void getCurrentWindow().startDragging();
  return true;
}

export const shell = {
  openSettings: () => (inTauri ? invoke('open_settings') : Promise.resolve()),
  quit: () => (inTauri ? invoke('quit_app') : Promise.resolve()),
  hide: () => (inTauri ? invoke('hide_avatar') : Promise.resolve()),
  openPlanner: (tab?: 'todo' | 'reminders' | 'timer') => (inTauri ? invoke('open_planner', { tab }) : Promise.resolve()),
  notify: (title: string, body: string) => (inTauri ? invoke('notify', { title, body }) : Promise.resolve()),
  readModel: (file: string) => invoke<ArrayBuffer>('read_model', { file }),
  /** Moves the window so the seat point (window CSS px) rests on a window top or the screen bottom. */
  perch: (seatX: number, seatY: number, mode: 'near' | 'below') =>
    inTauri ? invoke<boolean>('perch', { seatX, seatY, mode }) : Promise.resolve(false),
  unperch: () => (inTauri ? invoke('unperch') : Promise.resolve()),
  /** Window rect + monitor rect in layout px (null outside Tauri or if unknown). */
  geometry: () =>
    inTauri
      ? invoke<{ x: number; y: number; w: number; h: number; monX: number; monY: number; monW: number; monH: number } | null>('avatar_geometry')
      : Promise.resolve(null),
  moveTo: (x: number, y: number) => (inTauri ? invoke('avatar_move_to', { x, y }) : Promise.resolve()),
  emit: (event: string, payload?: unknown) => (inTauri ? emit(event, payload) : Promise.resolve()),
  listen: <T>(event: string, cb: (payload: T) => void) => {
    if (inTauri) void listen<T>(event, (e) => cb(e.payload));
  },
};

/** Stop WebKit's own context menu (Reload, Inspect...) everywhere except text fields. */
export function suppressNativeContextMenu(): void {
  window.addEventListener('contextmenu', (e) => {
    const t = e.target as HTMLElement;
    if (!t.closest('input, textarea')) e.preventDefault();
  });
}
