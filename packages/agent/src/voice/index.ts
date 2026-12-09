// Voice: a spoken conversation with the assistant, all offline on the CPU
// (sherpa-onnx: Silero VAD, Moonshine speech recognition, Kokoro voice).
//
//   "Hey Nyx" / Talk  ->  listening  ->  you speak (hearing)  ->  transcribing
//     ->  replying (the assistant works; its reply is spoken sentence by sentence as
//         it streams in)  ->  speaking  ->  listening again (conversation), and so on
//         until you say nothing for a few seconds.
//
// While she talks the mic stays open: speech that is not just her own voice coming
// back through the speakers interrupts her ("barge-in"), like a phone call.

import type { ToUi, VoiceConfig, VoiceState } from '@eyecandy/protocol';
import { Listener, isEcho, isStop, matchWake } from './listener.ts';
import { ensureModels, missing } from './models.ts';
import { SentenceStream, Speaker, sentences, speakable } from './speaker.ts';
import { wavBase64 } from './wav.ts';

/** After "Hey Nyx" alone, or after her answer in a conversation: how long she waits (ms). */
const FOLLOW_UP_MS = 8000;
/** Push-to-talk: give up if nothing is said for this long (ms). */
const TALK_TIMEOUT_MS = 9000;

export interface VoiceHooks {
  send(m: ToUi): void;
  /** A spoken request for the assistant. */
  command(text: string): void;
  /** Stop the assistant's current answer (you talked over it). */
  interrupt(): void;
}

interface Line {
  text: string;
  voice?: number;
  gen: number;
}

export class Voice {
  private cfg: VoiceConfig | null = null;
  private speaker: Speaker | null = null;
  private listener: Listener | null = null;
  private state: VoiceState = 'off';
  private loading: Promise<void> | null = null;

  /** In a spoken back-and-forth: no wake word needed, she listens after answering. */
  private convo = false;
  /** Waiting for you to speak until this time (ms). */
  private expectUntil = 0;
  private expectTimer: NodeJS.Timeout | null = null;
  /** The speech now being heard started while she was waiting for it. */
  private heardExpected = false;

  /** The assistant's answer is being spoken as it streams in. */
  private stream: SentenceStream | null = null;
  /** A spoken request is with the assistant. */
  private turnOpen = false;

  private lines: Line[] = [];
  private pumping = false;
  private gen = 0;
  private recent: string[] = [];
  private settleTimer: NodeJS.Timeout | null = null;
  private lastProgress = { at: -1, detail: '' };
  /** She asked you something (a permission): the next thing you say answers it. */
  private asking: { answer: (text: string) => boolean; until: number } | null = null;

  constructor(private hooks: VoiceHooks) {}

  // ---- state -----------------------------------------------------------------------

  private set(state: VoiceState, detail?: string, progress?: number) {
    if (state === 'downloading' && progress !== undefined) {
      // Progress only every 1% (or when the label changes).
      const p = Math.floor(progress * 100);
      if (this.state === 'downloading' && p === this.lastProgress.at && detail === this.lastProgress.detail) return;
      this.lastProgress = { at: p, detail: detail ?? '' };
    }
    this.state = state;
    this.syncMic();
    this.hooks.send({ type: 'voice-state', state, mic: !!this.listener?.open, detail, progress });
  }

  /** The mic is open only while it has a reason to be. */
  private syncMic() {
    const l = this.listener;
    if (!l) return;
    const asked = this.state === 'listening' || this.state === 'hearing' || this.state === 'transcribing';
    // Muted: only a request you asked for (Talk) opens it.
    const want = !!this.cfg?.enabled && !!this.speaker && (asked || (!this.cfg.muted && (this.cfg.wakeWord || this.convo)));
    if (want) l.start();
    else l.stop();
  }

  /** Nothing going on: back to waiting for the wake word (or mic closed). */
  private rest() {
    this.convo = false;
    this.expectUntil = 0;
    if (!this.cfg?.enabled) return this.set('off');
    this.set(this.cfg.wakeWord && !this.cfg.muted ? 'wake' : 'idle');
  }

  private listen(ms: number) {
    this.expectUntil = Date.now() + ms;
    this.set('listening');
    if (this.expectTimer) clearTimeout(this.expectTimer);
    this.expectTimer = setTimeout(() => {
      if (this.state === 'listening' && Date.now() >= this.expectUntil) this.rest();
    }, ms + 50);
  }

  get ready(): boolean {
    return !!this.cfg?.enabled && !!this.speaker && !!this.listener;
  }

  // ---- setup -----------------------------------------------------------------------

