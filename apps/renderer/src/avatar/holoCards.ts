import * as THREE from 'three';
import type { ArmIK, Side } from './ik';
import { curlFingers } from './idle';
import type { Pose } from './pose';

/** What kind of work a tool call is, for picking a card and a hand action. */
export type WorkKind = 'run' | 'test' | 'install' | 'download' | 'copy' | 'git' | 'search' | 'read' | 'edit' | 'desktop' | 'other';

/** Classifies a tool call from its name and raw command / path. */
export function classify(name: string, detail: string): WorkKind {
  const n = name.toLowerCase();
  const d = detail.toLowerCase();
  if (n === 'bash') {
    if (/\b(npm|pnpm|yarn|bun|pip3?|cargo|apt|pacman|brew|gem|go)\s+(i|install|add|get)\b/.test(d)) return 'install';
    if (/\b(curl|wget|aria2c)\b|\bgit\s+(clone|pull|fetch)\b/.test(d)) return 'download';
    if (/^\s*(cp|mv|rsync|scp)\b/.test(d)) return 'copy';
    if (/\bgit\b/.test(d)) return 'git';
    if (/\b(test|tests|jest|vitest|pytest|mocha|cargo\s+test|go\s+test|playwright)\b/.test(d)) return 'test';
    return 'run';
  }
  if (n === 'read' || n === 'notebookread') return 'read';
  if (['edit', 'write', 'multiedit', 'notebookedit'].includes(n)) return 'edit';
  if (['grep', 'glob', 'websearch', 'ls'].includes(n)) return 'search';
  if (n === 'webfetch') return 'download';
  if (['screenshot', 'click', 'move_mouse', 'scroll', 'type_text', 'press_keys', 'focus_window', 'open_app', 'open_url'].includes(n)) return 'desktop';
  return 'other';
}

const LABEL: Record<WorkKind, string> = {
  run: 'RUN', test: 'TESTS', install: 'INSTALL', download: 'DOWNLOAD', copy: 'COPY', git: 'GIT',
  search: 'SEARCH', read: 'READ', edit: 'EDIT', desktop: 'DESKTOP', other: 'TASK',
};

type Action = 'tap' | 'pull' | 'drag' | 'merge' | 'swipe' | 'scroll' | 'none';
const ACTION: Record<WorkKind, Action> = {
  run: 'tap', test: 'tap', other: 'tap', desktop: 'tap',
  install: 'pull', download: 'pull', copy: 'drag', git: 'merge', search: 'swipe', read: 'scroll', edit: 'none',
};
const ACTION_LEN: Record<Action, number> = { tap: 0.95, pull: 1.4, drag: 1.4, merge: 1.5, swipe: 1.1, scroll: 1.6, none: 0 };

interface Card {
  mesh: THREE.Mesh;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  kind: WorkKind;
  title: string;
  status: 'busy' | 'ok' | 'fail';
  /** Where it rests (her body space: relative to her chest, metres, +Z = her front). */
  home: THREE.Vector3;
  /** When set, the card is carried here instead (world space, e.g. her hand). */
  carried: THREE.Vector3 | null;
  born: number;
  fadeAt: number;
  flash: number;
  scroll: number;
  lastDraw: number;
  accent: string;
}

interface Job {
  id: string;
  title: string;
  kind: WorkKind;
  action: Action;
  cards: Card[];
  chip: THREE.Mesh | null;
  start: number;
  side: Side;
}

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const seg = (t: number, a: number, b: number) => ease((t - a) / (b - a));
const MAX_CARDS = 4;

/**
 * Holographic cards for the assistant's work, which she handles with her hands:
 * taps a "run" card, reaches up and pulls a download in, carries a chip from one
 * card to another when copying, pushes two git cards together, swipes through
 * search results, scrolls a page she is reading. Cards live in `parent` (the
 * avatar's space, so they turn with her chair) and always face the viewer.
 */
export class HoloCards {
  private jobs: Job[] = [];
  private cards: Card[] = [];
  private queue: Job[] = [];
  private k = 1;
  accent = '#5fe3ff';

  constructor(
    private parent: THREE.Object3D,
    private ik: ArmIK,
    private camera: THREE.Camera,
  ) {}

