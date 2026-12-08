// A small 3D stage for other windows (Settings, the character creator): shows a
// character's model alive (breathing, blinking, idle drift), plays mood poses and
// emotions on it, and renders still portraits for character cards. Uses the same
// avatar modules as the desktop avatar, minus everything that needs the desktop.

import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { disposeAvatar, loadAvatar } from '../avatar/load';
import { Pose } from '../avatar/pose';
import { Face } from '../avatar/face';
import { ArmIK } from '../avatar/ik';
import { Idle } from '../avatar/idle';
import { Emotions, type EmotionTag } from '../avatar/emotions';
import { EMOTION_FOR_POSE, MoodPoses, type MoodPose } from '../avatar/moodPoses';
import { modelInfo, type ModelInfo } from '../shared/modelInfo';
import type { Behaviour, ModelRef } from '../shared/characters';

interface Rig {
  vrm: VRM;
  pose: Pose;
  face: Face;
  ik: ArmIK;
  idle: Idle;
  emotions: Emotions;
  poses: MoodPoses;
  info: ModelInfo;
  /** Model bounds in its rest pose. */
  top: number;
  bottom: number;
}

/** Full body, or head-to-thighs for card portraits. */
export type Framing = 'full' | 'portrait';

function lights(scene: THREE.Scene) {
  const sun = new THREE.DirectionalLight(0xffffff, Math.PI);
  sun.position.set(1, 1.5, 2).normalize();
  // A soft rim from behind so hair and shoulders separate from dark backgrounds.
  const rim = new THREE.DirectionalLight(0xffd6ec, 1.1);
  rim.position.set(-1.2, 1.2, -1.5).normalize();
  scene.add(sun, rim, new THREE.AmbientLight(0xffffff, 0.45));
}

async function buildRig(model: ModelRef, placeholder: string | null, behaviour?: Behaviour): Promise<Rig> {
  const { vrm, source } = await loadAvatar(model, placeholder);
  vrm.update(0);
  const bounds = new THREE.Box3().setFromObject(vrm.scene);
  const face = new Face(vrm);
  const ik = new ArmIK(vrm);
  const idle = new Idle(vrm, ik);
  if (behaviour) {
    idle.setBehaviour(behaviour);
    face.expressiveness = behaviour.expressiveness;
  }
  return {
    vrm,
    pose: new Pose(),
    face,
    ik,
    idle,
    emotions: new Emotions(face, ik),
    poses: new MoodPoses(ik),
    info: modelInfo(vrm, source),
    top: bounds.max.y,
    bottom: bounds.min.y,
  };
}

/** One animation step of the rig (no look-at, reactions or desktop life). */
function step(r: Rig, now: number, dt: number) {
  r.pose.reset();
  r.idle.update(now, dt, r.pose, r.face, r.poses.handsBusy);
  r.emotions.update(now, r.pose);
  r.poses.update(now, r.pose, r.face, 1, false);
  r.pose.apply(r.vrm);
  r.ik.solve({ left: 0, right: 0 });
  r.face.update(now, dt);
  r.vrm.update(dt);
}

function frameCamera(camera: THREE.PerspectiveCamera, r: Rig, framing: Framing, aspect: number) {
  const height = r.top - r.bottom;
  // Portrait: from just above the hair down to mid-thigh.
  const viewH = framing === 'portrait' ? height * 0.62 : height * 1.08;
  const centerY = framing === 'portrait' ? r.top - viewH * 0.46 : (r.top + r.bottom) / 2;
  camera.aspect = aspect;
  const dist = viewH / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  camera.position.set(0, centerY, dist);
  camera.lookAt(0, centerY, 0);
  camera.updateProjectionMatrix();
}

/** A live stage on a canvas: the character idles; poses and feelings play on request. */
export class Stage {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(28, 1, 0.1, 20);
  private rig: Rig | null = null;
  private loadSeq = 0;
  private last = 0;
  private running = false;
  private visible = true;
  private io: IntersectionObserver;
  private ro: ResizeObserver;

  constructor(
    private canvas: HTMLCanvasElement,
    private framing: Framing = 'full',
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    lights(this.scene);
    // Only animate while the canvas is on screen (Settings has many pages).
    this.io = new IntersectionObserver((e) => (this.visible = e.some((x) => x.isIntersecting)));
    this.io.observe(canvas);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
  }

  get info(): ModelInfo | null {
    return this.rig?.info ?? null;
  }

