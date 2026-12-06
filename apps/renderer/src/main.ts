import './ui/avatar.css';
import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { disposeAvatar, loadAvatar } from './avatar/load';
import { Idle } from './avatar/idle';
import { ArmIK } from './avatar/ik';
import { Sit } from './avatar/sit';
import { Reach } from './avatar/reach';
import { Emotions, EMOTIONS, type EmotionTag } from './avatar/emotions';
import { Mood } from './avatar/mood';
import { createLookAt } from './avatar/lookAt';
import { createHitTester } from './avatar/hit';
import { Face } from './avatar/face';
import { Pose } from './avatar/pose';
import { Reactions } from './avatar/reactions';
import { Grab } from './avatar/grab';
import { onCursor, onWindowMoved, shell, startWindowDrag, suppressNativeContextMenu, type CursorPos } from './bridge';
import { createFpsMeter } from './debug/fps';
import { setupInteraction } from './interaction';
import { DEFAULTS, getSettings, onSettingsChanged, updateSettings, type Settings } from './shared/settings';
import { modelInfo, type ModelInfo } from './shared/modelInfo';
import { BUILTINS, findCharacter, listCharacters, onCharactersChanged, STANCES, type Character, type ModelRef, type Stance } from './shared/characters';
import { createEffects } from './ui/effects';
import { createRadial, ICONS, type RadialItem } from './ui/radial';
import { buildCouch, buildHoloKeyboard, buildHoverChair, buildSideTable } from './avatar/furniture';
import { Typing } from './avatar/typing';
import { Stroll } from './avatar/stroll';
import { FocusGear } from './avatar/gear';
import { CodingLife } from './avatar/codingLife';
import { ClothCalm } from './avatar/cloth';
import { createBubble } from './ui/bubble';
import { addReminder, addTodo, editPlanner, formatWhen, getPlanner, onPlannerChanged, type Planner, type Reminder, type ReminderKind } from './shared/planner';
import { HoloCards } from './avatar/holoCards';
import { createHolo } from './ui/holo';
import { onAgent, sendToAgent } from './agent/client';
import type { AgentState } from '@eyecandy/protocol';

const canvas = document.querySelector<HTMLCanvasElement>('#stage')!;
const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
const sun = new THREE.DirectionalLight(0xffffff, Math.PI);
sun.position.set(1, 1.5, 2).normalize();
scene.add(sun, new THREE.AmbientLight(0xffffff, 0.4));

let framing = { centerY: 0.8, height: 1.6 };
const MARGIN = 1.1;
/**
 * Horizontal shift of the view in CSS px (coding mode puts her left of the display).
 * Done with the camera's view offset rather than by moving her: moving the body
 * through space would swing skirts and hair (spring bones).
 */
let viewShift = 0;
/** In coding mode she sits turned this much toward the display on the left (rad). */
const DESK_YAW = -0.42;
function applyViewShift() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (Math.abs(viewShift) < 0.5) camera.clearViewOffset();
  else camera.setViewOffset(w, h, viewShift, 0, w, h);
}
function resize() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  const dist = (framing.height * MARGIN) / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  camera.position.set(0, framing.centerY, dist);
  camera.lookAt(0, framing.centerY, 0);
  applyViewShift();
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();
suppressNativeContextMenu();

/** Everything tied to one loaded model; rebuilt when the model changes. */
interface Avatar {
  vrm: VRM;
  rig: THREE.Object3D;
  pose: Pose;
  face: Face;
  idle: Idle;
  ik: ArmIK;
  sit: Sit;
  reach: Reach;
  emotions: Emotions;
  mood: Mood;
  typing: Typing;
  gear: FocusGear;
  life: CodingLife;
  cloth: ClothCalm;
  cards: HoloCards;
  look: ReturnType<typeof createLookAt>;
  hits: ReturnType<typeof createHitTester>;
  reactions: Reactions;
  grab: Grab;
  info: ModelInfo;
}

/** Scales the whole avatar for pop-in / pop-out, about her feet. */
const popper = new THREE.Object3D();
/** Dev pose demo: steps frames synchronously, so time-based pops must be instant. */
const DEMO = import.meta.env.DEV && location.search.includes('demo=');
scene.add(popper);
let pop: { from: number; to: number; start: number; dur: number } = { from: 1, to: 1, start: 0, dur: 1 };
const easeOutBack = (x: number) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2;
function popTo(to: number, dur: number) {
  const now = performance.now() / 1000;
  pop = DEMO ? { from: to, to, start: 0, dur: 1 } : { from: popScale(now), to, start: now, dur };
  if (to === 1) effects.sparkle({ x: canvas.clientWidth / 2, y: canvas.clientHeight * 0.45 });
  return new Promise<void>((r) => window.setTimeout(r, dur * 1000));
}
function popScale(now: number) {
  const p = Math.min(1, (now - pop.start) / pop.dur);
  return pop.to > pop.from ? pop.from + (pop.to - pop.from) * easeOutBack(p) : pop.from + (pop.to - pop.from) * p * p;
}

/** Her couch and side table, in model space next to her (not inside the grab rig). */
const furniture = new THREE.Group();
popper.add(furniture);
let furnitureKey = '';
let furniturePop = { from: 0, to: 0, start: 0, dur: 1 };
function furnitureScale(now: number) {
  const p = Math.min(1, (now - furniturePop.start) / furniturePop.dur);
  const f = furniturePop;
  return f.to > f.from ? f.from + (f.to - f.from) * easeOutBack(p) : f.from + (f.to - f.from) * p * p;
}
function popFurniture(to: number) {
  const now = performance.now() / 1000;
  furniturePop = DEMO
    ? { from: to, to, start: 0, dur: 1 }
    : { from: furnitureScale(now), to, start: now, dur: to > 0 ? 0.45 : 0.22 };
}

/** Coding mode props: hover chair and holo keyboard (under popper, like the couch). */
const codingProps = new THREE.Group();
popper.add(codingProps);
let codingKey = '';
let codingPop = { from: 0, to: 0, start: 0, dur: 1 };
function codingScale(now: number) {
  const p = Math.min(1, (now - codingPop.start) / codingPop.dur);
  const f = codingPop;
  return f.to > f.from ? f.from + (f.to - f.from) * easeOutBack(p) : f.from + (f.to - f.from) * p * p;
}
function popCoding(to: number) {
  const now = performance.now() / 1000;
  codingPop = DEMO ? { from: to, to, start: 0, dur: 1 } : { from: codingScale(now), to, start: now, dur: to > 0 ? 0.5 : 0.25 };
}