  async configure(cfg: VoiceConfig): Promise<void> {
    this.cfg = cfg;
    if (!cfg.enabled) {
      this.stopSpeaking();
      this.convo = false;
      this.set('off');
      // Free the models (~750 MB) while voice is off.
      if (!this.loading) {
        this.listener?.stop();
        this.listener = null;
        this.speaker = null;
      }
      return;
    }
    if (!this.speaker || !this.listener) {
      this.loading ??= this.load().finally(() => (this.loading = null));
      await this.loading;
      if (this.state === 'error' || !this.cfg?.enabled) return;
    }
    // Switched off while waiting for you to speak: stop listening now.
    if (cfg.muted && this.state === 'listening') {
      this.convo = false;
      return this.rest();
    }
    if (this.state === 'off' || this.state === 'loading' || this.state === 'idle' || this.state === 'wake' || this.state === 'error') this.rest();
    else this.syncMic();
  }

  private async load() {
    try {
      if (missing().length) {
        this.set('downloading', 'Getting voice models…', 0);
        await ensureModels((p, label) => this.set('downloading', `Downloading ${label}…`, p));
      }
      this.set('loading', 'Loading voice…');
      this.speaker = new Speaker();
      const l = new Listener();
      l.onSpeech = (s, overlaps) => void this.heard(s, overlaps);
      l.onTalking = (on) => this.talking(on);
      l.onError = (m) => this.set('error', m);
      this.listener = l;
    } catch (e) {
      this.set('error', e instanceof Error ? e.message : String(e));
    }
  }

  // ---- asking you ---------------------------------------------------------------------

  /**
   * Says `question` and listens for the answer; `answer` gets what you say and returns true
   * when it understood it (it is then not sent to the assistant). With the mic switched off
   * she only says it.
   */
  ask(question: string, answer: (text: string) => boolean): void {
    if (!this.ready || !this.cfg) return;
    this.say(question);
    if (this.cfg.muted) return;
    this.asking = { answer, until: Date.now() + 30_000 };
    // Listen once the question has been spoken (settleSoon starts listening in a convo).
    this.convo = true;
    this.settleSoon();
  }

  /** The question was answered elsewhere (a click on the card): stop waiting for it. */
  cancelAsk(): void {
    this.asking = null;
  }

  // ---- hearing ---------------------------------------------------------------------

  /** Push-to-talk (mic button, menu, T key): interrupts her and listens. */
  talk(): void {
    if (!this.ready || !this.cfg) return;
    if (this.speakingOrReplying) this.interruptAll();
    // Muted: just this one request, no back-and-forth after it.
    this.convo = this.cfg.conversation && !this.cfg.muted;
    this.listen(TALK_TIMEOUT_MS);
  }

  private get speakingOrReplying(): boolean {
    return this.turnOpen || this.pumping || this.lines.length > 0 || Date.now() < (this.listener?.playingUntil ?? 0);
  }

  private talking(on: boolean) {
    if (on && this.state === 'listening') {
      this.heardExpected = true;
      this.set('hearing');
    } else if (!on && this.state === 'hearing') {
      this.set('transcribing');
    }
  }

  private async heard(samples: Float32Array, overlapsPlayback: boolean) {
    const l = this.listener;
    const cfg = this.cfg;
    if (!l || !cfg?.enabled) return;
    const expecting = this.heardExpected || Date.now() < this.expectUntil;
    this.heardExpected = false;
    const busy = this.speakingOrReplying;
    // Only these reasons to even look at what was said.
    if (!expecting && (cfg.muted || (!cfg.wakeWord && !(this.convo && busy)))) return;

    let text = '';
    try {
      text = await l.transcribe(samples);
    } catch (e) {
      this.set('error', `speech recognition: ${e instanceof Error ? e.message : e}`);
      return;
    }
    const back = () => {
      if (this.state === 'hearing' || this.state === 'transcribing') {
        if (Date.now() < this.expectUntil) this.set('listening');
        else if (this.convo && !busy) this.rest();
        else if (!busy) this.rest();
      }
    };
    if (!text || !/[a-z]/i.test(text)) return back();
    // Her own voice from the speakers?
    if (overlapsPlayback && isEcho(text, this.recent.join(' '))) return back();

    // The answer to something she asked (yes / no to a permission).
    if (this.asking && Date.now() < this.asking.until && (expecting || this.convo)) {
      const a = this.asking;
      if (a.answer(text)) {
        this.asking = null;
        this.hooks.send({ type: 'heard', text, toAssistant: false });
        this.convo = false;
        return this.turnOpen ? this.set('replying') : this.rest();
      }
    }

    // Talking over her (or over the assistant still working on a spoken request).
    if (busy && (this.convo || expecting)) {
      this.interruptAll();
      if (isStop(text)) this.listen(FOLLOW_UP_MS);
      else this.command(text);
      return;
    }
    if (expecting) return this.command(text);

    // Otherwise only the wake word counts.
    const { woke, rest } = matchWake(text, cfg.names);
    if (!woke) return back();
    if (busy) this.interruptAll();
    this.convo = cfg.conversation;
    if (isStop(rest)) return this.convo ? this.listen(FOLLOW_UP_MS) : this.rest();
    if (rest.replace(/[^a-z]/gi, '').length >= 3) this.command(rest);
    else this.listen(FOLLOW_UP_MS); // just her name: she perks up and waits
  }

