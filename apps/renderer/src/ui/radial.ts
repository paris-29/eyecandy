// Radial menu: a ring of round buttons around the cursor.
// - Hover shows the item's name in the centre; a highlight arc on the ring points at it.
// - Submenus replace the ring; the centre goes back. Small rings sit on an arc at the top.
// - Hold-and-flick: press right, move toward an item, release to choose it.
// - Keyboard: 1–9 picks an item, ←/→ move, Enter chooses, Backspace goes back, Esc closes.

export interface RadialItem {
  label: string;
  /** SVG path data on a 24×24 grid (stroked), or `text` for a short word instead. */
  icon?: string;
  text?: string;
  /** Button tint (e.g. a character's colour). */
  color?: string;
  /** Shows the item as switched on. */
  active?: () => boolean;
  danger?: boolean;
  /** Needs a second click (Quit). */
  confirm?: boolean;
  /** Keep the menu open after the action (toggles). */
  stay?: boolean;
  action?: () => void;
  children?: () => RadialItem[];
}

export interface RadialTitle {
  text: string;
  color?: string;
}

export const ICONS = {
  wave: 'M8 13V5.5a1.5 1.5 0 013 0V11m0-6.5a1.5 1.5 0 013 0V11m0-5a1.5 1.5 0 013 0v7.5c0 4-2.7 7.5-6.5 7.5-2.6 0-4.3-1.4-5.5-3.5L4.3 14a1.6 1.6 0 012.6-1.8L8 13.5',
  couch: 'M5 11V8a2 2 0 012-2h10a2 2 0 012 2v3M3 12.5a1.8 1.8 0 013.6 0V15h10.8v-2.5a1.8 1.8 0 013.6 0V18H3zM5.5 18v2M18.5 18v2',
  table: 'M3 9h18M12 9v10M8 19h8M6 9c0-2.5 2.7-4 6-4s6 1.5 6 4',
  sit: 'M12 6.5a2 2 0 100-4 2 2 0 000 4zM12 8.5v6h-4v6M12 14.5h4l1 6M8 11l4-1 4 2',
  stand: 'M12 6.5a2 2 0 100-4 2 2 0 000 4zM12 8.5v6m0 0l-3 6m3-6l3 6M8 11.5l4-2 4 2',
  pose: 'M12 3l1.8 4.6L18.5 9l-4.7 1.4L12 15l-1.8-4.6L5.5 9l4.7-1.4zM18 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8zM6 16l.6 1.4 1.4.6-1.4.6L6 20l-.6-1.4L4 18l1.4-.6z',
  character: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4.5 20.5c1.2-3.6 4.1-5.5 7.5-5.5s6.3 1.9 7.5 5.5',
  lock: 'M7 11V8a5 5 0 0110 0v3M5.5 11h13v9h-13zM12 14.5v2',
  unlock: 'M7 11V8a5 5 0 019.6-1.9M5.5 11h13v9h-13zM12 14.5v2',
  settings:
    'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.6 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.6-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
  power: 'M12 3v8M7.2 6.2a8 8 0 109.6 0',
  heart: 'M12 20s-7-4.3-9-8.6C1.6 8.2 3.6 4.5 7 4.5c2 0 3.3 1.1 5 3 1.7-1.9 3-3 5-3 3.4 0 5.4 3.7 4 6.9C19 15.7 12 20 12 20z',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 4l-3 16',
  chat: 'M4 5h16v11H9l-4 4v-4H4z',
  hide: 'M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6zM4 4l16 16',
  planner: 'M8 4h8v3H8zM6 5.5H4.5V21h15V5.5H18M8 12l2 2 4-4M8 17h8',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  mic: 'M12 3a3 3 0 00-3 3v6a3 3 0 006 0V6a3 3 0 00-3-3zM5 11a7 7 0 0014 0M12 18v3',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2',
  close: 'M6 6l12 12M18 6L6 18',
  back: 'M15 5l-7 7 7 7',
};

const RADIUS = 86;
const BUTTON = 48;
const TRACK = 30; // width of the ring track behind the buttons
const MARGIN = RADIUS + BUTTON / 2 + 10;
const FLICK = 28; // px moved from the press before a right-button release picks an item
const SMALL_ARC = (55 * Math.PI) / 180; // spacing for rings of 3 items or fewer

const svgIcon = (path: string) =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;