const effects = createEffects(document.querySelector<HTMLElement>('#fx')!);
const fps = createFpsMeter();
const bubble = createBubble(document.body);
const stroll = new Stroll(shell.geometry, shell.moveTo);
let chatYaw = 0;
// Defaults until the saved settings arrive: pointer events can fire while the page loads.
let settings: Settings = { ...DEFAULTS };
let avatar: Avatar | null = null;
let lastCursor: CursorPos | null = null;
const nowS = () => performance.now() / 1000;

function showError(err: unknown) {
  console.error(err);
  const pre = document.createElement('pre');
  pre.className = 'load-error';
  pre.textContent = String(err instanceof Error ? err.message : err);
  pre.addEventListener('click', () => pre.remove());
  document.body.appendChild(pre);
}

let character: Character = BUILTINS[0];
const sameModel = (a: ModelRef, b: ModelRef) => JSON.stringify(a) === JSON.stringify(b);

/** Applies the active character's behaviour to the running avatar. */
function applyCharacter() {
  if (!avatar) return;
  const b = character.behaviour;
  avatar.idle.setBehaviour(b);
  avatar.mood.setBaseline(b.energy);
  avatar.reactions.setBehaviour(b);
  avatar.face.expressiveness = b.expressiveness;
}

/** Re-reads the character list; remounts only if the active character's model changed. */
async function refreshCharacter(greet: boolean) {
  const prev = character;
  characterList = await listCharacters();
  character = findCharacter(characterList, settings.character);
  if (!avatar || !sameModel(prev.model, character.model)) {
    if (avatar) await popTo(0, 0.2);
    await mount(character.model, greet);
  } else {
    applyCharacter();
    syncFurniture();
    if (greet && prev.id !== character.id) avatar.reactions.greet(nowS());
  }
}

async function mount(model: ModelRef, greet = true) {
  const { vrm, source, exact } = await loadAvatar(model, character?.placeholder ?? null);
  if (avatar) {
    avatar.rig.removeFromParent();
    avatar.gear.dispose();
    avatar.cards.clear();
    disposeAvatar(avatar.vrm);
  }
  const rig = new THREE.Object3D();
  rig.add(vrm.scene);
  popper.add(rig);
  vrm.update(0);

  // Frame by height: the bounds still include T-pose arm width, but their top
  // includes hair and hats that sit above the head bone.
  const bounds = new THREE.Box3().setFromObject(vrm.scene);
  framing = { centerY: (bounds.min.y + bounds.max.y) / 2, height: bounds.max.y - bounds.min.y };
  resize();

  const face = new Face(vrm);
  const ik = new ArmIK(vrm);
  const emotions = new Emotions(face, ik);
  const reactions = new Reactions(face, effects);
  const look = createLookAt(vrm, camera, canvas);
  if (lastCursor) look.setCursor(lastCursor);
  avatar = {
    vrm,
    rig,
    pose: new Pose(),
    face,
    idle: new Idle(vrm, ik),
    ik,
    sit: new Sit(vrm, ik),
    reach: new Reach(ik, face),
    emotions,
    mood: new Mood(),
    typing: new Typing(ik),
    gear: new FocusGear(vrm, scene),
    life: new CodingLife(ik, face, emotions, reactions),
    cloth: new ClothCalm(vrm),
    cards: new HoloCards(popper, ik, camera),
    look,
    hits: createHitTester(vrm, camera, canvas),
    reactions,
    grab: new Grab(vrm, rig, face, reactions),
    info: {
      ...modelInfo(vrm, source),
      standIn: exact ? undefined : `${character?.name ?? 'This character'}'s own model is not built yet, so a stand-in is shown.`,
    },
  };
  applyCharacter();
  furnitureKey = '';
  codingKey = '';
  syncFurniture();
  if (codingOn) {
    codingOn = false; // re-enter for the new model (seat height, chair colour)
    setCoding(true);
  }
  void popTo(1, 0.45);
  void shell.emit('model-info', avatar.info);
  // Say hello (not in the dev pose demo, which triggers its own actions).
  if (greet && !location.search.includes('demo=')) reactions.greet(nowS());
}

/** Sit down where she is: on the nearest window top / screen bottom below her if possible. */
async function sitDown(mode: 'near' | 'below'): Promise<boolean> {
  const a = avatar;
  if (!a || a.sit.sitting) return false;
  const seat = a.sit.seatOnScreen(camera, canvas);
  const perched = settings.perchOnWindows ? await shell.perch(seat.x, seat.y, mode) : false;
  if (perched || mode === 'below') a.sit.begin(nowS());
  return perched;
}
function standUp() {
  if (!avatar?.sit.sitting) return;
  avatar.sit.end();
  void shell.unperch();
}

/**
 * Lounging: she sits on her couch, which pops in under her. Starts by itself after
 * the character's `sitsAfter` seconds without interaction, or from the menu; ends
 * when she is picked up, from the menu, or after `standsAfter` seconds.
 */
let lounging = false;
let loungeSince = 0;
let lastInteraction = performance.now() / 1000;
const touched = () => (lastInteraction = performance.now() / 1000);

function startLounging() {
  const a = avatar;
  if (!a || !settings.couch || lounging || a.grab.held) return;
  if (a.sit.sitting) standUp(); // off a window first
  lounging = true;
  loungeSince = nowS();
  syncFurniture();
  a.sit.begin(nowS(), true);
}
function stopLounging() {
  if (!lounging) return;
  lounging = false;
  avatar?.sit.end();
  syncFurniture();
}

/** (Re)builds the furniture for the current character and settings; shows it while lounging. */
function syncFurniture() {
  const a = avatar;
  if (!a) return;
  const key = `${settings.couch}|${settings.sideTable}|${character.couchColor}|${a.sit.seatY.toFixed(3)}`;
  if (key !== furnitureKey) {
    furnitureKey = key;
    furniture.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    furniture.clear();
    if (settings.couch) {
      const k = framing.height / 1.6;
      furniture.add(buildCouch(a.sit.seatY, character.couchColor, k));
      if (settings.sideTable) furniture.add(buildSideTable(k, 0.72 * k, 0.04 * k));
    }
  }
  if (!settings.couch && lounging) {
    lounging = false;
    a.sit.end();
  }
  popFurniture(lounging && !a.grab.held ? 1 : 0);
}