  /** Shows this model (replacing the one before). Resolves once it is on stage. */
  async show(model: ModelRef, placeholder: string | null = null, behaviour?: Behaviour): Promise<ModelInfo> {
    const seq = ++this.loadSeq;
    const rig = await buildRig(model, placeholder, behaviour);
    if (seq !== this.loadSeq) {
      disposeAvatar(rig.vrm);
      throw new Error('superseded');
    }
    if (this.rig) disposeAvatar(this.rig.vrm);
    this.rig = rig;
    this.scene.add(rig.vrm.scene);
    // A little hello when a character steps on stage.
    rig.idle.holdFidgets(this.clock() + 4);
    this.resize();
    this.start();
    return rig.info;
  }

  /** Strikes a mood pose with its face. */
  strike(kind: MoodPose, hold = 3.5): void {
    const r = this.rig;
    if (!r) return;
    const now = this.clock();
    r.poses.strike(kind, now, hold);
    r.emotions.show(EMOTION_FOR_POSE[kind], now, 0.85, hold + 1);
  }

  emote(tag: EmotionTag): void {
    this.rig?.emotions.show(tag, this.clock(), 0.9);
  }

  setBehaviour(b: Behaviour): void {
    if (!this.rig) return;
    this.rig.idle.setBehaviour(b);
    this.rig.face.expressiveness = b.expressiveness;
  }

  dispose(): void {
    this.running = false;
    this.io.disconnect();
    this.ro.disconnect();
    if (this.rig) disposeAvatar(this.rig.vrm);
    this.rig = null;
    this.renderer.setAnimationLoop(null);
    this.renderer.dispose();
  }

  private clock() {
    return performance.now() / 1000;
  }

  private resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    if (this.rig) frameCamera(this.camera, this.rig, this.framing, w / h);
  }

  private start() {
    if (this.running) return;
    this.running = true;
    this.last = this.clock();
    this.renderer.setAnimationLoop(() => {
      const now = this.clock();
      const dt = Math.min(0.05, now - this.last);
      if (dt < 1 / 40) return; // ~40 fps is plenty for a preview
      this.last = now;
      if (!this.visible || !this.rig) return;
      step(this.rig, now, dt);
      this.renderer.render(this.scene, this.camera);
    });
  }
}

// ---- portraits ---------------------------------------------------------------------------

const PORTRAIT_VERSION = 1;
let portraitRenderer: THREE.WebGLRenderer | null = null;
let queue: Promise<unknown> = Promise.resolve();

export interface Portrait {
  /** PNG data URL. */
  image: string;
  info: ModelInfo;
}

/**
 * A still portrait of a model striking `pose` (cached in localStorage). Renders one at
 * a time on a shared offscreen renderer, so a gallery never holds many models at once.
 */
export function portrait(model: ModelRef, pose: MoodPose | null, opts: { placeholder?: string | null; key?: string; w?: number; h?: number } = {}): Promise<Portrait> {
  const w = opts.w ?? 240;
  const h = opts.h ?? 300;
  const cacheKey = `eyecandy-portrait:v${PORTRAIT_VERSION}:${JSON.stringify(model)}:${opts.key ?? ''}:${pose ?? 'none'}:${w}x${h}`;
  try {
    const hit = localStorage.getItem(cacheKey);
    if (hit) return Promise.resolve(JSON.parse(hit) as Portrait);
  } catch {
    /* no storage: render */
  }
  const job = queue.then(async () => {
    portraitRenderer ??= new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    const renderer = portraitRenderer;
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene();
    lights(scene);
    const camera = new THREE.PerspectiveCamera(28, w / h, 0.1, 20);
    const rig = await buildRig(model, opts.placeholder ?? null);
    try {
      scene.add(rig.vrm.scene);
      frameCamera(camera, rig, 'portrait', w / h);
      // Step the animation deterministically: settle, strike the pose, hold it.
      const t0 = 100;
      rig.idle.holdFidgets(t0 + 1000);
      rig.idle.setStance('relaxed', t0 - 10);
      if (pose) {
        rig.poses.strike(pose, t0, 30);
        rig.emotions.show(EMOTION_FOR_POSE[pose], t0, 0.85, 30);
      }
      const dt = 1 / 30;
      for (let t = 0; t <= 1.8; t += dt) step(rig, t0 + t, dt);
      // Eyes open for the photo.
      rig.face.setBlink(0);
      rig.face.update(t0 + 1.8, 0);
      rig.vrm.update(0);
      renderer.render(scene, camera);
      const out: Portrait = { image: renderer.domElement.toDataURL('image/png'), info: rig.info };
      try {
        localStorage.setItem(cacheKey, JSON.stringify(out));
      } catch {
        /* storage full: fine, it renders again next time */
      }
      return out;
    } finally {
      disposeAvatar(rig.vrm);
    }
  });
  queue = job.catch(() => {});
  return job;
}

/** Forgets cached portraits (after a model file is replaced). */
export function clearPortraits(): void {
  for (const k of Object.keys(localStorage)) if (k.startsWith('eyecandy-portrait:')) localStorage.removeItem(k);
}
