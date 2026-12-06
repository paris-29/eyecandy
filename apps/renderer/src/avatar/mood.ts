import type { Emotions } from './emotions';
import type { Face } from './face';

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/**
 * A slow inner state that interactions push around and that colours the resting
 * face: content → faint smile; low → a little sad; annoyed → slight pout; bored →
 * heavier eyelids and the odd sigh; late at night → sleepy. Drifts back to the
 * character's baseline over a minute or two.
 */
export class Mood {
  /** −1 (low) .. 1 (happy). */
  valence = 0.2;
  annoyance = 0;
  boredom = 0;
  sleepy = 0;
  private baseline = 0.2;
  private nextSigh = rand(40, 90);

  /** Sunnier characters (more energy) rest at a happier baseline. */
  setBaseline(energy: number): void {
    this.baseline = 0.1 + 0.25 * energy;
    this.valence = Math.max(this.valence, this.baseline);
  }

  pat(): void {
    this.valence = clamp(this.valence + 0.25, -1, 1);
    this.annoyance = clamp(this.annoyance - 0.25);
    this.boredom = 0;
  }
  poke(): void {
    this.annoyance = clamp(this.annoyance + 0.22);
    this.valence = clamp(this.valence - 0.05, -1, 1);
    this.boredom = 0;
  }
  carried(): void {
    this.boredom = 0;
  }
  holdingCursor(dt: number): void {
    this.valence = clamp(this.valence + 0.08 * dt, -1, 1);
    this.boredom = 0;
  }

  /**
   * `idle`: seconds since the user last interacted. `busy`: something else is
   * playing (no sighs then). Applies the resting face.
   */
  update(now: number, dt: number, idle: number, face: Face, emotions: Emotions, busy: boolean): void {
    this.valence += (this.baseline - this.valence) * (1 - Math.exp(-dt / 60));
    this.annoyance *= Math.exp(-dt / 20);
    this.boredom = smooth(60, 300, idle);
    const hour = new Date().getHours();
    const night = hour >= 23 || hour < 6 ? 0.6 : 0;
    this.sleepy = clamp(night + this.boredom * 0.35);

    // Resting face: small, always-on tints under whatever else is showing.
    if (this.valence > 0.25) face.want('happy', (this.valence - 0.25) * 0.3);
    if (this.valence < -0.2) face.want('sad', (-this.valence - 0.2) * 0.6);
    if (this.annoyance > 0.15) {
      face.want('angry', this.annoyance * 0.35);
      face.want('ou', this.annoyance * 0.2);
    }
    face.wantLid(Math.max(this.sleepy * 0.5, this.boredom * 0.25));

    // Bored or sleepy: now and then a sigh (or sleepy eyes).
    if (!busy && emotions.current === null && now >= this.nextSigh && (this.boredom > 0.6 || this.sleepy > 0.5)) {
      emotions.show(this.sleepy > this.boredom ? 'sleepy' : 'bored', now, 0.8);
      this.nextSigh = now + rand(40, 90);
    }
  }
}