/** Autonomy: sit down after a quiet spell, get up again if the character likes to. */
function autonomy(now: number) {
  const a = avatar;
  if (!a || a.grab.held || !settings.couch || DEMO || codingOn || peek) return;
  const b = character.behaviour;
  const wall = performance.now() / 1000;
  if (!lounging && !a.sit.sitting && b.sitsAfter > 0 && wall - lastInteraction > b.sitsAfter) startLounging();
  else if (lounging && b.standsAfter > 0 && now - loungeSince > b.standsAfter) {
    stopLounging();
    touched(); // start the quiet timer again
  }
}

/** Shows an emotion (menu, agent replies via the `avatar-emote` event). */
function emote(tag: EmotionTag, intensity = 1) {
  const a = avatar;
  if (!a || !EMOTIONS.includes(tag)) return;
  a.emotions.show(tag, nowS(), Math.min(1, Math.max(0, intensity)));
  touched();
}
shell.listen<{ tag: EmotionTag; intensity?: number }>('avatar-emote', (p) => emote(p.tag, p.intensity));

const FEELINGS: Array<[EmotionTag, string, string]> = [
  ['happy', 'Happy', 'Joy'],
  ['excited', 'Excited', 'Yay'],
  ['shy', 'Shy', 'Shy'],
  ['surprised', 'Surprised', 'Oh!'],
  ['sad', 'Sad', 'Sad'],
  ['pout', 'Pouting', 'Hmph'],
  ['thinking', 'Thinking', 'Hmm'],
];
const MORE_FEELINGS: Array<[EmotionTag, string, string]> = [
  ['relaxed', 'Relaxed', 'Calm'],
  ['sleepy', 'Sleepy', 'Zzz'],
  ['confused', 'Confused', '??'],
  ['smug', 'Smug', 'Heh'],
  ['wink', 'Wink', 'Wink'],
  ['bored', 'Bored', 'Meh'],
  ['angry', 'Angry', 'Grr'],
];
const feelingItems = (list: Array<[EmotionTag, string, string]>): RadialItem[] =>
  list.map(([tag, label, text]) => ({ label, text, stay: true, action: () => emote(tag) }));

// ---- coding mode: hover chair, holo keyboard, holographic display, agent ----------------
let agentState: AgentState = 'stopped';
let userTypingUntil = 0;
let codingOn = false;
/** Chat mode: talk to the assistant without the coding desk. */
let chatOn = false;
let keyboard: THREE.Object3D | null = null;

const holo = createHolo(document.body, {
  send: (text) => {
    touched();
    avatar?.reactions.nod(nowS());
    sendToAgent({ type: 'user', text }).catch((e) => holo.note(String(e)));
  },
  interrupt: () => void sendToAgent({ type: 'interrupt' }).catch(() => {}),
  reset: () => {
    void updateSettings({ agentSession: null });
    sendToAgent({ type: 'reset' }).catch((e) => holo.note(String(e)));
  },
  close: () => void updateSettings(codingOn ? { codingMode: false } : { chatMode: false }),
  answer: (id, decision) => void sendToAgent({ type: 'permission-reply', id, decision }).catch(() => {}),
  typing: () => {
    touched();
    userTypingUntil = performance.now() / 1000 + 1.2;
  },
});

function agentConfig() {
  return {
    cwd: settings.agentCwd,
    name: character.name,
    persona: character.persona,
    model: settings.agentModel,
    desktopControl: settings.desktopControl,
    resume: settings.agentSession ?? undefined,
  };
}
function configureAgent() {
  if (!codingOn && !chatOn) return;
  sendToAgent({ type: 'config', config: agentConfig() }).catch((e) => holo.note(String(e)));
}

/** Builds the chair and keyboard for this character and seat height. */
function syncCodingProps() {
  const a = avatar;
  if (!a) return;
  const key = `${character.couchColor}|${a.sit.seatY.toFixed(3)}`;
  if (key !== codingKey) {
    codingKey = key;
    codingProps.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    codingProps.clear();
    const k = framing.height / 1.6;
    codingProps.add(buildHoverChair(a.sit.seatY, character.couchColor, k));
    keyboard = buildHoloKeyboard(a.sit.seatY, character.couchColor, k);
    codingProps.add(keyboard);
  }
}

function setCoding(on: boolean) {
  const a = avatar;
  if (!a) return;
  if (on === codingOn) {
    if (on) syncCodingProps();
    return;
  }
  codingOn = on;
  if (on) {
    stopLounging();
    standUp();
    stroll.stop();
    syncCodingProps();
    popCoding(1);
    a.sit.begin(nowS(), true);
    a.sit.setStyle('handsInLap', nowS());
    holo.show(character.name, settings.agentCwd || '~', character.couchColor);
    configureAgent();
  } else {
    popCoding(0);
    a.sit.end();
    holo.hide();
    bubble.clear();
    a.cards.clear();
    popper.rotation.y = 0;
  }
}

/** Her head on screen (window px), for the bubble and floating displays. */
function headOnScreen(a: Avatar): { x: number; y: number } {
  const head = a.vrm.humanoid.getRawBoneNode('head');
  const p = (head?.getWorldPosition(new THREE.Vector3()) ?? new THREE.Vector3(0, 1.4, 0)).add(new THREE.Vector3(0, 0.16, 0));
  const s = p.project(camera);
  return { x: ((s.x + 1) / 2) * canvas.clientWidth, y: ((1 - s.y) / 2) * canvas.clientHeight };
}

function setChat(on: boolean) {
  if (on === chatOn) return;
  chatOn = on;
  if (on) {
    stopLounging();
    standUp();
    stroll.stop();
    holo.show(character.name, settings.agentCwd || '~', character.couchColor, true);
    configureAgent();
  } else if (!codingOn) {
    holo.hide();
    bubble.clear();
  }
}

