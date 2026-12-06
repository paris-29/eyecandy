import type { VRM } from '@pixiv/three-vrm';

export type Emotion = 'happy' | 'angry' | 'sad' | 'relaxed' | 'surprised';
/** VRM preset expressions this blender drives (VRM 0.x names are mapped by three-vrm). */
export type Channel = Emotion | 'aa' | 'ih' | 'ou' | 'ee' | 'oh' | 'blinkLeft' | 'blinkRight';
const CHANNELS: Channel[] = ['happy', 'angry', 'sad', 'relaxed', 'surprised', 'aa', 'ih', 'ou', 'ee', 'oh', 'blinkLeft', 'blinkRight'];

interface Hold {
  name: Channel;
  value: number;
  until: number;
}

/**
 * Blends facial expressions. Reactions and emotions `show` an expression for a
 * while, continuous layers (mood, grab, reach) ask for one every frame with
 * `want`; the strongest request wins and values ease in and out. Eyelids: the
 * blink animation and a resting lid level (sleepy, bored) combine; blinking is
 * suppressed while eyes are already closed by happy/relaxed faces. Models without
 * "surprised" (all VRM 0.x) get an open mouth instead.
 */
export class Face {
  private holds: Hold[] = [];
  private wants = new Map<Channel, number>();
  private current = new Map<Channel, number>();
  private blink = 0;
  private lidWant = 0;
  private lid = 0;
  /** Per-character multiplier on every expression (0.3..1). */
  expressiveness = 1;
  private readonly has: (c: Channel) => boolean;

  constructor(private vrm: VRM) {
    const em = vrm.expressionManager;
    this.has = (c) => !!em?.getExpression(c);
  }

  show(name: Channel, value: number, seconds: number, now: number): void {
    this.holds.push({ name, value, until: now + seconds });
  }

  want(name: Channel, value: number): void {
    this.wants.set(name, Math.max(this.wants.get(name) ?? 0, value));
  }

  /** Drops every timed expression (back to whatever the continuous layers want). */
  clear(): void {
    this.holds = [];
  }

  setBlink(v: number): void {
    this.blink = v;
  }

  /** Resting eyelid lowering this frame, 0 = open, 1 = closed (strongest request wins). */
  wantLid(v: number): void {
    this.lidWant = Math.max(this.lidWant, v);
  }

  /** Current eased value of a channel (for layers that react to the face). */
  value(c: Channel): number {
    return this.current.get(c) ?? 0;
  }

  update(now: number, dt: number): void {
    const em = this.vrm.expressionManager;
    if (!em) return;
    this.holds = this.holds.filter((h) => h.until > now);

    const target = new Map<Channel, number>(this.wants);
    for (const h of this.holds) target.set(h.name, Math.max(target.get(h.name) ?? 0, h.value));
    this.wants.clear();
    for (const [c, v] of target) target.set(c, Math.min(1, v * this.expressiveness));

    if (!this.has('surprised') && target.has('surprised')) {
      const s = target.get('surprised')!;
      target.delete('surprised');
      const mouth = this.has('oh') ? 'oh' : 'aa';
      target.set(mouth, Math.max(target.get(mouth) ?? 0, s * 0.7));
    }

    const k = 1 - Math.exp(-dt * 12);
    for (const c of CHANNELS) {
      if (!this.has(c)) continue;
      const cur = this.current.get(c) ?? 0;
      const next = cur + ((target.get(c) ?? 0) - cur) * k;
      this.current.set(c, next);
      em.setValue(c, next < 0.001 ? 0 : next);
    }

    // Eyelids: resting level eases slowly; the blink animation sits on top.
    this.lid += (this.lidWant - this.lid) * (1 - Math.exp(-dt * 3));
    this.lidWant = 0;
    const closedByFace = Math.min(1, ((this.current.get('happy') ?? 0) + (this.current.get('relaxed') ?? 0)) * 2);
    const wink = Math.max(this.current.get('blinkLeft') ?? 0, this.current.get('blinkRight') ?? 0);
    const lid = this.lid * (1 - closedByFace);
    const blink = this.blink * (1 - closedByFace) * (1 - wink);
    em.setValue('blink', Math.max(lid, blink));
  }
}
