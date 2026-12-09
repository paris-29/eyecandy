import './ui/avatar.css';
import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { disposeAvatar, loadAvatar } from './avatar/load';
import { Idle } from './avatar/idle';
import { ArmIK } from './avatar/ik';
import { Sit } from './avatar/sit';
import { Reach } from './avatar/reach';
import { Emotions, EMOTIONS, type EmotionTag } from './avatar/emotions';
import { EMOTION_FOR_POSE, MOOD_POSE_INFO, MoodPoses, POSE_FOR_EMOTION, type MoodPose } from './avatar/moodPoses';
import { applyTheme } from './shared/theme';
import { settingsCommand } from './shared/chatCommands';
import { Mood } from './avatar/mood';
import { createLookAt } from './avatar/lookAt';
import { createHitTester } from './avatar/hit';
import { Face } from './avatar/face';
import { Pose } from './avatar/pose';
import { Reactions } from './avatar/reactions';
import { Grab } from './avatar/grab';
import { onCursor, onWindowMoved, shell, startWindowDrag, suppressNativeContextMenu, type CursorPos } from './bridge';
import type { Geometry } from './bridge';
import { createFpsMeter } from './debug/fps';
import { setupInteraction } from './interaction';
import { DEFAULTS, getSettings, onSettingsChanged, switchProfile, updateSettings, type Settings } from './shared/settings';
import { modelInfo, type ModelInfo } from './shared/modelInfo';
import { BUILTINS, findCharacter, listCharacters, onCharactersChanged, STANCES, type Character, type Fidget, type ModelRef, type Stance } from './shared/characters';
import { createEffects } from './ui/effects';
import { createRadial, ICONS, type RadialItem } from './ui/radial';
import { buildCouch, buildHoloKeyboard, buildHoverChair, buildSideTable } from './avatar/furniture';
import { Typing } from './avatar/typing';
import { Stroll } from './avatar/stroll';
import { CodingLife } from './avatar/codingLife';
import { ClothCalm } from './avatar/cloth';
import { createBubble } from './ui/bubble';
import { addJob, addReminder, addTodo, describeSchedule, editPlanner, formatWhen, getPlanner, nextRun, onPlannerChanged, parseSchedule, type Job, type Planner, type Reminder, type ReminderKind } from './shared/planner';
import { HoloCards } from './avatar/holoCards';
import { createHolo } from './ui/holo';
import { onAgent, sendToAgent } from './agent/client';
import type { AgentState, SessionItem, VoiceConfig, VoiceState } from '@eyecandy/protocol';
import { VoicePlayer } from './voice/player';
import { Headphones } from './avatar/headphones';
import { Antics, type Antic } from './avatar/antics';
import { onMedia, type Media } from './shared/media';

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
let lastCanvasW = 0;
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
  life: CodingLife;
  cloth: ClothCalm;
  cards: HoloCards;
  phones: Headphones;
  antics: Antics;
  /** Mood poses: peace sign, cheer, arms crossed... held for a few seconds. */
  poses: MoodPoses;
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

/**
 * A soft contact shadow under her feet (or her hover chair), so she stands on the desktop
 * instead of floating over it. Lives in `popper` (pops with her; stays put while she swings).
 */