onAgent((m) => {
  if (m.type === 'planner-request') {
    void answerPlanner(m.reqId, m.op, m.args);
    return;
  }
  holo.handle(m);
  const a = avatar;
  if ((codingOn || chatOn) && a) {
    if (m.type === 'status' && m.state === 'thinking') bubble.think();
    if (m.type === 'reply') bubble.say(m.text);
    if (m.type === 'result' || (m.type === 'status' && m.state === 'idle' && bubble.mode === 'think')) {
      if (bubble.mode === 'think') bubble.clear();
    }
    if (m.type === 'tool' && m.phase === 'start') a.cards.start(m.id, m.name, m.title, m.detail ?? '', nowS());
    if (m.type === 'tool' && m.phase === 'end') a.cards.finish(m.id, m.ok !== false, nowS());
    if (m.type === 'permission') bubble.alert('!');
  }
  switch (m.type) {
    case 'status': {
      const prev = agentState;
      agentState = m.state;
      if (m.state === 'thinking' && prev !== 'thinking' && a) a.emotions.show('thinking', nowS(), 0.7, 2.5);
      if (m.state === 'waiting' && a) a.emotions.show('surprised', nowS(), 0.5, 1);
      if (m.state === 'error' && a) a.emotions.show('sad', nowS(), 0.8);
      break;
    }
    case 'emote':
      emote(m.tag as EmotionTag, m.intensity ?? 1);
      break;
    case 'session':
      if (m.sessionId !== settings.agentSession) void updateSettings({ agentSession: m.sessionId });
      break;
  }
});

// ---- planner: fire due reminders, alarms and timers ---------------------------------
let planner: Planner = { todos: [], reminders: [] };
void getPlanner().then((p) => (planner = p)).catch(() => {});
onPlannerChanged((p) => (planner = p));

/** A soft two-tone chime (an alarm plays it three times). */
function chime(times: number) {
  try {
    const ctx = new AudioContext();
    for (let i = 0; i < times; i++) {
      for (const [j, freq] of [880, 1320].entries()) {
        const t0 = ctx.currentTime + i * 0.9 + j * 0.22;
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = freq;
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(0.25, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.6);
        o.connect(g).connect(ctx.destination);
        o.start(t0);
        o.stop(t0 + 0.65);
      }
    }
    window.setTimeout(() => void ctx.close(), times * 900 + 800);
  } catch {
    /* no audio: the bubble and notification still show */
  }
}

function announce(r: Reminder) {
  const a = avatar;
  const text = r.kind === 'timer' ? `Time's up! ${r.text}` : r.text;
  bubble.say(text);
  chime(r.kind === 'alarm' ? 3 : 1);
  void shell.notify(r.kind === 'timer' ? 'Timer' : r.kind === 'alarm' ? 'Alarm' : 'Reminder', r.text);
  if (a) {
    a.emotions.show('surprised', nowS(), 0.7, 0.8);
    window.setTimeout(() => a.emotions.show('excited', nowS(), 0.8), 800);
    a.reactions.wave(nowS());
    if (r.kind === 'alarm') window.setTimeout(() => a.reactions.wave(nowS()), 3000);
  }
}

window.setInterval(() => {
  if (DEMO) return;
  const now = Date.now();
  const due = planner.reminders.filter((r) => !r.done && r.at <= now);
  if (!due.length) return;
  for (const r of due) r.done = true; // local copy, so it fires once
  void editPlanner((p) => p.reminders.forEach((r) => due.some((d) => d.id === r.id) && (r.done = true)));
  // Several due at once (e.g. after sleep): announce them one after another.
  due.forEach((r, i) => window.setTimeout(() => announce(r), i * 4000));
}, 1000);

/** Answers the assistant's planner tools (the UI owns the planner data). */
async function answerPlanner(reqId: string, op: string, args: Record<string, unknown>) {
  const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string).trim() : '');
  let ok = true;
  let result = '';
  try {
    if (op === 'list') {
      const p = await getPlanner();
      const todos = p.todos.filter((t) => !t.done);
      const upcoming = p.reminders.filter((r) => !r.done).sort((a, b) => a.at - b.at);
      result = [
        `Local time now: ${new Date().toLocaleString()}`,
        `Open to-dos (${todos.length}):`,
        ...todos.map((t) => `- [${t.id}] ${t.text}`),
        `Upcoming reminders (${upcoming.length}):`,
        ...upcoming.map((r) => `- [${r.id}] ${formatWhen(r.at)} (${r.kind}) ${r.text}`),
      ].join('\n');
    } else if (op === 'add_todo') {
      const text = str('text');
      if (!text) throw new Error('empty to-do');
      let id = '';
      await editPlanner((p) => (id = addTodo(p, text).id));
      result = `Added to-do [${id}] "${text}".`;
      avatar?.reactions.nod(nowS());
    } else if (op === 'complete_todo') {
      const match = str('match').toLowerCase();
      let done = '';
      await editPlanner((p) => {
        const t = p.todos.find((x) => !x.done && (x.id === match || x.text.toLowerCase().includes(match)));
        if (t) {
          t.done = true;
          done = t.text;
        }
      });
      if (!done) {
        ok = false;
        result = `No open to-do matches "${match}".`;
      } else result = `Done: "${done}".`;
    } else if (op === 'add_reminder') {
      const text = str('text');
      const kind = (['reminder', 'alarm', 'timer'].includes(str('kind')) ? str('kind') : 'reminder') as ReminderKind;
      const minutes = typeof args.in_minutes === 'number' ? args.in_minutes : NaN;
      // "YYYY-MM-DDTHH:MM" without a zone parses as local time.
      const at = Number.isFinite(minutes) ? Date.now() + minutes * 60_000 : Date.parse(str('at'));
      if (!Number.isFinite(at)) throw new Error('give in_minutes or at (YYYY-MM-DDTHH:MM, local time)');
      if (at < Date.now() - 60_000) throw new Error(`that time (${new Date(at).toLocaleString()}) is in the past`);
      await editPlanner((p) => addReminder(p, text, at, kind));
      result = `${kind[0].toUpperCase() + kind.slice(1)} set for ${formatWhen(at)}: "${text}".`;
      avatar?.reactions.nod(nowS());
    } else {
      ok = false;
      result = `unknown planner operation ${op}`;
    }
  } catch (e) {
    ok = false;
    result = e instanceof Error ? e.message : String(e);
  }
  sendToAgent({ type: 'planner-result', reqId, ok, result }).catch(() => {});
}