  setScale(k: number) {
    this.k = k;
  }

  /** A tool started. */
  start(id: string, name: string, title: string, detail: string, now: number) {
    const kind = classify(name, detail);
    const action = ACTION[kind];
    const side: Side = Math.random() < 0.7 ? 'right' : 'left';
    const job: Job = { id, title, kind, action, cards: [], chip: null, start: now, side };
    // Only one hand action at a time; the rest wait their turn (cards still appear).
    if (this.jobs.some((j) => j.action !== 'none' && now - j.start < ACTION_LEN[j.action])) this.queue.push(job);
    else this.begin(job, now);
  }

  /** A tool finished. */
  finish(id: string, ok: boolean, now: number) {
    for (const j of [...this.jobs, ...this.queue]) {
      if (j.id !== id) continue;
      for (const c of j.cards) {
        c.status = ok ? 'ok' : 'fail';
        c.fadeAt = now + 1.3;
        c.flash = 1;
      }
      if (!j.cards.length) j.cards = []; // queued, never shown
    }
    this.queue = this.queue.filter((j) => j.id !== id);
  }

  clear() {
    for (const c of this.cards) this.dispose(c);
    this.cards = [];
    this.jobs = [];
    this.queue = [];
  }

  private begin(job: Job, now: number) {
    job.start = now;
    const k = 1;
    const sx = job.side === 'right' ? -1 : 1;
    const homes: THREE.Vector3[] =
      job.action === 'drag' || job.action === 'merge'
        ? [new THREE.Vector3(0.3 * k, 0.24 * k, 0.26 * k), new THREE.Vector3(-0.3 * k, 0.24 * k, 0.26 * k)]
        : job.action === 'swipe'
          ? [-0.24, 0, 0.24].map((x, i) => new THREE.Vector3(x, 0.3 + (i === 1 ? 0.04 : 0), 0.3))
          : job.action === 'pull'
            ? [new THREE.Vector3(sx * 0.5, 0.55, 0.05)]
            : [new THREE.Vector3(sx * 0.28, 0.2, 0.34)];
    // The main card shows the title; extra cards (fan, source/target) show moving lines.
    const titles = homes.map((_, i) => (i === (job.action === 'swipe' ? 1 : 0) ? job.title : ''));
    job.cards = homes.map((h, i) => this.makeCard(job.kind, titles[i] ?? '', h, now));
    if (job.action === 'drag') {
      job.chip = new THREE.Mesh(
        new THREE.PlaneGeometry(0.06 * this.k, 0.04 * this.k),
        new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }),
      );
      this.parent.add(job.chip);
    }
    this.jobs.push(job);
  }

  private makeCard(kind: WorkKind, title: string, home: THREE.Vector3, now: number): Card {
    while (this.cards.length >= MAX_CARDS) this.dispose(this.cards.shift()!);
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 160;
    const ctx = canvas.getContext('2d')!;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.26 * this.k, 0.1625 * this.k),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
    );
    mesh.renderOrder = 5;
    this.parent.add(mesh);
    const card: Card = { mesh, ctx, tex, kind, title, status: 'busy', home, carried: null, born: now, fadeAt: Infinity, flash: 0, scroll: 0, lastDraw: 0, accent: this.accent };
    this.cards.push(card);
    return card;
  }

  private dispose(c: Card) {
    c.mesh.removeFromParent();
    c.mesh.geometry.dispose();
    (c.mesh.material as THREE.Material).dispose();
    c.tex.dispose();
  }

  /**
   * Advances cards and hand actions. `chest` is her chest in world space (cards
   * are placed around it). Returns how busy each hand is (typing yields it).
   */
  update(now: number, dt: number, pose: Pose, chest: THREE.Vector3): { left: number; right: number } {
    const busy = { left: 0, right: 0 };
    // Start queued jobs once hands are free.
    if (this.queue.length && !this.jobs.some((j) => j.action !== 'none' && now - j.start < ACTION_LEN[j.action])) {
      this.begin(this.queue.shift()!, now);
    }
    const chestLocal = this.parent.worldToLocal(chest.clone());
    const k = this.k;
    const toWorld = (local: THREE.Vector3) => this.parent.localToWorld(local.clone().multiplyScalar(k).add(chestLocal));
    const cardWorld = (c: Card) => c.mesh.getWorldPosition(new THREE.Vector3());

    for (const j of this.jobs) {
      const t = now - j.start;
      const len = ACTION_LEN[j.action];
      if (j.action === 'none' || t > len + 0.3) continue;
      const hand = j.side;
      const sx = hand === 'right' ? -1 : 1;
      const reach = (target: THREE.Vector3, w: number, side: Side = hand, grip = false) => {
        if (w <= 0.001) return;
        const s = side === 'right' ? -1 : 1;
        this.ik.request(side, { frame: 'world', pos: [target.x, target.y, target.z], pole: [s, -1, -0.5], weight: w });
        curlFingers(pose, side, grip ? 1.3 * w : -0.6 * w);
        busy[side] = Math.max(busy[side], w);
      };
      const inOut = (a: number, b: number) => seg(t, 0, a) * (1 - seg(t, b, len));
      switch (j.action) {
        case 'tap': {
          const c = j.cards[0];
          if (!c) break;
          const w = inOut(0.35, 0.65);
          const press = Math.sin(Math.min(1, Math.max(0, (t - 0.35) / 0.25)) * Math.PI);
          const target = cardWorld(c).add(new THREE.Vector3(0, 0, -0.015 * k + 0.02 * k * (1 - press)));
          reach(target, w);
          if (t > 0.42 && t < 0.5) c.flash = 1;
          break;
        }
        case 'pull': {
          const c = j.cards[0];
          if (!c) break;
          const near = new THREE.Vector3(sx * 0.22, 0.2, 0.36);
          if (t < 0.5) {
            reach(cardWorld(c), seg(t, 0, 0.5));
          } else if (t < 1.15) {
            // Grabbed: the card follows the hand home.
            const p = seg(t, 0.5, 1.15);
            c.home.lerpVectors(new THREE.Vector3(sx * 0.5, 0.55, 0.05), near, p);
            reach(cardWorld(c), 1, hand, true);
          } else {
            reach(cardWorld(c), 1 - seg(t, 1.15, len), hand, false);
          }
          break;
        }
        case 'drag': {
          const [a, b] = j.cards;
          if (!a || !b || !j.chip) break;
          const from = cardWorld(a);
          const to = cardWorld(b);
          let chipAt: THREE.Vector3;
          if (t < 0.45) {
            chipAt = from;
            reach(from, seg(t, 0, 0.45));
          } else if (t < 1.1) {
            chipAt = new THREE.Vector3().lerpVectors(from, to, seg(t, 0.45, 1.1)).add(new THREE.Vector3(0, 0.05 * k * Math.sin(seg(t, 0.45, 1.1) * Math.PI), 0.02 * k));
            reach(chipAt, 1, hand, true);
          } else {
            chipAt = to;
            if (t < 1.18) b.flash = 1;
            reach(to, 1 - seg(t, 1.1, len));
          }
          j.chip.position.copy(this.parent.worldToLocal(chipAt.clone()));
          j.chip.lookAt(this.camera.position);
          (j.chip.material as THREE.MeshBasicMaterial).opacity = t < 1.15 ? 0.9 : Math.max(0, 0.9 - (t - 1.15) * 4);
          break;
        }
        case 'merge': {
          const [a, b] = j.cards;
          if (!a || !b) break;
          const p = seg(t, 0.45, 1.15);
          a.home.set(0.3 * (1 - p) + 0.02, 0.24, 0.26);
          b.home.set(-0.3 * (1 - p) - 0.02, 0.24, 0.26 + 0.01);
          const w = inOut(0.4, 1.2);
          reach(cardWorld(a).add(new THREE.Vector3(0.05 * k, 0, 0)), w, 'left');
          reach(cardWorld(b).add(new THREE.Vector3(-0.05 * k, 0, 0)), w, 'right');
          if (t > 1.15 && t < 1.22) {
            a.flash = 1;
            b.fadeAt = Math.min(b.fadeAt, now); // the two become one
          }
          break;
        }
        case 'swipe': {
          // Hand sweeps across the fan; the cards slide one place along.
          const p = seg(t, 0.2, 0.9);
          const from = toWorld(new THREE.Vector3(-0.3 * sx, 0.3, 0.38));
          const to = toWorld(new THREE.Vector3(0.3 * sx, 0.3, 0.38));
          reach(new THREE.Vector3().lerpVectors(from, to, p), inOut(0.2, 0.85));
          j.cards.forEach((c, i) => {
            const x = [-0.24, 0, 0.24][i] + 0.08 * sx * Math.sin(p * Math.PI);
            c.home.x = x;
          });
          break;
        }
        case 'scroll': {
          const c = j.cards[0];
          if (!c) break;
          const cycle = (t % 0.8) / 0.8;
          const base = cardWorld(c);
          const target = base.add(new THREE.Vector3(0.04 * k * sx, (-0.04 + 0.08 * cycle) * k, 0.01 * k));
          reach(target, inOut(0.3, 1.3));
          c.scroll += dt * 2.5;
          break;
        }
      }
    }

    // Place, fade and redraw cards.
    for (const c of this.cards) {
      const age = now - c.born;
      const show = Math.min(1, age / 0.35);
      const fade = now > c.fadeAt ? Math.max(0, 1 - (now - c.fadeAt) / 0.4) : 1;
      const mat = c.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.95 * show * fade;
      const pop = show < 1 ? 0.6 + 0.4 * (1 - (1 - show) ** 3) : 1;
      const float = Math.sin(now * 1.3 + c.born) * 0.008;
      c.mesh.position.copy(c.home).multiplyScalar(k).add(chestLocal).add(new THREE.Vector3(0, float * k, 0));
      c.mesh.scale.setScalar(pop * (1 + c.flash * 0.08));
      c.mesh.lookAt(this.camera.position);
      c.flash = Math.max(0, c.flash - dt * 4);
      if (now - c.lastDraw > 0.09 || c.flash > 0) {
        this.draw(c, now);
        c.lastDraw = now;
      }
    }
    // Forget finished cards and jobs.
    for (const c of this.cards.filter((x) => now > x.fadeAt + 0.45)) this.dispose(c);
    this.cards = this.cards.filter((x) => now <= x.fadeAt + 0.45);
    this.jobs = this.jobs.filter((j) => {
      const alive = j.cards.some((c) => this.cards.includes(c)) || now - j.start < ACTION_LEN[j.action] + 0.3;
      if (!alive && j.chip) {
        j.chip.removeFromParent();
        j.chip.geometry.dispose();
      }
      return alive;
    });
    return busy;
  }

  private draw(c: Card, now: number) {
    const x = c.ctx;
    const W = 256;
    const H = 160;
    x.clearRect(0, 0, W, H);
    const col = c.status === 'ok' ? '#6dffb0' : c.status === 'fail' ? '#ff6b7a' : c.accent;
    // Panel.
    x.globalAlpha = 1;
    x.fillStyle = 'rgba(6, 24, 38, 0.72)';
    roundRect(x, 4, 4, W - 8, H - 8, 14);
    x.fill();
    x.lineWidth = 3 + c.flash * 4;
    x.strokeStyle = col;
    x.stroke();
    // Header: icon + label.
    x.save();
    x.translate(26, 30);
    x.strokeStyle = col;
    x.fillStyle = col;
    x.lineWidth = 3;
    drawIcon(x, c.kind);
    x.restore();
    x.fillStyle = '#ffffff';
    x.font = 'bold 20px ui-monospace, monospace';
    x.fillText(LABEL[c.kind], 52, 37);
    // Body: title, or scrolling lines for reading/editing.
    x.font = '15px ui-monospace, monospace';
    x.fillStyle = 'rgba(216, 251, 255, 0.92)';
    if (c.title) {
      const words = c.title.length > 46 ? c.title.slice(0, 45) + '…' : c.title;
      x.fillText(words.slice(0, 23), 18, 74);
      if (words.length > 23) x.fillText(words.slice(23), 18, 94);
    } else {
      x.strokeStyle = 'rgba(216, 251, 255, 0.5)';
      x.lineWidth = 4;
      for (let i = 0; i < 3; i++) {
        const w = 60 + ((i * 53 + Math.floor(c.scroll * 3)) % 140);
        const y = 64 + ((i * 16 - (c.scroll * 20) % 16 + 48) % 48);
        x.beginPath();
        x.moveTo(18, y);
        x.lineTo(18 + w, y);
        x.stroke();
      }
    }
    // Progress / result.
    if (c.status === 'busy') {
      x.fillStyle = 'rgba(255,255,255,0.12)';
      roundRect(x, 18, 124, W - 36, 12, 6);
      x.fill();
      const p = (now * 0.6) % 1;
      x.fillStyle = col;
      roundRect(x, 18 + (W - 36 - 70) * p, 124, 70, 12, 6);
      x.fill();
    } else {
      x.strokeStyle = col;
      x.lineWidth = 6;
      x.beginPath();
      if (c.status === 'ok') {
        x.moveTo(W / 2 - 16, 128);
        x.lineTo(W / 2 - 4, 140);
        x.lineTo(W / 2 + 18, 116);
      } else {
        x.moveTo(W / 2 - 12, 116);
        x.lineTo(W / 2 + 12, 140);
        x.moveTo(W / 2 + 12, 116);
        x.lineTo(W / 2 - 12, 140);
      }
      x.stroke();
    }
    c.tex.needsUpdate = true;
  }
}