const groundShadow = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(0,0,0,0.62)');
  grd.addColorStop(0.45, 'rgba(0,0,0,0.32)');
  grd.addColorStop(0.75, 'rgba(0,0,0,0.1)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const mat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = -1;
  return m;
})();
popper.add(groundShadow);
let shadowFloor = 0;
/** Coding mode: how far she and the chair are raised so her shoes stay in the window (m). */
let codingLift = 0;
let codingLiftWant = 0;
const footProbe = new THREE.Vector3();
/** The lift that puts her lowest foot (plus the shoe under the bone) just above the window's bottom. */
function liftForFeet(a: { vrm: VRM }): number {
  const k = framing.height / 1.6;
  let low = Infinity;
  for (const bone of ['leftToes', 'rightToes', 'leftFoot', 'rightFoot'] as const) {
    const node = a.vrm.humanoid.getRawBoneNode(bone);
    if (node) low = Math.min(low, node.getWorldPosition(footProbe).y);
  }
  if (!Number.isFinite(low)) return 0;
  const sole = low - 0.075 * k;
  const viewBottom = camera.position.y - (framing.height * MARGIN) / 2;
  // Measured with the current lift applied: the lift needed without it, never negative.
  return Math.max(0, viewBottom + 0.02 * k - (sole - codingLift));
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
    avatar.cards.clear();
    avatar.phones.dispose();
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
  shadowFloor = bounds.min.y + 0.003;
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
    life: new CodingLife(ik, face, emotions, reactions),
    cloth: new ClothCalm(vrm),
    poses: new MoodPoses(ik),
    cards: new HoloCards(popper, ik, camera),
    antics: new Antics({
      hearts: () => avatar && effects.hearts((({ x, y }) => ({ x, y: y + 30 }))(headOnScreen(avatar))),
      note: () => avatar && effects.notes(headOnScreen(avatar)),
      say: (t) => {
        if (!player.speaking) bubble.say(t);
      },
    }),
    phones: Object.assign(new Headphones(vrm, scene), {
      onNote: () => {
        const h = avatar ? headOnScreen(avatar) : { x: canvas.clientWidth / 2, y: 80 };
        effects.notes(h);
      },
    }),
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
  // A clear feeling comes with a matching pose (a peace sign, arms crossed...).
  const kind = POSE_FOR_EMOTION[tag];
  if (kind && intensity >= 0.6) strikePose(kind, 2.5 + 2 * intensity);
  touched();
}
/** Strikes a mood pose if her body is free for it; false when it does not fit right now. */
function strikePose(kind: MoodPose, hold = 4): boolean {
  const a = avatar;
  if (!a || !settings.moodPoses) return false;
  if (codingOn || a.grab.held || peek || stroll.walking || a.antics.handsBusy.left || a.antics.handsBusy.right) return false;
  if (!MoodPoses.fits(kind, a.sit.sitting || lounging)) return false;
  a.poses.strike(kind, nowS(), hold);
  return true;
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
/** Radial "Strike a pose": the standing poses first, the rest under "More". */
const POSE_RING: Array<[MoodPose, string]> = [
  ['peace', '✌'],
  ['cheer', 'Yay'],
  ['hipsBoth', 'Hips'],
  ['pout', 'Hmph'],
  ['thinker', 'Hmm'],
  ['behindHead', 'Chill'],
  ['shy', 'Shy'],
];
const MORE_POSES: Array<[MoodPose, string]> = [
  ['rubEyes', 'Zzz'],
  ['hug', 'Hug'],
  ['cheeks', 'Oh!'],
  ['scratch', '??'],
  ['lean', 'Meh'],
];
function poseItems(list: Array<[MoodPose, string]>): RadialItem[] {
  return [
    ...list.map(([kind, text]): RadialItem => ({
      label: MOOD_POSE_INFO[kind].label,
      text,
      stay: true,
      action: () => {
        if (strikePose(kind, 4)) avatar?.emotions.show(EMOTION_FOR_POSE[kind], nowS(), 0.8, 4.5);
      },
    })),
    ...(list === POSE_RING ? [{ label: 'More poses', text: '•••', children: () => poseItems(MORE_POSES) }] : []),
  ];
}

// ---- voice ------------------------------------------------------------------------------
const player = new VoicePlayer();
let voiceState: VoiceState = 'off';
const micIndicator = Object.assign(document.createElement('div'), { className: 'mic-indicator', hidden: true });
micIndicator.innerHTML = '<i></i><span></span>';
document.body.appendChild(micIndicator);

function voiceConfig(): VoiceConfig {
  return {
    enabled: settings.voiceEnabled,
    wakeWord: settings.wakeWord,
    conversation: settings.voiceConversation,
    speakReplies: settings.speakReplies,
    voice: character.voice.id,
    speed: character.voice.speed,
    names: [character.name, ...settings.wakeNames],
    muted: settings.micMuted,
  };
}
let voiceSent = '';
function configureVoice() {
  const cfg = voiceConfig();
  const key = JSON.stringify(cfg);
  // Only start the sidecar for voice once voice has been turned on.
  if (key === voiceSent || (!cfg.enabled && !voiceSent)) return;
  voiceSent = key;
  if (cfg.enabled) configureAgent();
  sendToAgent({ type: 'voice-config', config: cfg }).catch((e) => console.warn('voice:', e));
}
/** Talk pressed while voice was off: turn it on, then listen once it is ready. */
let talkWhenReady = false;
function talk() {
  if (!settings.voiceEnabled) {
    talkWhenReady = true;
    bubble.say('Turning my voice on… the first time I need a few minutes to download it.');
    void updateSettings({ voiceEnabled: true });
    return;
  }
  player.stop();
  sendToAgent({ type: 'talk' }).catch(() => {});
}
/** Esc: she stops talking (and stops listening). */
function hush() {
  player.stop();
  if (settings.voiceEnabled) sendToAgent({ type: 'stop-speaking' }).catch(() => {});
}
/** Voice states in which she is attending to you (hand to ear, eyes on you). */
const attentive = () => voiceState === 'listening' || voiceState === 'hearing';
/** The chat panel is on screen (captions would repeat it). */
const panelVisible = () => (codingOn || chatOn) && !holo.collapsed;

function showVoiceState(state: VoiceState, mic: boolean, detail?: string, progress?: number) {
  const prev = voiceState;
  voiceState = state;
  if (talkWhenReady && (state === 'idle' || state === 'wake')) {
    talkWhenReady = false;
    sendToAgent({ type: 'talk' }).catch(() => {});
    return showVoiceState('listening', true);
  }
  if (state === 'error') talkWhenReady = false;
  const label = micIndicator.querySelector('span')!;
  micIndicator.className = `mic-indicator ${state}`;
  const busy = state === 'downloading' || state === 'loading';
  micIndicator.classList.toggle('busy', busy);
  // The red dot shows while she is actually listening to you (not while she only waits
  // for her name: you asked for that label to go).
  micIndicator.hidden = !((mic && state !== 'wake') || busy || state === 'error');
  const name = character.name;
  label.textContent =
    state === 'downloading'
      ? `${detail ?? 'Downloading voice'} ${Math.round((progress ?? 0) * 100)}%`
      : state === 'loading'
        ? 'Loading voice…'
        : state === 'error'
          ? `Voice: ${detail ?? 'error'}`
          : state === 'wake'
            ? `Listening for "Hey ${name}"`
            : state === 'listening'
              ? 'Listening'
              : state === 'hearing'
                ? 'Hearing you'
                : state === 'transcribing'
                  ? 'Mic on'
                  : 'Mic on · talk to interrupt';
  if (state === 'listening' && prev !== 'hearing') bubble.listen();
  if (state === 'transcribing' || state === 'replying') bubble.think();
  if ((state === 'wake' || state === 'idle') && (prev === 'listening' || prev === 'hearing' || prev === 'transcribing')) bubble.clear();
  if (state === 'hearing') avatar?.reactions.nod(nowS());
  holo.setVoice(true, state === 'listening' || state === 'hearing', mic);
}

// ---- music: headphones on while you play something -----------------------------------------
let media: Media = { playing: false, player: '', artist: '', title: '' };
/** When music last played (s, performance clock): short pauses keep the headphones on. */
let musicLastPlayed = -Infinity;
/** Beat period (s) for her groove; no tempo is known, so a common pop tempo. */
const BEAT = 60 / 112;
onMedia((m) => {
  const song = m.title && m.title !== media.title;
  media = m;
  if (m.playing) musicLastPlayed = performance.now() / 1000;
  sendContext();
  // A new song: she names it (unless the chat panel is showing or she is talking).
  if (m.playing && song && settings.music && !panelVisible() && !player.speaking && voiceState !== 'listening') {
    window.setTimeout(() => bubble.say(`♪ ${m.title}${m.artist && !m.title.includes(m.artist) ? ` · ${m.artist}` : ''}`), 1600);
  }
});
const musicOn = () => settings.music && (media.playing || performance.now() / 1000 - musicLastPlayed < 15);

// ---- coding mode: hover chair, holo keyboard, holographic display, agent ----------------
let agentState: AgentState = 'stopped';
let userTypingUntil = 0;
let codingOn = false;
/** Chat mode: talk to the assistant without the coding desk. */
let chatOn = false;
/** Chat mode with the chat in its own window (she sits on it), not the panel beside her. */
const chatWin = () => chatOn && settings.chatWindow;
/** Chat mode with the panel inside her window. */
const chatPanel = () => chatOn && !settings.chatWindow;
let keyboard: THREE.Object3D | null = null;

const holo = createHolo(document.body, {
  send: (text) => {
    touched();
    lastUserMessage = wallS();
    avatar?.reactions.nod(nowS());
    sendToAgent({ type: 'user', text }).catch((e) => holo.note(String(e)));
  },
  interrupt: () => {
    hush();
    void sendToAgent({ type: 'interrupt' }).catch(() => {});
  },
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
  talk: () => talk(),
  mute: (m) => void updateSettings({ micMuted: m }),
  collapsed: (c) => {
    if (!c && poppedOut) return popBackIn(true);
    void updateSettings({ chatCollapsed: c });
  },
  sessions: () => void sendToAgent({ type: 'sessions' }).catch((e) => holo.note(String(e))),
  resume: (it) => void continueSession(it),
  files: (query) => void sendToAgent({ type: 'files', query, cwd: settings.agentCwd }).catch(() => {}),
  command: (name, arg) => {
    const r = settingsCommand(name, arg, settings);
    if (r !== null) return r;
    if (name === 'talk') {
      talk();
      return;
    }
    if (name === 'popout') {
      if (!codingOn) return false;
      void popOutChat();
      return 'The chat opens in its own window; close it to bring it back here.';
    }
    return false;
  },
});

// ---- coding mode: the chat popped out into its own window ---------------------------------
let poppedOut = false;
async function popOutChat() {
  if (!codingOn || poppedOut) return;
  const g = await shell.geometry();
  if (!g) return;
  poppedOut = true;
  holo.setCollapsed(true);
  // Beside her desk on the left, standing on the same floor as her window.
  const left = Math.max(g.workX + 8, g.x - 470);
  await shell.openChat(left, Math.min(g.workY + g.workH - 8, g.y + g.h));
  await shell.raiseChat();
}
/** The popped-out chat closed (or coding mode ended): the panel comes back. */
function popBackIn(closeWindow: boolean) {
  if (!poppedOut) return;
  poppedOut = false;
  if (closeWindow) void shell.closeChat();
  holo.setCollapsed(settings.chatCollapsed);
}

// ---- Continue: earlier sessions -------------------------------------------------------------
/** Fills the panel: the current session's earlier messages, or a pick-up card. */
function loadPanel() {
  if (settings.agentSession) sendToAgent({ type: 'history', sessionId: settings.agentSession }).catch(() => {});
  else sendToAgent({ type: 'sessions' }).catch(() => {});
}
/** Switches to an earlier session (and its project folder) and shows what was said. */
async function continueSession(it: SessionItem) {
  holo.clear();
  holo.note(`Continuing “${it.title}”…`);
  settings = await updateSettings({ agentSession: it.id, agentCwd: it.cwd });
  configureAgent();
  if (!chatWin()) holo.show(character.name, it.cwd, character.couchColor, chatOn && !codingOn);
  sendToAgent({ type: 'history', sessionId: it.id }).catch(() => {});
}

function agentConfig() {
  return {
    cwd: settings.agentCwd,
    name: character.name,
    persona: character.persona,
    model: settings.agentModel,
    provider: settings.provider,
    baseUrl: settings.providerUrl,
    systemPrompt: settings.systemPrompt,
    profile: settings.profiles.find((p) => p.id === settings.activeProfile)?.name,
    mcpServers: settings.mcpServers.filter((m) => m.enabled).map(({ enabled: _e, ...m }) => m),
    tools: settings.tools,
    access: settings.access,
    desktopControl: settings.desktopControl,
    resume: settings.agentSession ?? undefined,
  };
}
function configureAgent() {
  if (!codingOn && !chatOn && !settings.voiceEnabled) return;
  sendToAgent({ type: 'config', config: agentConfig() }).catch((e) => holo.note(String(e)));
  sendContext();
}
/** Tells the assistant what is going on around her (sent with each message it gets). */
let contextSent = '';
function sendContext() {
  if (!codingOn && !chatOn && !settings.voiceEnabled) return;
  const data: Record<string, string> = {
    mode: codingOn ? 'coding' : chatOn ? 'chat' : 'normal',
    music: media.playing ? `${media.title || 'something'}${media.artist ? ` by ${media.artist}` : ''}` : 'none',
  };
  if (peek) data.you = 'hiding at the screen edge';
  const key = JSON.stringify(data);
  if (key === contextSent) return;
  contextSent = key;
  sendToAgent({ type: 'context', data }).catch(() => {});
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
    if (peek) void popOut();
    stopLounging();
    standUp();
    stroll.stop();
    syncCodingProps();
    popCoding(1);
    a.sit.begin(nowS(), true);
    a.sit.setStyle('handsInLap', nowS());
    holo.show(character.name, settings.agentCwd || '~', character.couchColor);
    holo.setWindowControls({ popout: true });
    holo.setSession(settings.agentModel, settings.agentCwd);
    configureAgent();
    loadPanel();
  } else {
    popBackIn(true);
    holo.setWindowControls({});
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
    if (peek) void popOut();
    stopLounging();
    standUp();
    stroll.stop();
    configureAgent();
    if (settings.chatWindow) void openChatWindow();
    else {
      holo.show(character.name, settings.agentCwd || '~', character.couchColor, true);
      holo.setWindowControls({});
      holo.setSession(settings.agentModel, settings.agentCwd);
      if (!codingOn) loadPanel();
    }
  } else if (!codingOn) {
    holo.hide();
    bubble.clear();
    void shell.closeChat();
  } else void shell.closeChat();
}

/** Opens the chat window standing beside her, then she jumps onto its top edge. */
async function openChatWindow() {
  const a = avatar;
  const g = await shell.geometry();
  if (!a || !g) return;
  const feet = g.y + Math.min(g.h, boneOnScreen(a, 'hips').y + (g.h - boneOnScreen(a, 'hips').y) * 0.9);
  // Stand on the ground first, so the window opens on the floor beside her.
  const ground = g.workY + g.workH;
  // The chat (440 px wide) opens to her left and stays on screen; she ends up on its top right.
  const CHAT_W = 440;
  const left = Math.max(g.workX + 8, Math.min(g.workX + g.workW - CHAT_W - 8, g.x + headOnScreen(a).x - CHAT_W * 0.8));
  await shell.openChat(left, Math.min(ground - 8, Math.max(feet, g.workY + 560)));
  for (let i = 0; i < 12 && chatOn; i++) {
    await new Promise((r) => window.setTimeout(r, 250));
    if ((await shell.perchTargets()).some((l) => l.chat)) break;
  }
  if (chatOn && (await hopOntoWindow(true))) await shell.raiseChat();
}