function quickTimer(minutes: number) {
  void editPlanner((p) => addReminder(p, `${minutes} min timer`, Date.now() + minutes * 60_000, 'timer'));
  bubble.say(`Timer set: ${minutes} minutes.`);
  avatar?.reactions.nod(nowS());
}

// ---- hiding at the screen edge: drag her off the side, she tucks away and peeks --------
let peek: { side: -1 | 1; x: number; y: number; w: number; h: number; outX: number; armed: boolean } | null = null;
let peekYaw = 0;

/** Slides the window horizontally (eased), ~30 moves a second. */
async function slideWindow(fromX: number, toX: number, y: number, seconds: number) {
  const steps = Math.max(2, Math.round(seconds * 30));
  for (let i = 1; i <= steps; i++) {
    const p = i / steps;
    const e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
    await shell.moveTo(fromX + (toX - fromX) * e, y);
    await new Promise((r) => window.setTimeout(r, 1000 / 30));
  }
}

/** After a drop: if most of her window is off the screen's side, tuck in and peek. */
async function tuckIfOffEdge(): Promise<boolean> {
  if (codingOn || chatOn) return false;
  const g = await shell.geometry();
  if (!g) return false;
  const visible = Math.min(g.x + g.w, g.monX + g.monW) - Math.max(g.x, g.monX);
  if (visible > g.w * 0.65) return false;
  const side: -1 | 1 = g.x + g.w / 2 < g.monX + g.monW / 2 ? -1 : 1;
  const tuckX = side < 0 ? g.monX - g.w * 0.62 : g.monX + g.monW - g.w * 0.38;
  const outX = side < 0 ? g.monX + 12 : g.monX + g.monW - g.w - 12;
  stroll.stop();
  await slideWindow(g.x, tuckX, g.y, 0.25);
  peek = { side, x: tuckX, y: g.y, w: g.w, h: g.h, outX, armed: false };
  avatar?.emotions.show('shy', nowS(), 0.6, 1.5);
  return true;
}

async function popOut() {
  const p = peek;
  if (!p) return;
  peek = null;
  await slideWindow(p.x, p.outX, p.y, 0.35);
  avatar?.reactions.wave(nowS());
  avatar?.emotions.show('happy', nowS(), 0.8);
}

/** The cursor near the visible part of her (after it first went away) brings her out. */
function peekCursor(c: CursorPos) {
  const p = peek;
  if (!p) return;
  const inY = c.y > -40 && c.y < p.h + 40;
  const near = p.side < 0 ? c.x > p.w * 0.45 && c.x < p.w + 90 : c.x > -90 && c.x < p.w * 0.55;
  if (!p.armed) {
    if (!(near && inY)) p.armed = true; // the cursor has left since she tucked in
    return;
  }
  if (near && inY) void popOut();
}

let characterList: Character[] = [];
const toggle = (key: 'couch' | 'sideTable' | 'lockPosition') => () => {
  const patch: Partial<Settings> = { [key]: !settings[key] };
  if (key === 'sideTable' && !settings.sideTable) patch.couch = true;
  void updateSettings(patch);
};
const STANCE_TEXT: Record<Stance, string> = { relaxed: 'Relax', folded: 'Fold', behind: 'Back', hip: 'Hip', crossed: 'Cross' };
const STANCE_LABEL: Record<Stance, string> = {
  relaxed: 'Relaxed',
  folded: 'Hands folded',
  behind: 'Hands behind back',
  hip: 'Hand on hip',
  crossed: 'Arms crossed',
};

const radial = createRadial(document.body, (): RadialItem[] => {
  const a = avatar;
  const sitting = !!a?.sit.sitting;
  return [
    { label: 'Wave', icon: ICONS.wave, action: () => a?.reactions.wave(nowS()) },
    {
      label: settings.chatMode ? 'Close chat' : 'Chat',
      icon: ICONS.chat,
      active: () => settings.chatMode,
      action: () => void updateSettings({ chatMode: !settings.chatMode, codingMode: false }),
    },
    {
      label: settings.codingMode ? 'Leave coding mode' : 'Coding mode',
      icon: ICONS.code,
      active: () => settings.codingMode,
      action: () => void updateSettings({ codingMode: !settings.codingMode, chatMode: false }),
    },
    lounging
      ? { label: 'Stand up', icon: ICONS.stand, action: stopLounging }
      : sitting
        ? { label: 'Stand up', icon: ICONS.stand, action: standUp }
        : settings.couch
          ? { label: 'Sit on the couch', icon: ICONS.couch, action: startLounging }
          : { label: 'Sit down', icon: ICONS.sit, action: () => void sitDown('below') },
    {
      label: 'Furniture',
      icon: ICONS.couch,
      children: () => [
        { label: settings.couch ? 'Has a couch' : 'No couch', icon: ICONS.couch, active: () => settings.couch, stay: true, action: toggle('couch') },
        { label: settings.sideTable ? 'Side table: on' : 'Side table: off', icon: ICONS.table, active: () => settings.sideTable, stay: true, action: toggle('sideTable') },
      ],
    },
    {
      label: sitting ? 'Sitting pose' : 'Pose',
      icon: ICONS.pose,
      children: () =>
        a?.sit.sitting
          ? [
              { label: 'Hands in lap', text: 'Lap', action: () => a.sit.setStyle('handsInLap', nowS()) },
              { label: 'Hands on the seat', text: 'Seat', action: () => a.sit.setStyle('handsOnSeat', nowS()) },
              ...(lounging ? [] : [{ label: 'Lean back', text: 'Lean', action: () => a.sit.setStyle('leanBack', nowS()) }]),
            ]
          : STANCES.map((st) => ({ label: STANCE_LABEL[st], text: STANCE_TEXT[st], action: () => a?.idle.setStance(st, nowS()) })),
    },
    {
      label: 'Feelings',
      icon: ICONS.heart,
      children: () => [
        ...feelingItems(FEELINGS),
        { label: 'More feelings', text: '•••', children: () => feelingItems(MORE_FEELINGS) },
      ],
    },
    {
      label: 'Character',
      icon: ICONS.character,
      children: () =>
        characterList.map((c) => ({
          label: c.name,
          text: c.name.slice(0, 2),
          color: c.couchColor,
          active: () => c.id === character.id,
          action: () => void updateSettings({ character: c.id }),
        })),
    },
    {
      label: 'Planner',
      icon: ICONS.planner,
      children: () => [
        { label: 'To-do list', text: 'To-do', action: () => void shell.openPlanner('todo') },
        { label: 'Timer: 5 minutes', text: '5m', action: () => quickTimer(5) },
        { label: 'Timer: 25 minutes', text: '25m', action: () => quickTimer(25) },
        { label: 'Reminders and alarms', text: 'Alarm', action: () => void shell.openPlanner('reminders') },
        { label: 'Other timer…', text: 'Timer', action: () => void shell.openPlanner('timer') },
      ],
    },
    ...(codingOn || chatOn
      ? [{ label: holo.collapsed ? 'Show chat' : 'Hide chat', icon: ICONS.chat, action: () => holo.setCollapsed(!holo.collapsed) }]
      : []),
    {
      label: 'More',
      icon: ICONS.more,
      children: () => [
        {
          label: settings.lockPosition ? 'Unlock position' : 'Lock position',
          icon: settings.lockPosition ? ICONS.lock : ICONS.unlock,
          active: () => settings.lockPosition,
          stay: true,
          action: toggle('lockPosition'),
        },
        { label: 'Hide Eyecandy', icon: ICONS.hide, action: () => void shell.hide() },
        { label: 'Settings', icon: ICONS.settings, action: () => void shell.openSettings() },
        { label: 'Quit Eyecandy', icon: ICONS.power, danger: true, confirm: true, action: () => void shell.quit() },
      ],
    },
  ];
}, () => ({ text: character?.name ?? '', color: character?.couchColor }));

