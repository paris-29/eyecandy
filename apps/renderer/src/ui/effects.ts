// Little pop-up effects drawn over the avatar: hearts, "!" and an anger mark.
// Plain DOM + CSS animations (see avatar.css), removed when they finish.

const HEART =
  '<svg viewBox="0 0 24 24" width="100%" height="100%"><path fill="#ff5fa2" stroke="#fff" stroke-width="1.5" ' +
  'd="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.2 4.3 2.6.7-1.4 2.2-2.6 4.3-2.6 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z"/></svg>';
const ANGER =
  '<svg viewBox="0 0 24 24" width="100%" height="100%"><g fill="none" stroke="#ff3b3b" stroke-width="3" stroke-linecap="round">' +
  '<path d="M4 9.5c3 0 5-2 5-5.5"/><path d="M14.5 4c0 3.5 2 5.5 5.5 5.5"/><path d="M20 14.5c-3.5 0-5.5 2-5.5 5.5"/><path d="M9 20c0-3.5-2-5.5-5-5.5"/></g></svg>';

const SPARKLE =
  '<svg viewBox="0 0 24 24" width="100%" height="100%"><path fill="#fff3a8" stroke="#ffb3d9" stroke-width="1" ' +
  'd="M12 1l2.6 7.4L22 11l-7.4 2.6L12 21l-2.6-7.4L2 11l7.4-2.6z"/></svg>';

export interface Effects {
  sparkle(at: { x: number; y: number }): void;
  hearts(at: { x: number; y: number }): void;
  exclaim(at: { x: number; y: number }): void;
  anger(at: { x: number; y: number }): void;
  /** A music note floating up (she is singing along). */
  notes(at: { x: number; y: number }): void;
}

export function createEffects(layer: HTMLElement): Effects {
  const spawn = (cls: string, html: string, x: number, y: number, delayMs = 0, dx = 0) => {
    const el = document.createElement('div');
    el.className = `fx ${cls}`;
    el.innerHTML = html;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.setProperty('--dx', `${dx}px`);
    el.style.animationDelay = `${delayMs}ms`;
    el.addEventListener('animationend', () => el.remove());
    layer.appendChild(el);
  };
  return {
    sparkle({ x, y }) {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + Math.random() * 0.5;
        const r = 50 + Math.random() * 40;
        spawn('fx-sparkle', SPARKLE, x + Math.cos(a) * r, y + Math.sin(a) * r * 1.4, i * 40, Math.cos(a) * 20);
      }
    },
    hearts({ x, y }) {
      for (let i = 0; i < 3; i++) {
        spawn('fx-heart', HEART, x + (i - 1) * 18, y - 10, i * 140, (i - 1) * 14);
      }
    },
    exclaim({ x, y }) {
      spawn('fx-exclaim', '!', x + 26, y - 36);
    },
    anger({ x, y }) {
      spawn('fx-anger', ANGER, x + 30, y - 30);
    },
    notes({ x, y }) {
      const side = Math.random() < 0.5 ? -1 : 1;
      spawn('fx-note', Math.random() < 0.5 ? '♪' : '♫', x + side * (18 + Math.random() * 16), y + 18, 0, side * (14 + Math.random() * 20));
    },
  };
}