  private command(text: string) {
    if (this.expectTimer) clearTimeout(this.expectTimer);
    this.expectUntil = 0;
    this.hooks.send({ type: 'heard', text, toAssistant: true });
    this.turnOpen = true;
    this.stream = new SentenceStream((s) => this.enqueue(s));
    this.set('replying');
    this.hooks.command(text);
  }

  // ---- the assistant's answer --------------------------------------------------------

  /** A typed message went to the assistant: speak its answer if asked to. */
  typedTurn(): void {
    if (!this.cfg?.enabled || !this.cfg.speakReplies) return;
    if (this.speakingOrReplying) this.interruptAll(false);
    this.stream = new SentenceStream((s) => this.enqueue(s));
  }

  /** Streamed reply text. */
  replyText(delta: string): void {
    this.stream?.feed(delta);
  }

  /** One block of reply text is complete. */
  replyBlockEnd(): void {
    this.stream?.flush();
  }

  /** The assistant finished (or was stopped). */
  turnDone(): void {
    this.stream?.flush();
    this.stream = null;
    if (!this.turnOpen) return;
    this.turnOpen = false;
    this.settleSoon();
  }

  // ---- speaking --------------------------------------------------------------------

  /** Says text aloud, after anything already queued (reminders, preview). */
  say(text: string, voice?: number): void {
    if (!this.cfg?.enabled) return;
    for (const s of sentences(speakable(text))) this.enqueue(s, voice);
  }

  private enqueue(text: string, voice?: number) {
    this.lines.push({ text, voice, gen: this.gen });
    if (!this.pumping) void this.pump();
  }

  private async pump() {
    this.pumping = true;
    let seq = 0;
    const tag = `u${Date.now().toString(36)}`;
    try {
      if (this.loading) await this.loading;
      while (this.lines.length) {
        const line = this.lines.shift()!;
        const cfg = this.cfg;
        if (line.gen !== this.gen || !this.speaker || !this.listener || !cfg) continue;
        let audio;
        try {
          audio = await this.speaker.sentence(line.text, line.voice ?? cfg.voice, cfg.speed);
        } catch (e) {
          this.hooks.send({ type: 'log', level: 'warn', message: `voice: ${e instanceof Error ? e.message : e}` });
          continue;
        }
        if (line.gen !== this.gen) continue; // interrupted meanwhile
        const ms = (audio.samples.length / audio.sampleRate) * 1000;
        const now = Date.now();
        this.listener.playingUntil = Math.max(this.listener.playingUntil, now) + ms;
        this.recent.push(line.text);
        if (this.recent.length > 4) this.recent.shift();
        if (this.state !== 'speaking') this.set('speaking');
        this.hooks.send({ type: 'speech', utterance: tag, seq: seq++, wav: wavBase64(audio.samples, audio.sampleRate), text: line.text });
      }
    } finally {
      this.pumping = false;
    }
    this.settleSoon();
  }

  /** Once the last sentence has played: listen for your reply, or rest. */
  private settleSoon() {
    if (this.settleTimer) clearTimeout(this.settleTimer);
    const wait = Math.max(0, (this.listener?.playingUntil ?? 0) - Date.now()) + 80;
    this.settleTimer = setTimeout(() => {
      if (this.pumping || this.lines.length) return;
      if (Date.now() < (this.listener?.playingUntil ?? 0)) return this.settleSoon();
      if (this.state === 'hearing' || this.state === 'transcribing' || this.state === 'listening') return;
      if (this.turnOpen) {
        if (this.state !== 'replying') this.set('replying');
        return;
      }
      if (this.convo) this.listen(FOLLOW_UP_MS);
      else this.rest();
    }, wait);
  }

  /** Stop her talking at once (audio and anything queued). */
  private silence() {
    this.gen++;
    this.lines = [];
    this.stream = null;
    if (this.listener) this.listener.playingUntil = Math.min(this.listener.playingUntil, Date.now() + 250);
    this.hooks.send({ type: 'speech-stop' });
  }

  /** You talked over her: stop speaking and stop the assistant's answer. */
  private interruptAll(stopAssistant = true) {
    this.silence();
    if (this.turnOpen && stopAssistant) this.hooks.interrupt();
    this.turnOpen = false;
  }

  /** Stop button / Esc: stop talking and end the conversation (the assistant keeps working). */
  stopSpeaking(): void {
    this.silence();
    this.turnOpen = false;
    if (this.cfg?.enabled && this.speaker) this.rest();
  }

  shutdown(): void {
    this.listener?.stop();
  }
}