// Scroll over her to resize (saved shortly after the wheel stops).
let pendingScale: number | null = null;
let scaleTimer = 0;
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const base = pendingScale ?? settings.scale;
    pendingScale = Math.min(2, Math.max(0.5, Math.round((base - Math.sign(e.deltaY) * 0.05) * 100) / 100));
    window.clearTimeout(scaleTimer);
    scaleTimer = window.setTimeout(() => {
      void updateSettings({ scale: pendingScale! });
      pendingScale = null;
    }, 180);
  },
  { passive: false },
);
// M opens the menu (when her window has focus).
window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).closest?.('input, textarea')) return;
  if ((e.key === 'm' || e.key === 'M') && !radial.isOpen()) radial.open(canvas.clientWidth / 2, canvas.clientHeight * 0.42);
});

setupInteraction(canvas, {
  hitTest: (x, y) => avatar?.hits.hitTest(x, y) ?? null,
  headCircle: () => avatar?.hits.headCircle() ?? null,
  reactionsEnabled: () => settings.reactions,
  dragLocked: () => settings.lockPosition,
  isHeld: () => avatar?.grab.held ?? false,
  pat: (at) => {
    avatar?.mood.pat();
    avatar?.reactions.pat(nowS(), at);
  },
  poke: (at) => {
    avatar?.mood.poke();
    avatar?.reactions.poke(nowS(), at);
  },
  wave: () => avatar?.reactions.wave(nowS()),
  grab: (hit) => {
    touched();
    // At her desk she stays seated: dragging just moves the window (chair and all).
    if (codingOn) return;
    standUp();
    stopLounging(); // picked up off the couch: it pops away
    stroll.stop();
    stroll.postpone(30, nowS());
    peek = null;
    avatar?.mood.carried();
    avatar?.grab.begin(hit.point, nowS());
  },
  release: () => {
    const a = avatar;
    if (!a?.grab.held) return;
    a.grab.release(nowS(), { quiet: true });
    touched();
    // Dropped off the side of the screen? Tuck in and peek. On a window's top edge
    // (or the screen bottom)? Sit there. Otherwise land.
    void tuckIfOffEdge().then(async (tucked) => {
      if (tucked) return;
      const sat = await sitDown('near');
      if (!sat) a.reactions.land(nowS());
    });
  },
  startWindowDrag: () => {
    const ok = startWindowDrag();
    if (ok) avatar?.grab.nativeDragStarted(nowS());
    return ok;
  },
  openMenu: (x, y, right) => radial.open(x, y, right),
  closeMenu: () => radial.close(),
});

canvas.addEventListener('pointerdown', touched);
canvas.addEventListener('pointermove', () => {
  touched();
  // The pointer over her: she stops to look.
  if (stroll.walking) {
    stroll.stop();
    stroll.postpone(20, nowS());
  }
});

onCursor((p) => {
  lastCursor = p;
  peekCursor(p);
  avatar?.look.setCursor(p);
});
onWindowMoved((x) => avatar?.grab.windowMoved(x, nowS()));
shell.listen('perch-lost', () => {
  const a = avatar;
  if (!a?.sit.sitting) return;
  a.sit.end();
  a.face.show('surprised', 1, 0.8, nowS());
  a.reactions.land(nowS());
});
shell.listen('avatar-hide', () => void popTo(0, 0.22));
shell.listen('avatar-show', () => void popTo(1, 0.45));
shell.listen('model-info-request', () => {
  if (avatar) void shell.emit('model-info', avatar.info);
});