onAgent((m) => {
  if (m.type === 'planner-request') {
    void answerPlanner(m.reqId, m.op, m.args);
    return;
  }
  if (m.type === 'avatar-request') {
    void answerAvatar(m.reqId, m.op, m.args);
    return;
  }
  if (m.type === 'voice-state') {
    showVoiceState(m.state, m.mic, m.detail, m.progress);
    return;
  }
  if (m.type === 'speech') {
    // Captions follow her voice, sentence by sentence, when the panel is not showing.
    player.enqueue(m.wav, () => {
      if (!panelVisible()) bubble.say(m.text);
    });
    return;
  }
  if (m.type === 'sessions') {
    holo.showSessions(m.items);
    return;
  }
  if (m.type === 'history') {
    if (m.sessionId !== settings.agentSession) return;
    holo.history(m.items);
    // Nothing earlier (or it could not be read): offer the other sessions instead.
    if (!m.items.length) sendToAgent({ type: 'sessions' }).catch(() => {});
    return;
  }
  if (m.type === 'files') {
    holo.showFiles(m.query, m.items);
    return;
  }
  if (m.type === 'job-result') {
    routineDone(m);
    return;
  }
  if (m.type === 'job-started') {
    routinesRunning.add(m.id);
    return;
  }
  if (m.type === 'speech-stop') {
    player.stop();
    return;
  }
  if (m.type === 'heard') {
    touched();
    player.ack();
    holo.heard(m.text);
    avatar?.reactions.nod(nowS());
    return;
  }
  holo.handle(m);
  const a = avatar;
  // Her feelings follow the work: a long task done well, or one that failed.
  if (m.type === 'status' && (m.state === 'thinking' || m.state === 'working') && !longTurnFrom) longTurnFrom = wallS();
  if (m.type === 'result' && a) {
    const long = longTurnFrom && wallS() - longTurnFrom > 45;
    careAfterTurn(m.ok, !!long);
    longTurnFrom = 0;
    if (!m.ok) a.emotions.show('sad', nowS(), 0.7, 2.5);
    else if (long) {
      a.emotions.show('excited', nowS(), 0.9, 2.5);
      effects.sparkle({ x: headOnScreen(a).x, y: canvas.clientHeight * 0.45 });
      if (!codingOn) a.reactions.wave(nowS());
    }
  }
  // Something for you while she is away: she comes back.
  if ((m.type === 'permission' || m.type === 'reply') && away) void comeBack();
  if ((codingOn || chatOn) && a) {
    if (m.type === 'status' && m.state === 'thinking') bubble.think();
    // With voice on, the spoken captions take the bubble.
    if (m.type === 'reply' && !(settings.voiceEnabled && (voiceState === 'speaking' || voiceState === 'replying'))) bubble.say(m.text);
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
let planner: Planner = { todos: [], reminders: [], jobs: [] };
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
  if (settings.voiceEnabled) window.setTimeout(() => void sendToAgent({ type: 'say', text }).catch(() => {}), 900);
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
  // A heads-up five minutes before reminders and alarms (timers just ring).
  for (const r of planner.reminders) {
    if (r.done || r.kind === 'timer' || care.headsUp.has(r.id)) continue;
    const left = r.at - now;
    if (left > 4 * 60_000 && left <= 5 * 60_000 && settings.care) {
      care.headsUp.add(r.id);
      nudge(`In 5 minutes: ${r.text}`, () => avatar?.reactions.wave(nowS()));
    }
  }
  const due = planner.reminders.filter((r) => !r.done && r.at <= now);
  if (!due.length) return;
  for (const r of due) r.done = true; // local copy, so it fires once
  void editPlanner((p) => p.reminders.forEach((r) => due.some((d) => d.id === r.id) && (r.done = true)));
  // Several due at once (e.g. after sleep): announce them one after another.
  due.forEach((r, i) => window.setTimeout(() => announce(r), i * 4000));
}, 1000);

// ---- routines (scheduled jobs): run when due, report the result --------------------------
/** Runs a routine now; its schedule moves on (a missed run while the PC slept runs once). */
async function runRoutine(id: string, manual = false): Promise<Job | null> {
  let job: Job | null = null;
  await editPlanner((p) => {
    const j = p.jobs.find((x) => x.id === id);
    if (!j) return;
    j.lastRun = Date.now();
    if (!manual) {
      j.nextRun = nextRun(j.schedule, Date.now());
      if (j.schedule.kind === 'once') j.enabled = false;
    }
    job = { ...j };
  });
  if (!job) return null;
  const j = job as Job;
  routinesRunning.add(j.id);
  sendToAgent({ type: 'job', id: j.id, name: j.name, prompt: j.prompt, config: agentConfig() }).catch((e) => {
    routinesRunning.delete(j.id);
    bubble.say(`Couldn't start “${j.name}”: ${e}`);
  });
  return j;
}
const routinesRunning = new Set<string>();
window.setInterval(() => {
  if (DEMO) return;
  const now = Date.now();
  for (const j of planner.jobs) {
    if (!j.enabled || j.nextRun === null || j.nextRun > now || routinesRunning.has(j.id)) continue;
    j.nextRun = null; // local copy: fire once; the saved one moves on in runRoutine
    void runRoutine(j.id);
  }
}, 5000);

// `eyecandy --talk` / `--hush` from a hotkey or a headset button (single instance relays them).
shell.listen('avatar-talk', () => talk());
shell.listen('avatar-hush', () => hush());
// The Planner window's "Run now".
shell.listen<{ id: string }>('routine-run', (p) => void runRoutine(p.id, true));

function routineDone(m: { id: string; ok: boolean; text: string }) {
  routinesRunning.delete(m.id);
  const j = planner.jobs.find((x) => x.id === m.id);
  void editPlanner((p) => {
    const x = p.jobs.find((y) => y.id === m.id);
    if (!x) return;
    x.lastOk = m.ok;
    x.lastResult = m.text.slice(0, 1200);
  });
  const name = j?.name ?? 'Routine';
  const short = m.text.length > 220 ? `${m.text.slice(0, 217)}…` : m.text;
  bubble.say(`${m.ok ? '✓' : '⚠'} ${name}: ${short}`);
  void shell.notify(`Routine · ${name}`, m.text.slice(0, 400));
  chime(1);
  const a = avatar;
  if (a) {
    a.emotions.show(m.ok ? 'happy' : 'sad', nowS(), 0.7, 2.5);
    if (m.ok && !codingOn) a.reactions.wave(nowS());
  }
  if (settings.voiceEnabled && j?.speak) sendToAgent({ type: 'say', text: `${name}. ${m.text}` }).catch(() => {});
  if (codingOn || chatOn) holo.note(`Routine “${name}” ${m.ok ? 'finished' : 'had a problem'}: ${m.text}`);
}

/** Answers the assistant's planner tools (the UI owns the planner data). */
/** The assistant moving her own body (packages/agent/src/avatar.ts). */
async function answerAvatar(reqId: string, op: string, args: Record<string, unknown>) {
  const a = avatar;
  const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : '');
  let ok = true;
  let result = 'Done.';
  try {
    if (!a) throw new Error('The avatar is not loaded yet.');
    const now = nowS();
    if (op === 'state') {
      result = [
        `Character: ${character.name}`,
        `Mode: ${codingOn ? 'coding' : chatOn ? 'chat' : 'normal'}${(codingOn || chatOn) && holo.collapsed ? ' (chat panel hidden)' : ''}`,
        `Body: ${peek ? `hidden at the ${peek.bottom ? (peek.sx ? `bottom ${peek.sx < 0 ? 'left' : 'right'} corner` : 'bottom edge') : peek.sx < 0 ? 'left edge' : 'right edge'}` : lounging ? 'lounging on the couch' : a.sit.sitting ? 'sitting' : stroll.walking ? 'walking' : a.grab.held ? 'being carried' : 'standing'}`,
        `Music: ${media.playing ? `playing${media.title ? ` (${media.title}${media.artist ? `, ${media.artist}` : ''})` : ''}` : 'none'}`,
        `Local time: ${new Date().toLocaleString()}`,
      ].join('\n');
    } else if (op === 'emote') {
      const tag = str('emotion') as EmotionTag;
      emote(tag, typeof args.intensity === 'number' ? args.intensity : 0.8);
      result = `Showing ${tag}.`;
    } else if (op === 'action') {
      const act = str('action');
      const fidget: Record<string, Fidget> = { look_around: 'lookAround', tilt_head: 'tilt', stretch: 'stretch', bounce: 'bounce', yawn: 'yawn', touch_hair: 'hairTouch' };
      const antic: Record<string, Antic> = { blow_kiss: 'blowKiss', hum: 'hum', peekaboo: 'peekaboo', dance: 'dance', sneeze: 'sneeze' };
      const stance: Record<string, Stance> = { pose_relaxed: 'relaxed', pose_hands_folded: 'folded', pose_hands_behind: 'behind', pose_hand_on_hip: 'hip', pose_arms_crossed: 'crossed' };
      const head = headOnScreen(a);
      if (act === 'wave') a.reactions.wave(now);
      else if (act === 'nod') a.reactions.nod(now);
      else if (act === 'hearts') effects.hearts({ x: head.x, y: head.y + 30 });
      else if (act === 'sparkle') effects.sparkle({ x: head.x, y: canvas.clientHeight * 0.45 });
      else if (fidget[act]) a.idle.trigger(fidget[act], now);
      else if (antic[act]) {
        if (antic[act] === 'dance' && (a.sit.sitting || codingOn || lounging)) result = 'You can only dance standing up.';
        else a.antics.play(antic[act], now);
      }
      else if (stance[act]) a.idle.setStance(stance[act], now);
      else if (act.startsWith('strike_')) {
        const strike: Record<string, MoodPose> = {
          strike_peace_sign: 'peace', strike_cheer: 'cheer', strike_bashful: 'shy', strike_hands_behind_head: 'behindHead',
          strike_hands_on_hips: 'hipsBoth', strike_arms_crossed_pout: 'pout', strike_thinker: 'thinker', strike_rub_eyes: 'rubEyes',
          strike_hug_self: 'hug', strike_gasp: 'cheeks', strike_head_scratch: 'scratch', strike_slouch: 'lean',
        };
        const kind = strike[act];
        if (!kind) throw new Error(`Unknown action ${act}.`);
        if (!settings.moodPoses) result = 'Mood poses are turned off in Settings.';
        else if (!strikePose(kind, 4)) result = codingOn ? 'Not at your coding desk (your hands are on the keyboard).' : 'That pose does not fit right now (sitting, walking, hidden or busy).';
        else a.emotions.show(EMOTION_FOR_POSE[kind], now, 0.7, 4);
      }
      else if (act === 'sit') {
        if (codingOn) result = 'You are already in your chair.';
        else if (!(await sitDown('below'))) result = 'There is nowhere to sit right here.';
      } else if (act === 'stand') {
        if (codingOn) result = 'In coding mode you stay in your chair; leave coding mode first.';
        else {
          stopLounging();
          standUp();
        }
      } else if (act === 'lounge') {
        if (codingOn || chatOn) result = 'Not in chat or coding mode.';
        else if (!settings.couch) await updateSettings({ couch: true });
        else startLounging();
      } else if (act === 'hide') {
        if (!(await tuckNearest())) result = codingOn || chatOn ? 'Not in chat or coding mode.' : peek ? 'Already hidden.' : 'Could not hide here.';
      } else if (act === 'come_out') {
        if (peek) await popOut();
        else result = 'You are not hidden.';
      } else if (act === 'walk_left' || act === 'walk_right') {
        if (codingOn || chatOn || lounging || a.sit.sitting || peek) result = 'You can only walk when standing in normal mode.';
        else if (!(await stroll.walkNow(act === 'walk_left' ? -1 : 1))) result = 'No room to walk that way.';
      } else throw new Error(`Unknown action ${act}.`);
    } else if (op === 'mode') {
      const mode = str('mode');
      const panel = str('panel');
      const patch: Partial<Settings> = {};
      if (mode === 'coding') Object.assign(patch, { codingMode: true, chatMode: false });
      else if (mode === 'chat') Object.assign(patch, { chatMode: true, codingMode: false });
      else if (mode === 'normal') Object.assign(patch, { chatMode: false, codingMode: false });
      if (panel) patch.chatCollapsed = panel === 'hide';
      if (Object.keys(patch).length) await updateSettings(patch);
      result = `Mode: ${patch.codingMode ? 'coding' : patch.chatMode ? 'chat' : mode || (codingOn ? 'coding' : chatOn ? 'chat' : 'normal')}${panel ? `, panel ${panel === 'hide' ? 'hidden' : 'shown'}` : ''}.`;
    }
  } catch (e) {
    ok = false;
    result = e instanceof Error ? e.message : String(e);
  }
  sendToAgent({ type: 'avatar-result', reqId, ok, result }).catch(() => {});
}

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
    } else if (op === 'list_jobs') {
      const p = await getPlanner();
      result = p.jobs.length
        ? [
            `Local time now: ${new Date().toLocaleString()}`,
            ...p.jobs.map(
              (j) =>
                `- [${j.id}] ${j.name} — ${describeSchedule(j.schedule)}${j.enabled ? '' : ' (paused)'}; next: ${j.nextRun ? formatWhen(j.nextRun) : 'none'}; prompt: ${j.prompt}${j.lastRun ? `; last run ${formatWhen(j.lastRun)} ${j.lastOk ? 'ok' : 'failed'}: ${(j.lastResult ?? '').slice(0, 200)}` : ''}`,
            ),
          ].join('\n')
        : 'No routines yet.';
    } else if (op === 'add_job') {
      const schedule = parseSchedule(str('schedule'));
      if (!schedule) throw new Error('schedule not understood: use "daily 09:00", "weekdays 18:30", "mon,fri 07:15", "every 30m", "every 2h", "once YYYY-MM-DDTHH:MM" or "M H * * DOW"');
      if (schedule.kind === 'once' && schedule.at < Date.now()) throw new Error('that time is in the past');
      let job: Job | null = null;
      await editPlanner((p) => (job = addJob(p, str('name'), str('prompt'), schedule, args.speak === true)));
      const j = job as unknown as Job;
      result = `Routine [${j.id}] "${j.name}" set: ${describeSchedule(j.schedule)}; first run ${j.nextRun ? formatWhen(j.nextRun) : 'never'}.`;
      avatar?.reactions.nod(nowS());
    } else if (op === 'remove_job' || op === 'run_job') {
      const match = str('match').toLowerCase();
      const j = (await getPlanner()).jobs.find((x) => x.id === match || x.name.toLowerCase().includes(match));
      if (!j) throw new Error(`no routine matches "${match}"`);
      if (op === 'remove_job') {
        await editPlanner((p) => (p.jobs = p.jobs.filter((x) => x.id !== j.id)));
        result = `Removed routine "${j.name}".`;
      } else {
        await runRoutine(j.id, true);
        result = `Started "${j.name}"; its report will show when it finishes.`;
      }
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

// ---- hiding at the screen edge: drop her off a side, the bottom or a bottom corner -------
// She stays behind the edge with only a little showing, leans out to look (when the cursor
// comes around, or now and then out of curiosity) and slips back when you look away.
// Hovering the part that shows, a click, H or "Come out" brings her fully back.
interface Pt {
  x: number;
  y: number;
}
interface Peek {
  /** The side she hides behind: -1 left, 1 right, 0 none. */
  sx: -1 | 0 | 1;
  /** Below the bottom edge (a corner = both). */
  bottom: boolean;
  w: number;
  h: number;
  /** Window positions: tucked away, leaning out to look, fully out. */
  hidden: Pt;
  lean: Pt;
  out: Pt;
  /** Where the screen edge falls in window px, tucked away and leaning out. */
  edge: { hidden: Pt; lean: Pt };
  /** 0 tucked away .. 1 leaning out. */
  level: number;
  cur: Pt;
  lastMove: number;
  armed: boolean;
  hoverFor: number;
  noticeUntil: number;
  lookUntil: number;
  nextLook: number;
}
let peek: Peek | null = null;
let peekYaw = 0;

/** Moves the window in a straight eased line, ~30 moves a second. */
async function slideWindow(from: Pt, to: Pt, seconds: number) {
  const steps = Math.max(2, Math.round(seconds * 30));
  for (let i = 1; i <= steps; i++) {
    const p = i / steps;
    const e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
    await shell.moveTo(from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e);
    await new Promise((r) => window.setTimeout(r, 1000 / 30));
  }
}

/** A bone's position on screen, in window px. */
function boneOnScreen(a: Avatar, bone: 'upperChest' | 'chest' | 'hips' | 'leftUpperArm' | 'rightUpperArm'): Pt {
  const n = a.vrm.humanoid.getRawBoneNode(bone) ?? a.vrm.humanoid.getRawBoneNode('hips');
  const s = (n?.getWorldPosition(new THREE.Vector3()) ?? new THREE.Vector3(0, 1.2, 0)).project(camera);
  return { x: ((s.x + 1) / 2) * canvas.clientWidth, y: ((1 - s.y) / 2) * canvas.clientHeight };
}

/**
 * After a drop: off a side (less than 65% of the window on screen), below the bottom edge
 * (more than 30% under it) or both (a corner)? Tuck in and peek. Otherwise make sure her
 * head is not lost above the top. Returns whether she tucked in.
 */
async function tuckIfOffEdge(): Promise<boolean> {
  const a = avatar;
  if (codingOn || chatOn || !a) return false;
  const g = await shell.geometry();
  if (!g) return false;
  const L = g.workX;
  const R = g.workX + g.workW;
  const T = g.workY;
  const B = g.workY + g.workH;
  const visW = Math.min(g.x + g.w, R) - Math.max(g.x, L);
  const sx: -1 | 0 | 1 = visW < g.w * 0.65 ? (g.x + g.w / 2 < (L + R) / 2 ? -1 : 1) : 0;
  const bottom = g.y + g.h - B > g.h * 0.3;
  const head = headOnScreen(a);
  if (!sx && !bottom) {
    // Not hiding; but if her head went above the top of the screen, bring it back down.
    if (g.y + head.y < T + 6) await slideWindow(g, { x: g.x, y: T + 10 - head.y }, 0.25);
    return false;
  }
  return tuckAt(g, sx, bottom);
}

/** Hide at the nearest side on purpose (menu, H key): the corner if she stands low. */
async function tuckNearest(): Promise<boolean> {
  const a = avatar;
  if (codingOn || chatOn || !a || peek) return false;
  const g = await shell.geometry();
  if (!g) return false;
  standUp();
  stopLounging();
  const sx: -1 | 1 = g.x + g.w / 2 < g.workX + g.workW / 2 ? -1 : 1;
  const bottom = g.y + g.h > g.workY + g.workH - g.h * 0.25;
  return tuckAt(g, sx, bottom);
}

/**
 * Where the window goes to hide at this side / bottom, worked out from her body (she stands in
 * the middle of a wider window). Sides: tucked away, her near shoulder is at the edge and her
 * body (legs too) behind it; leaning out, the window comes in a little and her upper body
 * leans round the edge. Bottom: tucked away, the top of her head and eyes show; leaning out,
 * head and shoulders with her forearms on the edge.
 */
function planTuck(a: Avatar, g: Geometry, sx: -1 | 0 | 1, bottom: boolean): Peek {
  const L = g.workX;
  const R = g.workX + g.workW;
  const T = g.workY;
  const B = g.workY + g.workH;
  const head = headOnScreen(a);
  const chest = boneOnScreen(a, 'upperChest');
  const sh = Math.max(14, Math.abs(boneOnScreen(a, 'leftUpperArm').x - boneOnScreen(a, 'rightUpperArm').x) / 2);
  const edgeHiddenX = sx ? head.x - sx * 1.15 * sh : 0;
  const shift = 0.25 * sh;
  const showHidden = head.y + (chest.y - head.y) * 0.55;
  const showLean = Math.min(g.h * 0.6, chest.y + 12);
  const hx = sx < 0 ? L - edgeHiddenX : sx > 0 ? R - edgeHiddenX : Math.max(L - g.w * 0.25, Math.min(g.x, R - g.w * 0.75));
  const hy = bottom ? B - showHidden : Math.max(T + 10 - head.y, Math.min(g.y, B - g.h));
  const hidden = { x: hx, y: hy };
  const lean = { x: hx - sx * shift, y: bottom ? B - showLean : hy };
  return {
    sx,
    bottom,
    w: g.w,
    h: g.h,
    hidden,
    lean,
    out: { x: sx < 0 ? L + 12 : sx > 0 ? R - g.w - 12 : hx, y: bottom ? B - g.h : hy },
    edge: {
      hidden: { x: sx ? edgeHiddenX : 0, y: bottom ? showHidden : g.h },
      lean: { x: sx ? edgeHiddenX + sx * shift : 0, y: bottom ? showLean : g.h },
    },
    level: 0,
    cur: { ...hidden },
    lastMove: 0,
    armed: false,
    hoverFor: 0,
    noticeUntil: 0,
    lookUntil: 0,
    nextLook: nowS() + 4 + Math.random() * 4,
  };
}

async function tuckAt(g: Geometry, sx: -1 | 0 | 1, bottom: boolean): Promise<boolean> {
  const a = avatar;
  if (!a) return false;
  const p = planTuck(a, g, sx, bottom);
  stroll.stop();
  await slideWindow(g, p.hidden, 0.3);
  peek = p;
  a.emotions.show('shy', nowS(), 0.6, 1.5);
  return true;
}

/** Out of hiding: she slides back fully onto the screen and waves. */
async function popOut() {
  const p = peek;
  if (!p) return;
  peek = null;
  await slideWindow(p.cur, p.out, 0.4);
  avatar?.reactions.wave(nowS());
  avatar?.emotions.show('happy', nowS(), 0.8);
}

/** The part of her window on screen at this lean (window px). */
function peekVisible(p: Peek, level: number) {
  const ex = p.edge.hidden.x + (p.edge.lean.x - p.edge.hidden.x) * level;
  const ey = p.edge.hidden.y + (p.edge.lean.y - p.edge.hidden.y) * level;
  return { x0: p.sx < 0 ? ex : 0, x1: p.sx > 0 ? ex : p.w, y0: 0, y1: p.bottom ? ey : p.h };
}

/** One frame of hiding: lean out when looked for (or curious), back when not; hover = out. */
function updatePeek(p: Peek, a: Avatar, now: number, dt: number) {
  const c = lastCursor;
  const vis = peekVisible(p, 1);
  const dx = c ? Math.max(vis.x0 - c.x, 0, c.x - vis.x1) : Infinity;
  const dy = c ? Math.max(vis.y0 - c.y, 0, c.y - vis.y1) : Infinity;
  const dist = Math.hypot(dx, dy);
  if (!p.armed && dist > 60) p.armed = true; // the cursor left after dropping her here
  // The cursor coming around: she leans out to look (and keeps looking a moment after).
  if (p.armed && dist < 360) p.noticeUntil = now + 1.6;
  // Now and then she peeks on her own.
  if (now > p.nextLook) {
    p.lookUntil = now + 2.5 + Math.random() * 2;
    p.nextLook = now + 9 + Math.random() * 12;
  }
  const want = now < p.noticeUntil || now < p.lookUntil ? 1 : 0;
  p.level += (want - p.level) * (1 - Math.exp(-dt * (want ? 4 : 2.5)));
  const e = p.level * p.level * (3 - 2 * p.level);
  // Hovering the part that shows brings her out.
  const nowVis = peekVisible(p, e);
  const over = !!c && c.x > nowVis.x0 - 8 && c.x < nowVis.x1 + 8 && c.y > nowVis.y0 - 8 && c.y < nowVis.y1 + 8;
  p.hoverFor = p.armed && over ? p.hoverFor + dt : 0;
  if (p.hoverFor > 0.45 && !DEMO) {
    void popOut();
    return;
  }
  // Move the window with the lean (sides: a little in; bottom: up), ~30 times a second.
  const target = { x: p.hidden.x + (p.lean.x - p.hidden.x) * e, y: p.hidden.y + (p.lean.y - p.hidden.y) * e };
  if (!DEMO && Math.hypot(target.x - p.cur.x, target.y - p.cur.y) > 0.6 && now - p.lastMove > 1 / 30) {
    p.cur = target;
    p.lastMove = now;
    void shell.moveTo(target.x, target.y);
  }
  if (DEMO) p.cur = target;

  // The pose. Sides: lean round the edge from the hips (legs stay behind it), head upright.
  if (p.sx) {
    const l = (p.bottom ? 0.08 : 0.1) + (p.bottom ? 0.22 : 0.46) * e;
    const sx = p.sx;
    // Rolling the hips swings the legs out behind the edge as the body leans in.
    a.pose.add('hips', 0, 0, sx * l * 0.55);
    a.pose.add('spine', 0, 0, sx * l * 0.25);
    a.pose.add('chest', 0, 0, sx * l * 0.22);
    a.pose.add('upperChest', 0, 0, sx * l * 0.18);
    a.pose.add('neck', 0, 0, -sx * l * 0.25);
    a.pose.add('head', 0, 0, -sx * l * 0.15);
  }
  if (p.bottom && e > 0.05) {
    // Peeking over the bottom edge: forearms on it like on a windowsill, chin up, looking round.
    for (const [side, x] of [['left', 0.1], ['right', -0.1]] as const) {
      a.ik.request(side, { frame: 'chest', pos: [x * 1.4, 0.12, 0.3], pole: [Math.sign(x), -0.35, -0.2], weight: e, layer: side === 'left' ? 0.02 : 0, exit: 'front' });
    }
    a.pose.add('head', (-0.1 + Math.sin(now * 0.7) * 0.04) * e, Math.sin(now * 0.45) * 0.25 * e, 0);
    a.pose.add('spine', 0.18 * e, 0, 0);
  }
  if (p.bottom) a.pose.add('head', -0.08 * (1 - e), 0, 0); // tucked down: eyes up over the edge
  a.face.want(e > 0.5 ? 'happy' : 'relaxed', 0.25);
  if (DEMO) {
    // Shade the part of the window that would be off the screen.
    const v = peekVisible(p, e);
    peekShade.hidden = false;
    peekShade.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${v.x0}px ${v.y0}px, ${v.x1}px ${v.y0}px, ${v.x1}px ${v.y1}px, ${v.x0}px ${v.y1}px, ${v.x0}px ${v.y0}px)`;
  }
}
const peekShade = Object.assign(document.createElement('div'), { hidden: true });
peekShade.style.cssText = 'position:fixed;inset:0;background:rgba(10,10,14,0.92);pointer-events:none;z-index:5';
document.body.appendChild(peekShade);


// ---- her own life: hopping onto windows, wandering off, care, talking first ----------------
/** When you last moved the mouse (s, performance clock): are you here? */
let lastActivity = performance.now() / 1000;
let activeSince = performance.now() / 1000;
let prevCursor: CursorPos | null = null;
const wallS = () => performance.now() / 1000;

/** A jump in progress (crouch, flight, landing), for the pose. */
let jump: { t0: number; flight: number } | null = null;
const CROUCH = 0.22;

/** Moves the window along an arc from `from` to `to` (apex `lift` px above the higher end). */
async function arcWindow(from: Pt, to: Pt, seconds: number, lift: number) {
  const steps = Math.max(4, Math.round(seconds * 30));
  const apex = Math.min(from.y, to.y) - lift;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = from.x + (to.x - from.x) * t;
    // Quadratic through from.y -> apex -> to.y.
    const y = (1 - t) * (1 - t) * from.y + 2 * (1 - t) * t * (2 * apex - (from.y + to.y) / 2) + t * t * to.y;
    await shell.moveTo(x, y);
    await new Promise((r) => window.setTimeout(r, 1000 / 30));
  }
}

/** She jumps onto the top of a nearby window and sits there (it follows the window). */
async function hopOntoWindow(toChat = false): Promise<boolean> {
  const a = avatar;
  if (!a || a.sit.sitting || lounging || peek || codingOn || (chatOn && !toChat) || a.grab.held || jump) return false;
  const g = await shell.geometry();
  if (!g) return false;
  const ledges = await shell.perchTargets();
  const seat = a.sit.seatOnScreen(camera, canvas);
  const cx = headOnScreen(a).x;
  const here = { x: g.x, y: g.y };
  const options = ledges
    .filter((l) => !toChat || l.chat)
    .filter((l) => l.w > 220 && l.top - seat.y > g.workY - 20 && l.top < g.workY + g.workH - 60)
    .map((l) => {
      // On the chat window she sits at its top right (her legs dangle behind it).
      const along = l.chat ? l.x + l.w * 0.8 : Math.max(l.x + 70, Math.min(l.x + l.w - 70, g.x + cx));
      return { l, to: { x: along - cx, y: l.top - seat.y } };
    })
    .filter((o) => o.to.x > g.workX - 20 && o.to.x + g.w < g.workX + g.workW + 20)
    .map((o) => ({ ...o, d: Math.hypot(o.to.x - here.x, o.to.y - here.y) }))
    .filter((o) => toChat || (o.d > 80 && o.d < 900))
    .sort((p, q) => p.d - q.d);
  const pick = toChat ? options[0] : options[Math.floor(Math.random() * Math.min(2, options.length))];
  if (!pick) return false;
  stroll.stop();
  jump = { t0: nowS(), flight: 0.75 };
  a.emotions.show('excited', nowS(), 0.6, 1.2);
  await new Promise((r) => window.setTimeout(r, CROUCH * 1000));
  await arcWindow(here, pick.to, jump.flight, 110);
  jump = null;
  const sat = await sitDown('near');
  if (!sat) a.reactions.land(nowS());
  return sat;
}

/** The window under her closed, maximised or left: she drops to the bottom of the screen. */
async function fallToBottom() {
  const g = await shell.geometry();
  if (!g) return;
  const bottom = g.workY + g.workH - g.h;
  let y = g.y;
  let v = 0;
  while (y < bottom - 0.5) {
    v += 2400 / 30; // px/s, gravity
    y = Math.min(bottom, y + v / 30);
    await shell.moveTo(g.x, y);
    await new Promise((r) => window.setTimeout(r, 1000 / 30));
  }
  avatar?.reactions.land(nowS());
}

/** Wandering: she walks off a side of the screen, stays away a while, comes back. */
let away: { side: -1 | 1; until: number; y: number; returnX: number } | null = null;
async function wanderOff() {
  const a = avatar;
  if (!a || away || peek || lounging || a.sit.sitting || codingOn || chatOn) return;
  const g = await shell.geometry();
  if (!g) return;
  const side: -1 | 1 = g.x + g.w / 2 < g.workX + g.workW / 2 ? -1 : 1;
  const lines = ['Be right back!', 'Getting a snack~', 'Going for a little walk!', 'brb!'];
  a.reactions.wave(nowS());
  bubble.say(lines[Math.floor(Math.random() * lines.length)]);
  await new Promise((r) => window.setTimeout(r, 1400));
  const off = side < 0 ? g.workX - g.w - 20 : g.workX + g.workW + 20;
  away = { side, until: Infinity, y: g.y, returnX: g.x };
  await stroll.walkTo(g.x, g.y, off);
  if (!away) return;
  away.until = wallS() + 60 + Math.random() * 180;
}
async function comeBack() {
  const w = away;
  if (!w) return;
  away = null;
  const g = await shell.geometry();
  if (!g) return;
  const from = w.side < 0 ? g.workX - g.w - 20 : g.workX + g.workW + 20;
  const to = w.side < 0 ? g.workX + 60 : g.workX + g.workW - g.w - 60;
  await shell.moveTo(from, w.y);
  await stroll.walkTo(from, w.y, to);
  const lines = ["I'm back!", 'Did you miss me?', 'Back~ what did I miss?'];
  bubble.say(lines[Math.floor(Math.random() * lines.length)]);
  avatar?.reactions.wave(nowS());
  if (avatar) effects.hearts((({ x, y }) => ({ x, y: y + 30 }))(headOnScreen(avatar)));
}

/** Care: breaks, water, sleep. Lines are short and in her voice when voice is on. */
const care = {
  lastBreak: wallS(),
  lastWater: wallS(),
  lastEyes: wallS(),
  nightDay: '',
  lastNight: 0,
  morningDay: '',
  lunchDay: '',
  dinnerDay: '',
  /** Reminders already given a 5-minute heads-up. */
  headsUp: new Set<string>(),
  /** Recent turn results (wall s, ok, long) for comfort and cheers. */
  results: [] as Array<{ at: number; ok: boolean; long: boolean }>,
  lastComfort: 0,
  lastCheer: 0,
};
const pickLine = (xs: string[]) => xs[Math.floor(Math.random() * xs.length)];
/** "morning" | "afternoon" | "evening" | "night" for greetings. */
function partOfDay(d = new Date()): 'morning' | 'afternoon' | 'evening' | 'night' {
  const h = d.getHours();
  return h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'afternoon' : h >= 17 && h < 22 ? 'evening' : 'night';
}
/** After each finished turn: comfort after a rough patch, a cheer after a good run. */
function careAfterTurn(ok: boolean, long: boolean) {
  const a = avatar;
  if (!a || !settings.care) return;
  const wall = wallS();
  care.results.push({ at: wall, ok, long });
  care.results = care.results.filter((r) => wall - r.at < 30 * 60);
  const recentFails = care.results.filter((r) => !r.ok && wall - r.at < 15 * 60).length;
  const goodRun = care.results.filter((r) => r.ok && r.long).length;
  if (!ok && recentFails >= 2 && wall - care.lastComfort > 20 * 60) {
    care.lastComfort = wall;
    window.setTimeout(
      () =>
        nudge(pickLine(["That's a few misses in a row… deep breath. Want to try another way?", "Rough patch, huh. We'll get it. Short break first?", "Hey, it's okay. Bugs are just puzzles being difficult."]), () => strikePose('hug', 3.5)),
      2500,
    );
  } else if (ok && long && goodRun >= 3 && wall - care.lastCheer > 30 * 60) {
    care.lastCheer = wall;
    window.setTimeout(() => nudge(pickLine(["We're on a roll today! ✨", 'Three big ones done. Look at you go!', 'Productive day~ proud of you!']), () => strikePose('cheer', 3)), 2000);
  }
}
function nudge(text: string, act?: () => void) {
  if (away || peek) return;
  bubble.say(text);
  act?.();
  if (settings.voiceEnabled) sendToAgent({ type: 'say', text }).catch(() => {});
}

/** Talking first: now and then she starts a conversation herself (through the assistant). */
let nextSelfTalk = wallS() + 20 * 60 + Math.random() * 20 * 60;
let lastUserMessage = wallS();
let nextHop = wallS() + 90 + Math.random() * 120;
let nextWander = wallS() + 15 * 60 + Math.random() * 15 * 60;
let longTurnFrom = 0;

function life(now: number) {
  const a = avatar;
  if (!a || DEMO) return;
  const wall = wallS();
  // Are you here? (moving the mouse)
  const c = lastCursor;
  if (c && prevCursor && Math.hypot(c.x - prevCursor.x, c.y - prevCursor.y) > 3) {
    if (wall - lastActivity > 8 * 60 && !away && !peek && !a.grab.held) {
      // Welcome back after a while away from the computer.
      a.reactions.wave(nowS());
      const gone = wall - lastActivity;
      const today = new Date().toDateString();
      if (partOfDay() === 'morning' && care.morningDay !== today) {
        // The first hello of the day, with what's planned.
        care.morningDay = today;
        const end = new Date();
        end.setHours(23, 59, 59, 999);
        const due = planner.reminders.filter((r) => !r.done && r.at < end.getTime()).sort((x, y) => x.at - y.at);
        const plan = due.length ? ` You have ${due.length} reminder${due.length > 1 ? 's' : ''} today, first at ${formatWhen(due[0].at)}.` : '';
        nudge(`Good morning! ☀${plan}`);
      } else if (gone > 2 * 3600) {
        bubble.say(pickLine([`Good ${partOfDay()}! I missed you~`, 'You were gone ages! Welcome back 💕', 'There you are! Welcome back.']));
        effects.hearts((({ x, y }) => ({ x, y: y + 30 }))(headOnScreen(a)));
      } else bubble.say(pickLine(['Welcome back!', 'Hey, you’re back!', `Good ${partOfDay()}!`]));
      activeSince = wall;
    }
    if (wall - lastActivity > 10 * 60) activeSince = wall;
    lastActivity = wall;
  }
  prevCursor = c;
  const present = wall - lastActivity < 120;
  const idle = !a.grab.held && !a.reactions.isBusy() && !radial.isOpen() && !player.speaking && !attentive() && !a.antics.busy;

  // Coming back from a wander.
  if (away && wall > away.until) void comeBack();

  // Hop onto a window now and then (standing, normal mode, you not dragging her).
  if (settings.hops && settings.perchOnWindows && wall > nextHop && idle && !away && !peek && !lounging && !a.sit.sitting && !codingOn && !chatOn && !stroll.walking) {
    nextHop = wall + (150 + Math.random() * 240) * (1.4 - 0.8 * character.behaviour.energy);
    void hopOntoWindow();
  }
  // Wander off when you are busy elsewhere (present but not playing with her).
  if (settings.wanders && wall > nextWander && idle && present && wall - lastInteraction > 4 * 60 && !away && !peek && !lounging && !a.sit.sitting && !codingOn && !chatOn) {
    nextWander = wall + 25 * 60 + Math.random() * 25 * 60;
    if (Math.random() < 0.6) void wanderOff();
  }
  // Care nudges while you are at the computer.
  if (settings.care && present && idle) {
    const d = new Date();
    const night = d.getHours() >= 0 && d.getHours() < 5 && (d.getHours() > 0 || d.getMinutes() >= 30);
    const today = d.toDateString();
    const mins = d.getHours() * 60 + d.getMinutes();
    if (night && care.nightDay !== today && wall - activeSince > 10 * 60) {
      care.nightDay = today;
      care.lastNight = wall;
      nudge("It's really late… maybe get some sleep soon? 🌙", () => a.emotions.show('sleepy', nowS(), 0.8, 4));
    } else if (night && care.nightDay === today && wall - care.lastNight > 45 * 60) {
      // Still up: gentler and gentler, with a yawn.
      care.lastNight = wall;
      nudge(pickLine(["Still up? Your future self says go to bed 😴", 'I’m getting sleepy just watching… bed soon?', 'Last thing, then sleep. Promise me?']), () => strikePose('rubEyes', 3));
    } else if (mins >= 12 * 60 + 30 && mins < 14 * 60 + 30 && care.lunchDay !== today && wall - activeSince > 20 * 60) {
      care.lunchDay = today;
      nudge(pickLine(['Lunch time! Did you eat? 🍱', 'Have you had lunch yet? Go eat something~']), () => a.antics.play('hum', nowS()));
    } else if (mins >= 19 * 60 + 30 && mins < 21 * 60 + 30 && care.dinnerDay !== today && wall - activeSince > 20 * 60) {
      care.dinnerDay = today;
      nudge(pickLine(['Dinner time 🍜 Don’t skip it!', 'Have you eaten dinner? Food first, code after~']));
    } else if (wall - activeSince > 40 * 60 && wall - care.lastEyes > 40 * 60 && wall - care.lastBreak > 15 * 60) {
      // Eye rest: look far away for twenty seconds (she closes her eyes with you).
      care.lastEyes = wall;
      nudge(pickLine(['Eye break: look at something far away for 20 seconds 👀', 'Rest your eyes with me for a few seconds~']), () => a.emotions.show('relaxed', nowS(), 0.9, 5));
    } else if (wall - activeSince > 55 * 60 && wall - care.lastBreak > 55 * 60) {
      care.lastBreak = wall;
      nudge("You've been at it for an hour. Stretch with me?", () => a.idle.trigger('stretch', nowS()));
    } else if (wall - care.lastWater > 90 * 60 && wall - activeSince > 30 * 60) {
      care.lastWater = wall;
      nudge('Water break! 💧 Drink something~', () => a.antics.play('blowKiss'));
    }
  }
  // Talking first: when you are here but quiet, and the assistant is set up.
  if (settings.talksFirst && (codingOn || chatOn || settings.voiceEnabled) && present && wall > nextSelfTalk && wall - lastUserMessage > 15 * 60 && agentState === 'idle' && !away) {
    nextSelfTalk = wall + 45 * 60 + Math.random() * 45 * 60;
    sendToAgent({ type: 'self' }).catch(() => {});
  }
  void now;
}

/** Jump pose: crouch, tuck in the air. */
function jumpPose(a: Avatar, now: number) {
  if (!jump) return;
  const t = now - jump.t0;
  const crouch = t < CROUCH ? Math.sin((t / CROUCH) * Math.PI * 0.5) : Math.max(0, 1 - (t - CROUCH) / 0.15);
  const air = t > CROUCH ? Math.min(1, (t - CROUCH) / 0.15) : 0;
  for (const side of ['left', 'right'] as const) {
    a.pose.add(`${side}UpperLeg`, -0.5 * crouch - 0.6 * air);
    a.pose.add(`${side}LowerLeg`, 0.9 * crouch + 0.9 * air);
  }
  a.pose.add('spine', 0.25 * crouch, 0, 0);
  a.pose.add('leftUpperArm', 0, 0, 0.5 * air);
  a.pose.add('rightUpperArm', 0, 0, -0.5 * air);
  a.pose.rootY -= 0.08 * crouch;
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
  const chatItem: RadialItem = {
    label: settings.chatMode ? 'Close chat' : 'Chat',
    icon: ICONS.chat,
    active: () => settings.chatMode,
    action: () => void updateSettings({ chatMode: !settings.chatMode, codingMode: false }),
  };
  const codingItem: RadialItem = {
    label: settings.codingMode ? 'Leave coding mode' : 'Coding mode',
    icon: ICONS.code,
    active: () => settings.codingMode,
    action: () => void updateSettings({ codingMode: !settings.codingMode, chatMode: false }),
  };
  // At the desk or in a chat the chat comes first; sitting, poses and furniture do not
  // apply there. Everywhere: Talk first.
  const here: RadialItem[] =
    codingOn || chatOn
      ? [
          { label: holo.collapsed ? 'Show chat' : 'Hide chat', icon: holo.collapsed ? ICONS.chat : ICONS.hide, action: () => void updateSettings({ chatCollapsed: !holo.collapsed }) },
          codingOn ? codingItem : chatItem,
          codingOn ? chatItem : codingItem,
        ]
      : [
          ...(settings.agentSession
            ? [{ label: 'Continue', icon: ICONS.history, action: () => void updateSettings({ codingMode: true, chatMode: false }) }]
            : []),
          { label: 'Wave', icon: ICONS.wave, action: () => a?.reactions.wave(nowS()) },
          chatItem,
          codingItem,
          lounging
            ? { label: 'Stand up', icon: ICONS.stand, action: stopLounging }
            : sitting
              ? { label: 'Stand up', icon: ICONS.stand, action: standUp }
              : settings.couch
                ? { label: 'Sit on the couch', icon: ICONS.couch, action: startLounging }
                : { label: 'Sit down', icon: ICONS.sit, action: () => void sitDown('below') },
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
                : [
                    ...STANCES.map((st) => ({ label: STANCE_LABEL[st], text: STANCE_TEXT[st], action: () => a?.idle.setStance(st, nowS()) })),
                    ...(settings.moodPoses ? [{ label: 'Strike a pose', text: '✌', children: () => poseItems(POSE_RING) }] : []),
                  ],
          },
        ];
  return [
    { label: 'Talk', icon: ICONS.mic, action: talk },
    ...here,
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
      children: (): RadialItem[] =>
        characterList.map((c): RadialItem => ({
          label: c.name,
          text: c.name.slice(0, 2),
          color: c.couchColor,
          active: () => c.id === character.id,
          action: () => void updateSettings({ character: c.id }),
        })).concat(
          settings.profiles.length > 1
            ? [
                {
                  label: 'Profiles',
                  text: '•••',
                  children: () =>
                    settings.profiles.map((p) => ({
                      label: p.name,
                      text: p.name.slice(0, 2),
                      active: () => p.id === settings.activeProfile,
                      action: () => void switchProfile(settings, p.id),
                    })),
                } as RadialItem,
              ]
            : [],
        ),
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
    {
      label: 'More',
      icon: ICONS.more,
      children: () => [
        {
          label: 'Furniture',
          icon: ICONS.couch,
          children: () => [
            { label: settings.couch ? 'Has a couch' : 'No couch', icon: ICONS.couch, active: () => settings.couch, stay: true, action: toggle('couch') },
            { label: settings.sideTable ? 'Side table: on' : 'Side table: off', icon: ICONS.table, active: () => settings.sideTable, stay: true, action: toggle('sideTable') },
          ],
        },
        {
          label: settings.lockPosition ? 'Unlock position' : 'Lock position',
          icon: settings.lockPosition ? ICONS.lock : ICONS.unlock,
          active: () => settings.lockPosition,
          stay: true,
          action: toggle('lockPosition'),
        },
        ...(codingOn || chatOn
          ? []
          : [
              { label: peek ? 'Come out' : 'Hide at the edge', icon: ICONS.hide, action: () => void (peek ? popOut() : tuckNearest()) },
              { label: 'Hop onto a window', icon: ICONS.sit, action: () => void hopOntoWindow().then((ok) => !ok && bubble.say('No window to jump on nearby…')) },
            ]),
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
  if ((e.key === 't' || e.key === 'T') && !radial.isOpen()) talk();
  if ((e.key === 'h' || e.key === 'H') && !radial.isOpen()) void (peek ? popOut() : tuckNearest());
  if ((e.key === 'j' || e.key === 'J') && !radial.isOpen()) void hopOntoWindow().then((ok) => !ok && bubble.say('No window to jump on nearby…'));
  if (e.key === 'Escape' && !radial.isOpen() && (player.speaking || attentive())) hush();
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
    if (peek) {
      void popOut();
      return;
    }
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
      if (chatWin()) void shell.raiseChat();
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
  avatar?.look.setCursor(p);
});
onWindowMoved((x) => avatar?.grab.windowMoved(x, nowS()));
// The chat window (chat mode in its own window) passes on what needs her.
shell.listen<{ kind: string; item?: SessionItem }>('chat-hook', (h) => {
  touched();
  if (h.kind === 'closed') {
    popBackIn(false);
    return;
  }
  if (h.kind === 'sent') {
    lastUserMessage = wallS();
    avatar?.reactions.nod(nowS());
  } else if (h.kind === 'typing') userTypingUntil = performance.now() / 1000 + 1.2;
  else if (h.kind === 'talk') talk();
  else if (h.kind === 'hush') hush();
  else if (h.kind === 'resume' && h.item) void continueSession(h.item);
});
shell.listen('perch-lost', () => {
  const a = avatar;
  // In her coding chair she is not perched on anything (a closing chat window is fine).
  if (!a?.sit.sitting || codingOn) return;
  a.sit.end();
  a.face.show('surprised', 1, 0.8, nowS());
  void fallToBottom();
});
// Settings › Character "Strike a pose" (with "Also on the desktop").
shell.listen<{ kind: MoodPose }>('avatar-pose', (p) => {
  if (strikePose(p.kind, 3.5)) avatar?.emotions.show(EMOTION_FOR_POSE[p.kind], nowS(), 0.8, 4);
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
    // Switched between the chat window and the panel while chatting: reopen the chat.
    if (next.chatWindow !== prev.chatWindow && chatOn) {
      setChat(false);
      setChat(true);
    }
    if (next.codingMode !== prev.codingMode) {
      if (next.codingMode && chatOn) {
        // Coding replaces chat: the chat window closes (its panel moves to the desk).
        chatOn = false;
        void shell.closeChat();
      }
      setCoding(next.codingMode);
    }
    else if (
      (codingOn || chatOn || next.voiceEnabled) &&
      (next.agentCwd !== prev.agentCwd ||
        next.agentModel !== prev.agentModel ||
        next.desktopControl !== prev.desktopControl ||
        next.provider !== prev.provider ||
        next.providerUrl !== prev.providerUrl ||
        next.systemPrompt !== prev.systemPrompt ||
        next.activeProfile !== prev.activeProfile ||
        JSON.stringify([next.mcpServers, next.tools, next.access]) !== JSON.stringify([prev.mcpServers, prev.tools, prev.access]))
    ) {
      configureAgent();
      if (codingOn || chatOn) holo.show(character.name, next.agentCwd || '~', character.couchColor, chatOn && !codingOn);
    }
    if (next.character !== prev.character) {
      // The new character's voice and name are sent once their profile is loaded.
      refreshCharacter(true)
        .then(() => {
          configureAgent();
          configureVoice();
        })
        .catch(showError);
    } else if (next.couch !== prev.couch || next.sideTable !== prev.sideTable) {
      syncFurniture();
      // Turning the couch (or table) on from the menu means "sit on it now".
      if ((next.couch && !prev.couch) || (next.sideTable && !prev.sideTable)) startLounging();
    }
    if (next.character === prev.character) configureVoice();
    if (next.chatCollapsed !== prev.chatCollapsed && !poppedOut) holo.setCollapsed(next.chatCollapsed);
    if (next.theme !== prev.theme) applyTheme(next.theme);
    holo.setSession(next.agentModel, next.agentCwd);
    holo.setMuted(next.micMuted, next.voiceEnabled);
    if (next.voiceEnabled !== prev.voiceEnabled) {
      holo.setVoice(true, false);
      if (!next.voiceEnabled) {
        player.stop();
        micIndicator.hidden = true;
        voiceState = 'off';
      }
    }
  });
  onCharactersChanged(() => refreshCharacter(false).then(configureVoice).catch(showError));
  characterList = await listCharacters();
  character = findCharacter(characterList, settings.character);
  if (DEMO) {
    // `&coding` / `&chat` open those modes; `&collapsed` hides the chat panel (dock beside her).
    const q = new URLSearchParams(location.search);
    if (q.has('coding')) settings = { ...settings, codingMode: true };
    else if (q.has('chat')) settings = { ...settings, chatMode: true };
    if (q.has('collapsed')) settings = { ...settings, chatCollapsed: true };
    if (q.has('voice')) settings = { ...settings, voiceEnabled: true };
  }
  if (DEMO) {
    // `&model=models/x.vrm` loads a specific bundled model in the pose demo.
    const m = new URLSearchParams(location.search).get('model');
    if (m) character = { ...character, model: { kind: 'bundled', path: m } };
  }
  await mount(character.model);
  applyTheme(settings.theme);
  holo.setCollapsed(settings.chatCollapsed);
  holo.setVoice(true, false);
  holo.setMuted(settings.micMuted, settings.voiceEnabled);
  if (settings.codingMode) setCoding(true);
  else if (settings.chatMode) setChat(true);
  if (!DEMO) configureVoice();

  if (import.meta.env.DEV && location.search.includes('demo=') && avatar) {
    const { runDemo } = await import('./debug/demo');
    const q = new URLSearchParams(location.search);
    // `&cursor=x,y` (window CSS px) places a pretend cursor for the reach demo.
    const c = q.get('cursor')?.split(',').map(Number);
    if (c?.length === 2) lastCursor = { x: c[0], y: c[1] };
    // `&agent=thinking|working|waiting` fakes the assistant state; `&walk=1|-1`
    // walks in place.
    const ag = q.get('agent') as AgentState | null;
    if (ag) agentState = ag;
    // `&voice=listening|hearing|...` shows a voice state (mic indicator, pose, bubble).
    // `&continue` fills the panel with a sample earlier session and the session picker.
    if (q.has('continue')) {
      const now = Date.now();
      holo.history([
        { role: 'user', text: 'Can you look at why the build fails on the renderer?' },
        { role: 'tool', text: 'Bash pnpm typecheck' },
        { role: 'assistant', text: 'Found it: `holo.ts` imports a type that moved. Fixed the import, typecheck passes now.' },
        { role: 'user', text: 'nice, commit it', voice: true },
        { role: 'assistant', text: 'Committed on `eyecandy-mvp`. Want me to push?' },
      ]);
      const items = [
        { id: 'a', title: 'Fix the renderer build', cwd: '/home/me/project-ec', updated: now - 3600e3, branch: 'eyecandy-mvp', eyecandy: true },
        { id: 'b', title: 'Plan the week', cwd: '/home/me', updated: now - 26 * 3600e3, eyecandy: true },
        { id: 'c', title: 'Motion graphic video', cwd: '/home/me/ZEXVRO', updated: now - 3 * 86400e3, eyecandy: false },
      ];
      holo.showSessions(items);
      if (q.get('continue') === 'picker') (document.querySelector('.holo-continue') as HTMLButtonElement)?.click(), holo.showSessions(items);
    }
    // `&peek=left|right|bottom|corner-left|corner-right` shows the hiding pose (the window stays put).
    const pk = q.get('peek');
    if (pk) {
      const sx = pk.includes('left') ? -1 : pk.includes('right') ? 1 : 0;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const g = { x: 0, y: 0, w, h, monX: 0, monY: 0, monW: w, monH: h, workX: 0, workY: 0, workW: w, workH: h };
      const bottom = pk === 'bottom' || pk.startsWith('corner');
      if (avatar) {
        peek = planTuck(avatar, g, sx as -1 | 0 | 1, bottom);
        // `&lean=1` holds her leaning out; otherwise she stays tucked away.
        if (q.has('lean')) peek.noticeUntil = peek.lookUntil = Infinity;
        else peek.nextLook = Infinity;
      }
    }
    // `&antic=blowKiss|hum|peekaboo|dance|sneeze` plays one from the start.
    const an = q.get('antic') as Antic | null;
    if (an && avatar) avatar.antics.play(an, nowS());
    // `&music` pretends music is playing (headphones go on, groove).
    if (q.has('music')) media = { playing: true, player: 'demo', artist: '', title: 'Demo song' };
    const vs = q.get('voice') as VoiceState | null;
    if (vs) showVoiceState(vs, true);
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
    // `&emote=tag` shows an emotion at the start of the demo.
    const em = q.get('emote') as EmotionTag | null;
    if (em) avatar.emotions.show(em, 100);
    // `&bg=#fff` paints the page behind her (to check the shadow on a light desktop).
    const bg = q.get('bg');
    if (bg) document.body.style.background = bg;
    // `&type=/mo` puts text in the panel input (shows the command / file suggestions).
    const typed = q.get('type');
    if (typed !== null) {
      const ta = document.querySelector<HTMLTextAreaElement>('.holo-input textarea');
      if (ta) {
        ta.value = typed;
        ta.focus();
        ta.setSelectionRange(typed.length, typed.length);
        ta.dispatchEvent(new Event('input'));
      }
    }
    // `&pose=peace|cheer|...` strikes a mood pose (with its face) at the start.
    const mp = q.get('pose') as MoodPose | null;
    if (mp) {
      avatar.poses.strike(mp, 100, 30);
      avatar.emotions.show(EMOTION_FOR_POSE[mp], 100, 0.8, 30);
    }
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
  // In coding mode she (and the chair) also rise just enough that her shoes stay inside the
  // window: seated with dangling legs (or feet up) they would reach past its bottom edge.
  codingLift += ((codingOn ? codingLiftWant : 0) - codingLift) * Math.min(1, dt * 4);
  popper.position.y = (codingOn ? Math.sin(wall * 1.6) * 0.012 * (framing.height / 1.6) : 0) + codingLift;
  // In coding mode she appears in the left part of the window, the display takes the
  // right: shift the view (not her body, which would swing her skirt and hair).
  const collapsed = holo.collapsed;
  // Must match windows.rs panel_width: the panel's room is not scaled with her, the
  // keyboard room (panel hidden) is.
  const panelPx = codingOn ? (collapsed ? 140 * settings.scale : 460) : chatPanel() ? (collapsed ? 0 : 380) : 0;
  const targetShift = -panelPx / 2; // display on the left, she on the right
  // The window itself just changed width (panel shown/hidden): jump, so she stays put.
  if (canvas.clientWidth !== lastCanvasW) {
    lastCanvasW = canvas.clientWidth;
    viewShift = targetShift;
    applyViewShift();
    camera.updateProjectionMatrix();
  }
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
      : attentive() || player.speaking
        ? 'user'
        : chatWin() && (wallNow < userTypingUntil || agentState === 'thinking' || agentState === 'working')
        ? 'keys'
        : chatPanel() && (wallNow < userTypingUntil || agentState === 'thinking' || agentState === 'working')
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
  // Mood poses: struck with strong feelings, or now and then from her mood when left alone.
  const seatedNow = a.sit.sitting || lounging;
  if (settings.moodPoses && !DEMO && !codingOn && !peek && !stroll.walking && !a.grab.held && !a.reactions.isBusy() && !player.speaking && !attentive() && !a.phones.handsBusy && !a.antics.handsBusy.left && !a.antics.handsBusy.right && idleFor > 20) {
    a.poses.maybeFromMood(now, a.mood, character.behaviour.energy, a.emotions.current === null, seatedNow);
  }
  if (a.grab.held || peek || codingOn || stroll.walking) a.poses.stop();
  a.poses.update(now, a.pose, a.face, a.reactions.isBusy() || attentive() ? 0 : 1, seatedNow);
  a.reach.update(now, dt, a.pose, cursorInFront(a), settings.reachCursor && !a.grab.held && !codingOn && !a.poses.handsBusy);
  // Talking: the mouth follows her voice (how loud = how open; the spectrum picks the
  // shape), with the small head movements people make while speaking.
  const mouth = player.mouth(dt);
  if (mouth.open > 0.02) {
    const o = Math.min(1, mouth.open);
    a.face.want('aa', o * (0.35 + 0.6 * mouth.aa));
    a.face.want('oh', o * mouth.oh * 0.8);
    a.face.want('ou', o * mouth.ou * 0.85);
    a.face.want('ee', o * mouth.ee * 0.75);
    a.face.want('ih', o * mouth.ih * 0.7);
    a.pose.add('head', Math.sin(now * 4.7) * 0.03 * o + 0.015 * o, Math.sin(now * 1.3) * 0.025, Math.sin(now * 2.1) * 0.018 * o);
    a.pose.add('neck', Math.sin(now * 3.1 + 1) * 0.012 * o, 0, 0);
  }
  if (player.speaking) a.face.want('happy', 0.12);
  // Listening: a hand cupped to her ear, head tilted toward you; small nods while you talk.
  if (attentive() && !a.grab.held) {
    a.ik.request('right', { frame: 'head', pos: [-0.1, 0.01, -0.005], pole: [-1, -0.5, -0.4], weight: 1, exit: 'side' });
    const nodding = voiceState === 'hearing' ? Math.max(0, Math.sin(now * 3.4)) * 0.05 : 0;
    a.pose.add('head', nodding, 0, -0.1);
    a.face.want('relaxed', 0.25);
  }
  // Music: headphones on (both hands), then she grooves and sings along now and then.
  a.phones.setAccent(character.couchColor);
  a.phones.setWanted(musicOn());
  a.phones.update(now, dt, a.pose, a.ik, a.face, {
    free: !a.grab.held && !a.reactions.isBusy() && !attentive() && !a.reach.holding && !a.poses.handsBusy,
    seated: a.sit.seated > 0.5 || codingOn,
    talking: player.speaking || attentive(),
    beat: BEAT,
  });
  // Cute antics: now and then on her own when nothing else is going on.
  const quiet =
    !DEMO && !a.grab.held && !peek && !a.reactions.isBusy() && !attentive() && !player.speaking && !stroll.walking && !a.phones.handsBusy && !a.poses.handsBusy &&
    !(codingOn && (agentState === 'thinking' || agentState === 'working' || agentState === 'waiting')) && !radial.isOpen();
  a.antics.maybeStart(now, character.behaviour.energy, quiet, !a.sit.sitting && !codingOn && !lounging);
  if (a.grab.held || peek) a.antics.stop();
  a.antics.update(now, dt, a.pose, a.ik, a.face);
  // Holo cards for the assistant's work: she handles them; typing yields those hands.
  a.cards.accent = character.couchColor === '#3d4466' ? '#5fe3ff' : character.couchColor;
  a.cards.setScale(framing.height / 1.6);
  const chestBone =
    a.vrm.humanoid.getNormalizedBoneNode('upperChest') ??
    a.vrm.humanoid.getNormalizedBoneNode('chest') ??
    a.vrm.humanoid.getNormalizedBoneNode('spine');
  const cardHands = a.cards.update(now, dt, a.pose, chestBone ? chestBone.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 1.2, 0));
  const handsBusy = {
    left: Math.max(desk?.handsBusy.left ?? 0, cardHands.left, a.phones.handsBusy || a.antics.handsBusy.left ? 1 : 0),
    right: Math.max(desk?.handsBusy.right ?? 0, cardHands.right, attentive() || a.phones.handsBusy || a.antics.handsBusy.right ? 1 : 0),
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
  // Strolling (idle, standing, not busy).
  const canStroll =
    !DEMO && settings.stroll && !codingOn && !chatOn && !peek && !lounging && !a.sit.sitting && !a.grab.held && !radial.isOpen() && !DEMO && !a.reactions.isBusy();
  if (canStroll) void stroll.maybeStart(now, character.behaviour.energy);
  else if (stroll.walking && !DEMO) stroll.stop();
  const pxPerMetre = canvas.clientHeight / (framing.height * MARGIN);
  stroll.update(now, dt, a.pose, pxPerMetre);
  // In chat mode she stands turned a little toward the panel on the left.
  if (!a.grab.held) {
    chatYaw += ((chatPanel() && !stroll.walking ? -0.35 : 0) - chatYaw) * Math.min(1, dt * 3);
    // Hiding: turned a little in toward the screen; leaning and peeking in updatePeek.
    const wantYaw = peek ? -peek.sx * (peek.bottom ? 0.3 : 0.35) : 0;
    peekYaw += (wantYaw - peekYaw) * Math.min(1, dt * 4);
    a.rig.rotation.y = stroll.yaw + chatYaw + peekYaw;
    if (peek) updatePeek(peek, a, now, dt);
  }
  autonomy(now);
  life(now);
  jumpPose(a, now);
  const worldPerPx = (framing.height * MARGIN) / (canvas.clientHeight * window.devicePixelRatio);
  a.grab.update(now, dt, a.pose, worldPerPx, settings.swing);
  // Ground shadow: under her feet when she stands (fainter while held or mid-jump), under the
  // chair or couch when she sits on them; none when perched on a window or hiding.
  {
    const perched = a.sit.sitting && !codingOn && !lounging;
    const k = framing.height / 1.6;
    const want = peek || perched ? 0 : a.grab.held || jump ? 0.35 : 1;
    const mat = groundShadow.material as THREE.MeshBasicMaterial;
    mat.opacity += (want - mat.opacity) * Math.min(1, dt * 8);
    groundShadow.visible = mat.opacity > 0.02;
    const wide = codingOn ? 0.8 : lounging ? 1.1 : 0.62;
    groundShadow.scale.set(wide * k, (codingOn ? 0.55 : 0.42) * k, 1);
    // The hover chair bobs above the floor; the shadow stays on it.
    groundShadow.position.set(codingOn ? 0.05 * k : 0, shadowFloor - popper.position.y, codingOn ? 0.05 * k : 0);
  }
  a.pose.apply(a.vrm);
  const busy = a.reactions.armsBusy(now);
  const held = a.grab.held ? 1 : 0;
  a.ik.solve({ left: Math.max(busy.left, held), right: Math.max(busy.right, held) });
  a.face.update(now, dt);
  a.vrm.update(dt);
  // Only ever up while at the desk (feet up must not make the chair sink); reset on leaving.
  codingLiftWant = codingOn ? Math.max(codingLiftWant, liftForFeet(a)) : 0;
  const hs = headOnScreen(a);
  bubble.anchor(hs.x, hs.y);
  if (holo.collapsed && (codingOn || chatOn)) {
    // The collapsed chat dock floats just left of her chest (the side the panel was on).
    const c = (chestBone ? chestBone.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 1.2, 0)).project(camera);
    const cx = ((c.x + 1) / 2) * canvas.clientWidth;
    const cy = ((1 - c.y) / 2) * canvas.clientHeight;
    // At the desk it goes past the keyboard's end.
    holo.anchorDock(cx - (codingOn ? 165 : 95) * (canvas.clientHeight / 600), cy);
  }
  renderer.render(scene, camera);
}

start().catch(showError);
