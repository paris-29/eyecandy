import type { Hit } from './avatar/hit';

/** What the pointer handling needs from the rest of the app (all optional to wire). */
export interface InteractionHooks {
  hitTest(x: number, y: number): Hit | null;
  headCircle(): { x: number; y: number; r: number } | null;
  reactionsEnabled(): boolean;
  dragLocked(): boolean;
  isHeld(): boolean;
  pat(at: { x: number; y: number }): void;
  poke(at: { x: number; y: number }): void;
  wave(): void;
  grab(hit: Hit): void;
  release(): void;
  /** Ask the OS to move the window; returns false outside Tauri. */
  startWindowDrag(): boolean;
  /** `rightButton`: opened by a right press, so a flick-and-release can pick an item. */
  openMenu(x: number, y: number, rightButton: boolean): void;
  closeMenu(): void;
}

const HOLD_MS = 220; // press this long without moving = pick her up
const DRAG_PX = 5;
const DBL_MS = 260; // a body click waits this long in case it is a double-click
const PET_PX = 160; // cursor travel over the head that counts as petting
const PET_WINDOW_MS = 1400;

/**
 * Pointer state machine on the canvas:
 * - click head → pat; click body → poke (3 quick pokes → annoyed); double-click → wave
 * - press and hold → picked up; press and drag → picked up and carried (OS window drag)
 * - stroking the head without clicking → petting
 * - right-click → menu
 */
export function setupInteraction(canvas: HTMLCanvasElement, hooks: InteractionHooks): void {
  let down: { x: number; y: number; hit: Hit; id: number } | null = null;
  let dragging = false;
  let holdTimer = 0;
  let pendingPoke = 0;
  let lastClickAt = 0;
  let pet: { dist: number; since: number; lx: number; ly: number } | null = null;

  const clearTimers = () => {
    window.clearTimeout(holdTimer);
    holdTimer = 0;
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    hooks.closeMenu();
    const hit = hooks.hitTest(e.clientX, e.clientY);
    if (!hit) return;
    down = { x: e.clientX, y: e.clientY, hit, id: e.pointerId };
    dragging = false;
    canvas.setPointerCapture(e.pointerId);
    if (!hooks.dragLocked()) {
      holdTimer = window.setTimeout(() => {
        if (down && !hooks.isHeld()) hooks.grab(down.hit);
      }, HOLD_MS);
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    // After an OS window drag, WebKit may never see the button release.
    if (!down && hooks.isHeld() && e.buttons === 0) hooks.release();

    if (down && e.buttons & 1) {
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (!dragging && moved > DRAG_PX && !hooks.dragLocked()) {
        dragging = true;
        clearTimers();
        if (!hooks.isHeld()) hooks.grab(down.hit);
        if (hooks.startWindowDrag()) down = null; // the OS owns the pointer now
      }
      return;
    }

    // Hover petting: enough cursor travel over the head within a short window.
    if (!hooks.reactionsEnabled() || hooks.isHeld()) return;
    const head = hooks.headCircle();
    const inside = head && Math.hypot(e.clientX - head.x, e.clientY - head.y) < head.r;
    const now = performance.now();
    if (!inside) {
      pet = null;
      return;
    }
    if (!pet || now - pet.since > PET_WINDOW_MS) pet = { dist: 0, since: now, lx: e.clientX, ly: e.clientY };
    pet.dist += Math.hypot(e.clientX - pet.lx, e.clientY - pet.ly);
    pet.lx = e.clientX;
    pet.ly = e.clientY;
    if (pet.dist > PET_PX) {
      hooks.pat({ x: e.clientX, y: e.clientY - 20 });
      pet = null;
    }
  });

  const finish = (e: PointerEvent) => {
    clearTimers();
    if (!down) {
      if (hooks.isHeld()) hooks.release();
      return;
    }
    const d = down;
    down = null;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    if (hooks.isHeld()) {
      hooks.release();
      return;
    }
    if (dragging || !hooks.reactionsEnabled() || e.type === 'pointercancel') return;

    const now = performance.now();
    const at = { x: d.x, y: d.y };
    if (now - lastClickAt < DBL_MS) {
      window.clearTimeout(pendingPoke);
      lastClickAt = 0;
      hooks.wave();
      return;
    }
    lastClickAt = now;
    if (d.hit.region === 'head') {
      hooks.pat(at);
    } else {
      pendingPoke = window.setTimeout(() => hooks.poke(at), DBL_MS);
    }
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    hooks.openMenu(e.clientX, e.clientY, (e as MouseEvent).buttons === 2 || e.button === 2);
  });
}