async function start() {
  settings = await getSettings();
  if (DEMO) {
    // `&couch` / `&table` in the demo URL bring out the furniture.
    const q = new URLSearchParams(location.search);
    settings = { ...settings, couch: q.has('couch') || q.has('table'), sideTable: q.has('table') };
  }
  fps.setVisible(settings.showFps);
  onSettingsChanged((next) => {
    const prev = settings;
    settings = next;
    fps.setVisible(next.showFps);
    // Coding and chat mode replace each other.
    if (next.codingMode && next.chatMode) {
      void updateSettings(prev.codingMode ? { codingMode: false } : { chatMode: false });
      return;
    }
    if (next.chatMode !== prev.chatMode && !next.codingMode) setChat(next.chatMode);
    if (next.codingMode !== prev.codingMode) {
      if (next.codingMode) chatOn = false;
      setCoding(next.codingMode);
    }
    else if (
      codingOn &&
      (next.agentCwd !== prev.agentCwd || next.agentModel !== prev.agentModel || next.desktopControl !== prev.desktopControl)
    ) {
      configureAgent();
      holo.show(character.name, next.agentCwd || '~', character.couchColor);
    }
    if (next.character !== prev.character) refreshCharacter(true).then(configureAgent).catch(showError);
    else if (next.couch !== prev.couch || next.sideTable !== prev.sideTable) {
      syncFurniture();
      // Turning the couch (or table) on from the menu means "sit on it now".
      if ((next.couch && !prev.couch) || (next.sideTable && !prev.sideTable)) startLounging();
    }
  });
  onCharactersChanged(() => refreshCharacter(false).catch(showError));
  characterList = await listCharacters();
  character = findCharacter(characterList, settings.character);
  if (DEMO && new URLSearchParams(location.search).has('coding')) settings = { ...settings, codingMode: true };
  if (DEMO) {
    // `&model=models/x.vrm` loads a specific bundled model in the pose demo.
    const m = new URLSearchParams(location.search).get('model');
    if (m) character = { ...character, model: { kind: 'bundled', path: m } };
  }
  await mount(character.model);
  if (settings.codingMode) setCoding(true);
  else if (settings.chatMode) setChat(true);

  if (import.meta.env.DEV && location.search.includes('demo=') && avatar) {
    const { runDemo } = await import('./debug/demo');
    const q = new URLSearchParams(location.search);
    // `&cursor=x,y` (window CSS px) places a pretend cursor for the reach demo.
    const c = q.get('cursor')?.split(',').map(Number);
    if (c?.length === 2) lastCursor = { x: c[0], y: c[1] };
    // `&agent=thinking|working|waiting` fakes the assistant state; `&walk=1|-1`
    // walks in place; `&gear=visor|headband` picks the focus gear.
    const ag = q.get('agent') as AgentState | null;
    if (ag) agentState = ag;
    const wk = q.get('walk');
    if (wk) stroll.demoWalk(Number(wk));
    if (q.has('nocolliders')) avatar.cloth.demoNoColliders(avatar.vrm, !q.has('nothighs'));
    if (q.has('clothlog')) {
      const c = avatar.cloth;
      window.setTimeout(() => console.log('[demo] skirt joints inside thighs', JSON.stringify(c.insideThighs())), 0);
    }
    // `&tool=kind` starts a fake tool job: run | download | copy | git | search | read
    const tool = q.get('tool');
    if (tool) {
      const fake: Record<string, [string, string]> = {
        run: ['Bash', 'npm run build'],
        download: ['Bash', 'curl -O https://example.com/data.zip'],
        copy: ['Bash', 'cp src/a.ts src/b.ts'],
        git: ['Bash', 'git merge feature'],
        search: ['Grep', 'TODO'],
        read: ['Read', 'src/main.ts'],
      };
      const [n, d] = fake[tool] ?? ['Bash', tool];
      avatar.cards.start('demo', n, d, d, 100);
    }
    const act = q.get('act');
    if (act) avatar.life.demoAct(act, 100);
    const gr = q.get('gear') as Settings['focusGear'] | null;
    if (gr) settings = { ...settings, focusGear: gr };
    // `&emote=tag` shows an emotion at the start of the demo.
    const em = q.get('emote') as EmotionTag | null;
    if (em) avatar.emotions.show(em, 100);
    runDemo(avatar, () => renderer.setAnimationLoop(null), frame);
    if (q.has('cardlog')) {
      const cs = (avatar.cards as unknown as { cards: Array<{ mesh: THREE.Mesh }> }).cards;
      console.log('[demo] cards', cs.length, JSON.stringify(cs.map((c) => ({ p: c.mesh.getWorldPosition(new THREE.Vector3()).toArray().map((v) => +v.toFixed(2)), o: (c.mesh.material as THREE.MeshBasicMaterial).opacity.toFixed(2), vis: c.mesh.visible, parentVis: c.mesh.parent?.visible }))));
    }
    if (q.has('menu')) {
      radial.open(canvas.clientWidth / 2, canvas.clientHeight * 0.42);
      // Optionally open a submenu by its position in the ring (0 = top).
      const sub = q.get('menu');
      if (sub) window.setTimeout(() => document.querySelectorAll<HTMLButtonElement>('.radial-item')[Number(sub)]?.click(), 50);
    }
    return;
  }

  let last = performance.now();
  renderer.setAnimationLoop((nowMs) => {
    if (!avatar) return;
    // Cap the idle rate; run at full rate while she is held.
    const cap = avatar.grab.held ? 60 : settings.fps;
    if (nowMs - last < 1000 / cap - 2) return;
    const dt = Math.min((nowMs - last) / 1000, 0.1);
    last = nowMs;
    frame(nowMs / 1000, dt);
    fps.tick(nowMs);
  });
}

const reachRay = new THREE.Raycaster();
const reachPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
/** The cursor on a plane a little in front of her chest (world space), or null. */
function cursorInFront(a: Avatar): THREE.Vector3 | null {
  if (!lastCursor) return null;
  const ndc = new THREE.Vector2(
    (lastCursor.x / canvas.clientWidth) * 2 - 1,
    -(lastCursor.y / canvas.clientHeight) * 2 + 1,
  );
  reachRay.setFromCamera(ndc, camera);
  const chest = a.vrm.humanoid.getNormalizedBoneNode('upperChest') ?? a.vrm.humanoid.getNormalizedBoneNode('spine');
  const z = (chest?.getWorldPosition(new THREE.Vector3()).z ?? 0) + 0.25 * (framing.height / 1.6);
  reachPlane.constant = -z;
  return reachRay.ray.intersectPlane(reachPlane, new THREE.Vector3());
}