function roundRect(x: CanvasRenderingContext2D, a: number, b: number, w: number, h: number, r: number) {
  x.beginPath();
  x.moveTo(a + r, b);
  x.arcTo(a + w, b, a + w, b + h, r);
  x.arcTo(a + w, b + h, a, b + h, r);
  x.arcTo(a, b + h, a, b, r);
  x.arcTo(a, b, a + w, b, r);
  x.closePath();
}

/** Small line icons centred on (0, 0), about 22 px. */
function drawIcon(x: CanvasRenderingContext2D, kind: WorkKind) {
  x.beginPath();
  switch (kind) {
    case 'run':
    case 'test':
    case 'other':
      x.moveTo(-7, -10);
      x.lineTo(10, 0);
      x.lineTo(-7, 10);
      x.closePath();
      x.fill();
      return;
    case 'download':
    case 'install':
      x.moveTo(0, -11);
      x.lineTo(0, 6);
      x.moveTo(-7, 0);
      x.lineTo(0, 7);
      x.lineTo(7, 0);
      x.moveTo(-10, 11);
      x.lineTo(10, 11);
      break;
    case 'copy':
      x.strokeRect(-10, -10, 13, 15);
      x.strokeRect(-3, -4, 13, 15);
      return;
    case 'git':
      x.arc(-6, -8, 3, 0, Math.PI * 2);
      x.moveTo(-3, 8);
      x.arc(-6, 8, 3, 0, Math.PI * 2);
      x.moveTo(9, -2);
      x.arc(6, -2, 3, 0, Math.PI * 2);
      x.moveTo(-6, -5);
      x.lineTo(-6, 5);
      x.moveTo(6, 1);
      x.quadraticCurveTo(6, 6, -4, 7);
      break;
    case 'search':
      x.arc(-2, -2, 7, 0, Math.PI * 2);
      x.moveTo(3, 3);
      x.lineTo(10, 10);
      break;
    case 'read':
      x.moveTo(-10, -8);
      x.lineTo(0, -5);
      x.lineTo(10, -8);
      x.lineTo(10, 9);
      x.lineTo(0, 12);
      x.lineTo(-10, 9);
      x.closePath();
      x.moveTo(0, -5);
      x.lineTo(0, 12);
      break;
    case 'edit':
      x.moveTo(-9, 10);
      x.lineTo(-7, 3);
      x.lineTo(6, -10);
      x.lineTo(10, -6);
      x.lineTo(-3, 7);
      x.closePath();
      break;
    case 'desktop':
      x.strokeRect(-11, -9, 22, 14);
      x.moveTo(-4, 10);
      x.lineTo(4, 10);
      break;
  }
  x.stroke();
}