/** Angle (radians, 0 = right, clockwise in screen space) of item i of n. */
function angleOf(i: number, n: number): number {
  if (n <= 3) return -Math.PI / 2 + (i - (n - 1) / 2) * SMALL_ARC;
  return -Math.PI / 2 + (i / n) * Math.PI * 2;
}

export function createRadial(root: HTMLElement, rootItems: () => RadialItem[], title: () => RadialTitle) {
  const el = document.createElement('div');
  el.className = 'radial';
  el.hidden = true;
  root.appendChild(el);

  // Ring track and highlight arc.
  const size = (RADIUS + TRACK) * 2;
  const NS = 'http://www.w3.org/2000/svg';
  const track = document.createElementNS(NS, 'svg');
  track.setAttribute('class', 'radial-track');
  track.setAttribute('width', String(size));
  track.setAttribute('height', String(size));
  track.setAttribute('viewBox', `${-size / 2} ${-size / 2} ${size} ${size}`);
  const ring = document.createElementNS(NS, 'circle');
  ring.setAttribute('r', String(RADIUS));
  ring.setAttribute('class', 'radial-ring');
  const arc = document.createElementNS(NS, 'path');
  arc.setAttribute('class', 'radial-arc');
  const half = Math.PI / 8;
  arc.setAttribute(
    'd',
    `M ${RADIUS * Math.cos(-half)} ${RADIUS * Math.sin(-half)} A ${RADIUS} ${RADIUS} 0 0 1 ${RADIUS * Math.cos(half)} ${RADIUS * Math.sin(half)}`,
  );
  track.append(ring, arc);

  const center = document.createElement('button');
  center.className = 'radial-center';
  const centerIcon = document.createElement('span');
  centerIcon.className = 'radial-center-icon';
  const label = document.createElement('span');
  label.className = 'radial-label';
  center.append(label, centerIcon);

  let stack: Array<() => RadialItem[]> = [];
  let items: RadialItem[] = [];
  let buttons: HTMLButtonElement[] = [];
  let armed: HTMLButtonElement | null = null;
  let focused = -1;
  /**
   * Where the right button went down. A flick is measured from here, not from the ring's
   * centre: near the window edge the ring is pushed inward, and a plain right click
   * (no movement) must never pick an item.
   */
  let origin = { x: 0, y: 0 };
  let rightHeld = false;
  let readyTimer = 0;

  const setLabel = (text: string) => (label.textContent = text);
  const resting = () => {
    const t = title();
    setLabel(stack.length > 1 ? 'Back' : t.text);
    el.style.setProperty('--title', t.color ?? '#ff7ab6');
    el.classList.remove('pointing');
  };
  const point = (i: number) => {
    const deg = (angleOf(i, items.length) * 180) / Math.PI;
    arc.style.transform = `rotate(${deg}deg)`;
    el.classList.add('pointing');
  };

  const close = () => {
    el.hidden = true;
    el.classList.remove('open');
    stack = [];
    armed = null;
    rightHeld = false;
  };

  const choose = (i: number) => {
    const item = items[i];
    const b = buttons[i];
    if (!item || !b) return;
    if (item.children) {
      stack.push(item.children);
      render();
      return;
    }
    if (item.confirm && armed !== b) {
      armed?.classList.remove('armed');
      armed = b;
      b.classList.add('armed');
      setLabel('Again to confirm');
      return;
    }
    item.action?.();
    if (item.stay) render();
    else close();
  };

  const back = () => {
    if (stack.length > 1) {
      stack.pop();
      render();
    } else {
      close();
    }
  };

  const render = () => {
    items = stack[stack.length - 1]();
    el.replaceChildren(track, center);
    el.classList.remove('open');
    centerIcon.innerHTML = svgIcon(stack.length > 1 ? ICONS.back : ICONS.close);
    armed = null;
    focused = -1;
    resting();
    buttons = items.map((item, i) => {
      const a = angleOf(i, items.length);
      const b = document.createElement('button');
      b.className = 'radial-item' + (item.danger ? ' danger' : '') + (item.active?.() ? ' active' : '');
      b.setAttribute('aria-label', item.label);
      b.title = item.label;
      b.style.setProperty('--x', `${Math.cos(a) * RADIUS}px`);
      b.style.setProperty('--y', `${Math.sin(a) * RADIUS}px`);
      b.style.transitionDelay = `${i * 22}ms`;
      if (item.color) b.style.setProperty('--tint', item.color);
      b.innerHTML = item.icon ? svgIcon(item.icon) : `<span class="radial-text"></span>`;
      if (!item.icon) (b.firstChild as HTMLElement).textContent = item.text ?? item.label.slice(0, 2);
      if (item.children) b.classList.add('has-children');
      if (i < 9) b.dataset.key = String(i + 1);
      const hover = () => {
        setLabel(b === armed ? 'Again to confirm' : item.label);
        point(i);
      };
      b.addEventListener('pointerenter', hover);
      b.addEventListener('focus', hover);
      b.addEventListener('pointerleave', resting);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        choose(i);
      });
      el.appendChild(b);
      return b;
    });
    // Buttons ignore the pointer until they have flown out: otherwise they pass
    // under the cursor on the way and steal hovers or clicks.
    el.classList.remove('ready');
    window.clearTimeout(readyTimer);
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('open')));
    readyTimer = window.setTimeout(() => {
      el.classList.add('ready');
      resting();
    }, 300 + items.length * 22);
  };

  center.addEventListener('click', (e) => {
    e.stopPropagation();
    back();
  });
  center.addEventListener('pointerenter', resting);

  /** Opens at (x, y) in window CSS px. `rightButton`: opened by a right press (flick allowed). */
  const open = (x: number, y: number, rightButton = false) => {
    const cx = Math.max(MARGIN, Math.min(window.innerWidth - MARGIN, x));
    const cy = Math.max(MARGIN, Math.min(window.innerHeight - MARGIN, y));
    el.style.left = `${cx}px`;
    el.style.top = `${cy}px`;
    origin = { x, y };
    rightHeld = rightButton;
    stack = [rootItems];
    el.hidden = false;
    render();
  };

  /** Index of the item in the direction of (x, y) from the centre, if far enough out. */
  const itemToward = (x: number, y: number): number => {
    const dx = x - origin.x;
    const dy = y - origin.y;
    if (Math.hypot(dx, dy) < FLICK || items.length === 0) return -1;
    const a = Math.atan2(dy, dx);
    let best = -1;
    let bestDiff = Infinity;
    items.forEach((_, i) => {
      const d = Math.abs(Math.atan2(Math.sin(a - angleOf(i, items.length)), Math.cos(a - angleOf(i, items.length))));
      if (d < bestDiff) {
        bestDiff = d;
        best = i;
      }
    });
    // Small rings only cover an arc: ignore flicks well outside it.
    return items.length <= 3 && bestDiff > SMALL_ARC ? -1 : best;
  };

  window.addEventListener('pointermove', (e) => {
    if (el.hidden || !rightHeld) return;
    const i = itemToward(e.clientX, e.clientY);
    if (i >= 0) {
      setLabel(items[i].label);
      point(i);
    } else {
      resting();
    }
  });
  window.addEventListener('pointerup', (e) => {
    if (el.hidden || e.button !== 2 || !rightHeld) return;
    rightHeld = false;
    const i = itemToward(e.clientX, e.clientY);
    if (i >= 0) choose(i); // flick: press, move toward an item, release
  });
  window.addEventListener('pointerdown', (e) => {
    if (!el.hidden && !el.contains(e.target as Node)) close();
  });
  window.addEventListener('keydown', (e) => {
    if (el.hidden) return;
    if (e.key === 'Escape') close();
    else if (e.key === 'Backspace') back();
    else if (/^[1-9]$/.test(e.key) && Number(e.key) <= items.length) choose(Number(e.key) - 1);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
      focused = (focused + step + items.length) % items.length;
      buttons[focused]?.focus();
    } else return;
    e.preventDefault();
  });
  // Close when you go to another window, but not on a focus wobble while the pointer is
  // still here (Hyprland can move focus around a floating XWayland window).
  let pointerInside = true;
  document.addEventListener('mouseout', (e) => {
    if (!e.relatedTarget) pointerInside = false;
  });
  document.addEventListener('mouseover', () => (pointerInside = true));
  window.addEventListener('blur', () => {
    window.setTimeout(() => {
      if (!pointerInside && !document.hasFocus()) close();
    }, 150);
  });

  return { open, close, isOpen: () => !el.hidden };
}