/** One animation step: build the pose from every layer, then render. */
function frame(now: number, dt: number) {
  const a = avatar;
  if (!a) return;
  a.pose.reset();
  const wall = performance.now() / 1000;
  a.rig.scale.setScalar(Math.max(0.001, popScale(wall)));
  furniture.scale.setScalar(Math.max(0.001, furnitureScale(wall)));
  furniture.visible = furniture.scale.x > 0.002;
  codingProps.scale.setScalar(Math.max(0.001, codingScale(wall)));
  codingProps.visible = codingProps.scale.x > 0.002;
  // The hover chair bobs gently, and she floats with it.
  popper.position.y = codingOn ? Math.sin(wall * 1.6) * 0.012 * (framing.height / 1.6) : 0;
  // In coding mode she appears in the left part of the window, the display takes the
  // right: shift the view (not her body, which would swing her skirt and hair).
  const panelPx = codingOn ? 460 : chatOn ? 380 : 0;
  const targetShift = -panelPx / 2; // display on the left, she on the right
  if (Math.abs(targetShift - viewShift) > 0.3) {
    viewShift += (targetShift - viewShift) * Math.min(1, dt * 6);
    applyViewShift();
    camera.updateProjectionMatrix();
  }
  a.idle.seated = a.sit.seated;
  a.idle.update(now, dt, a.pose, a.face, a.grab.held || a.reactions.isBusy());
  a.sit.handsFree = codingOn;
  a.sit.update(now, dt, a.pose, character.behaviour.energy);
  // Coding mode: where she looks and what her hands do come from her desk life.
  const wallNow = performance.now() / 1000;
  const desk = codingOn && !a.grab.held ? a.life.update(now, dt, a.pose, agentState, wallNow < userTypingUntil) : null;
  if (desk?.attention) bubble.alert('!');
  a.look.update(dt, a.pose, {
    eyes: settings.eyeTracking,
    head: settings.headFollow,
    headWeight: (a.grab.held ? 0.3 : 1) * character.behaviour.headFollow,
    gaze: a.emotions.gaze(now),
    focus: desk
      ? desk.focus === 'keys' && a.typing.pausing
        ? 'panel'
        : desk.focus
      : chatOn && (wallNow < userTypingUntil || agentState === 'thinking' || agentState === 'working')
        ? 'panel'
        : chatOn && agentState === 'waiting'
          ? 'user'
          : null,
  });
  a.reactions.update(now, a.pose);
  a.emotions.update(now, a.pose);
  const idleFor = performance.now() / 1000 - lastInteraction;
  if (a.reach.holding) a.mood.holdingCursor(dt);
  a.mood.update(now, dt, idleFor, a.face, a.emotions, a.grab.held || a.reactions.isBusy());
  a.reach.update(now, dt, a.pose, cursorInFront(a), settings.reachCursor && !a.grab.held && !codingOn);
  // Holo cards for the assistant's work: she handles them; typing yields those hands.
  a.cards.accent = character.couchColor === '#3d4466' ? '#5fe3ff' : character.couchColor;
  a.cards.setScale(framing.height / 1.6);
  const chestBone =
    a.vrm.humanoid.getNormalizedBoneNode('upperChest') ??
    a.vrm.humanoid.getNormalizedBoneNode('chest') ??
    a.vrm.humanoid.getNormalizedBoneNode('spine');
  const cardHands = a.cards.update(now, dt, a.pose, chestBone ? chestBone.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 1.2, 0));
  const handsBusy = {
    left: Math.max(desk?.handsBusy.left ?? 0, cardHands.left),
    right: Math.max(desk?.handsBusy.right ?? 0, cardHands.right),
  };
  a.typing.update(now, dt, a.pose, keyboard, codingOn && !a.grab.held, desk?.typing ?? 0, handsBusy);
  const yawBefore = popper.rotation.y;
  if (desk) {
    // Turned a little toward the display (screen left = her right), plus spins/swivels.
    const wantYaw = DESK_YAW + desk.yaw;
    popper.rotation.y += (wantYaw - popper.rotation.y) * Math.min(1, dt * 8);
  }
  // Keep skirts and hair calm while the chair turns or she sits down / stands up.
  const yawSpeed = dt > 0 ? Math.abs(popper.rotation.y - yawBefore) / dt : 0;
  const sitting = a.sit.seated > 0.01 && a.sit.seated < 0.99 ? 0.8 : 0;
  a.cloth.update(dt, Math.max(yawSpeed / 2.5, sitting), a.sit.seated, popper.rotation.y);
  // Focus gear while the assistant thinks or works.
  a.gear.setKind(settings.focusGear, character.couchColor);
  a.gear.update(dt, codingOn && (agentState === 'thinking' || agentState === 'working') && !a.grab.held);
  // Strolling (idle, standing, not busy).
  const canStroll =
    !DEMO && settings.stroll && !codingOn && !chatOn && !peek && !lounging && !a.sit.sitting && !a.grab.held && !radial.isOpen() && !DEMO && !a.reactions.isBusy();
  if (canStroll) void stroll.maybeStart(now, character.behaviour.energy);
  else if (stroll.walking && !DEMO) stroll.stop();
  const pxPerMetre = canvas.clientHeight / (framing.height * MARGIN);
  stroll.update(now, dt, a.pose, pxPerMetre);
  // In chat mode she stands turned a little toward the panel on the left.
  if (!a.grab.held) {
    chatYaw += ((chatOn && !stroll.walking ? -0.35 : 0) - chatYaw) * Math.min(1, dt * 3);
    peekYaw += ((peek ? -peek.side * 0.75 : 0) - peekYaw) * Math.min(1, dt * 4);
    a.rig.rotation.y = stroll.yaw + chatYaw + peekYaw;
    if (peek) {
      // Lean out to look, then back.
      const lean = Math.max(0, Math.sin(now * 0.9)) * 0.18;
      a.pose.add('spine', 0, 0, peek.side * lean);
      a.pose.add('neck', 0, 0, peek.side * lean * 0.5);
    }
  }
  autonomy(now);
  const worldPerPx = (framing.height * MARGIN) / (canvas.clientHeight * window.devicePixelRatio);
  a.grab.update(now, dt, a.pose, worldPerPx, settings.swing);
  a.pose.apply(a.vrm);
  const busy = a.reactions.armsBusy(now);
  const held = a.grab.held ? 1 : 0;
  a.ik.solve({ left: Math.max(busy.left, held), right: Math.max(busy.right, held) });
  a.face.update(now, dt);
  a.vrm.update(dt);
  const hs = headOnScreen(a);
  bubble.anchor(hs.x, hs.y);
  renderer.render(scene, camera);
}

start().catch(showError);
