// Dev-only: `?demo=<action>&freeze=<seconds>` stops the live loop, triggers a
// reaction and steps the animation itself at exactly 60 fps up to `freeze`,
// then leaves that frame on screen. Deterministic, so poses can be checked with
// a headless browser screenshot (headless Chromium throttles rAF). Not in
// production builds.
import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { Reactions } from '../avatar/reactions';
import type { Grab } from '../avatar/grab';
import type { Fidget, Idle, Stance } from '../avatar/idle';
import type { Sit, SitStyle } from '../avatar/sit';

export interface DemoTarget {
  vrm: VRM;
  reactions: Reactions;
  grab: Grab;
  idle: Idle;
  sit: Sit;
}

export function runDemo(a: DemoTarget, stopLoop: () => void, frame: (now: number, dt: number) => void): void {
  const q = new URLSearchParams(location.search);
  const kind = q.get('demo');
  if (!kind) return;
  stopLoop();
  const freeze = Number(q.get('freeze') ?? '1');
  const t0 = 100;
  if (kind !== 'fidget') a.idle.holdFidgets(t0 + 1000);
  const mid = { x: 200, y: 300 };
  let carry: ((t: number) => number) | null = null;
  switch (kind) {
    case 'wave':
      a.reactions.wave(t0);
      break;
    case 'idle':
      break;
    case 'sit':
      a.sit.begin(t0);
      a.sit.setStyle((q.get('name') ?? 'handsOnSeat') as SitStyle, t0);
      break;
    case 'stance':
      a.idle.setStance((q.get('name') ?? 'folded') as Stance, t0 - 10);
      break;
    case 'fidget':
      a.idle.setStance((q.get('stance') ?? 'relaxed') as Stance, t0 - 10);
      a.idle.trigger((q.get('name') ?? 'tilt') as Fidget, t0);
      break;
    case 'pat':
      a.reactions.pat(t0, { x: 200, y: 90 });
      break;
    case 'poke':
      a.reactions.poke(t0, mid);
      break;
    case 'angry':
      for (let i = 0; i < 3; i++) a.reactions.poke(t0, mid);
      break;
    case 'grab':
    case 'carry': {
      const head = a.vrm.humanoid.getRawBoneNode('head')!.getWorldPosition(new THREE.Vector3());
      a.grab.begin(head, t0);
      a.grab.nativeDragStarted(t0);
      // Carry her right with constant acceleration for 0.5 s, then stop dead.
      if (kind === 'carry') carry = (t) => (t < 0.5 ? 1800 * t * t : 450);
      break;
    }
  }
  const g = a.grab as unknown as Record<string, number>;
  let lo = 0;
  let hi = 0;
  const dt = 1 / 60;
  const trace: string[] = [];
  let i = 0;
  for (let t = 0; t <= freeze; t += dt, i++) {
    if (carry) a.grab.windowMoved(carry(t), t0 + t);
    frame(t0 + t, dt);
    lo = Math.min(lo, g.theta);
    hi = Math.max(hi, g.theta);
    if (q.has('trace') && i % 3 === 0) trace.push(`${t.toFixed(2)}:${g.theta.toFixed(2)}/${g.vx.toFixed(0)}/${g.ax.toFixed(0)}`);
  }
  if (trace.length) console.log('[demo] trace ' + trace.join(' '));
  if (kind === 'grab' || kind === 'carry') {
    console.log(`[demo] theta ${g.theta.toFixed(3)} (range ${lo.toFixed(3)}..${hi.toFixed(3)})`);
  }
}
