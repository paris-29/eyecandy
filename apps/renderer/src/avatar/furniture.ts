import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * Her couch and side table: original, procedural low-poly furniture with toon
 * shading so it sits well next to MToon characters. Built in model space around
 * her: she sits at x=0 with her hips at z≈0, facing +Z. Everything is sized from
 * `seatY` (the model's seat line) so any character fits the cushion.
 */

/** Three-step toon ramp, shared by all furniture. */
function toonRamp(): THREE.DataTexture {
  const data = new Uint8Array([90, 90, 90, 255, 180, 180, 180, 255, 255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

const ramp = toonRamp();
const toon = (color: THREE.ColorRepresentation) => new THREE.MeshToonMaterial({ color, gradientMap: ramp });
const shade = (hex: string, f: number) => new THREE.Color(hex).multiplyScalar(f);

function box(w: number, h: number, d: number, r: number, mat: THREE.Material): THREE.Mesh {
  return new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 4, Math.min(r, w / 2, h / 2, d / 2)), mat);
}

/** Soft round shadow on the floor, so furniture and feet look grounded. */
function blobShadow(w: number, d: number): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.35)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, d),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.002;
  mesh.renderOrder = -1;
  return mesh;
}

/** A plump two-cushion loveseat with rolled arms, a throw pillow and wooden feet. */
export function buildCouch(seatY: number, color: string, k: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'couch';
  const fabric = toon(color);
  const fabricDark = toon(shade(color, 0.78));
  const wood = toon('#6b4a33');
  const W = 1.0 * k; // overall width
  const D = 0.6 * k; // depth
  const front = 0.22 * k; // seat front edge, in front of her hips
  const back = front - D;
  const cushionH = 0.11 * k;
  const baseTop = seatY - cushionH;
  const legH = 0.07 * k;

  // Base frame.
  const base = box(W, baseTop - legH, D, 0.04 * k, fabricDark);
  base.position.set(0, legH + (baseTop - legH) / 2, (front + back) / 2);
  g.add(base);
  // Two seat cushions, slightly domed by the rounded corners.
  for (const sx of [-1, 1]) {
    const c = box(W / 2 - 0.16 * k, cushionH, D - 0.17 * k, 0.045 * k, fabric);
    c.position.set(sx * (W / 4 - 0.04 * k), baseTop + cushionH / 2, front - (D - 0.17 * k) / 2 - 0.01 * k);
    g.add(c);
  }
  // Backrest: a frame plus two soft back cushions leaning back a little.
  const backH = 0.5 * k;
  const backFrame = box(W, backH, 0.14 * k, 0.05 * k, fabricDark);
  backFrame.position.set(0, baseTop + backH / 2, back + 0.07 * k);
  g.add(backFrame);
  for (const sx of [-1, 1]) {
    const c = box(W / 2 - 0.17 * k, backH * 0.72, 0.12 * k, 0.05 * k, fabric);
    c.position.set(sx * (W / 4 - 0.045 * k), baseTop + backH * 0.42, back + 0.19 * k);
    c.rotation.x = -0.12;
    g.add(c);
  }
  // Rolled arms.
  for (const sx of [-1, 1]) {
    const arm = box(0.14 * k, 0.3 * k, D, 0.06 * k, fabric);
    arm.position.set(sx * (W / 2 - 0.07 * k), baseTop + 0.08 * k, (front + back) / 2);
    g.add(arm);
    const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.075 * k, 0.075 * k, D, 20), fabric);
    roll.rotation.x = Math.PI / 2;
    roll.position.set(sx * (W / 2 - 0.07 * k), baseTop + 0.23 * k, (front + back) / 2);
    g.add(roll);
  }
  // Throw pillow in the corner, in a lighter tint.
  const pillow = box(0.26 * k, 0.24 * k, 0.09 * k, 0.07 * k, toon(shade(color, 1.35)));
  pillow.position.set(W / 2 - 0.27 * k, seatY + 0.13 * k, back + 0.3 * k);
  pillow.rotation.set(-0.25, -0.35, 0.18);
  g.add(pillow);
  // Tapered wooden feet.
  for (const [sx, sz] of [
    [-1, front - 0.06 * k],
    [1, front - 0.06 * k],
    [-1, back + 0.06 * k],
    [1, back + 0.06 * k],
  ]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022 * k, 0.015 * k, legH, 10), wood);
    leg.position.set(sx * (W / 2 - 0.08 * k), legH / 2, sz);
    g.add(leg);
  }
  g.add(Object.assign(blobShadow(W * 1.25, D * 1.6), { name: 'shadow' }));
  g.children.at(-1)!.position.z = (front + back) / 2;
  return g;
}

/** A small round side table with a mug and two books, placed at her left (+X). */
export function buildSideTable(k: number, x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'sideTable';
  const wood = toon('#8b5e3c');
  const woodDark = toon('#6b4a33');
  const H = 0.52 * k;
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.21 * k, 0.21 * k, 0.035 * k, 32), wood);
  top.position.y = H;
  g.add(top);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.025 * k, 0.03 * k, H - 0.04 * k, 12), woodDark);
  stem.position.y = (H - 0.04 * k) / 2 + 0.02 * k;
  g.add(stem);
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.13 * k, 0.15 * k, 0.03 * k, 24), woodDark);
  foot.position.y = 0.015 * k;
  g.add(foot);

  // Two stacked books.
  const books = [
    { w: 0.17, d: 0.12, h: 0.03, c: '#5c7aa8', r: 0.12 },
    { w: 0.15, d: 0.11, h: 0.025, c: '#c8552d', r: -0.2 },
  ];
  let y = H + 0.0175 * k;
  for (const b of books) {
    const book = box(b.w * k, b.h * k, b.d * k, 0.004 * k, toon(b.c));
    y += (b.h * k) / 2;
    book.position.set(-0.05 * k, y, -0.03 * k);
    book.rotation.y = b.r;
    y += (b.h * k) / 2;
    g.add(book);
  }
  // A mug with a handle.
  const mugMat = toon('#f3eee2');
  const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.04 * k, 0.036 * k, 0.09 * k, 20), mugMat);
  mug.position.set(0.09 * k, H + 0.0175 * k + 0.045 * k, 0.06 * k);
  g.add(mug);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.024 * k, 0.007 * k, 8, 16), mugMat);
  handle.position.set(0.135 * k, mug.position.y, 0.06 * k);
  handle.rotation.y = Math.PI / 2;
  g.add(handle);
  const coffee = new THREE.Mesh(new THREE.CircleGeometry(0.034 * k, 20), toon('#4a2e20'));
  coffee.rotation.x = -Math.PI / 2;
  coffee.position.set(0.09 * k, mug.position.y + 0.04 * k, 0.06 * k);
  g.add(coffee);

  g.add(blobShadow(0.55 * k, 0.55 * k));
  g.position.set(x, 0, z);
  return g;
}

/**
 * Glowing material for holograms and light rings. Normal (not additive) blending:
 * the avatar window is transparent, and additive light over nothing disappears.
 */
const glow = (color: THREE.ColorRepresentation, opacity: number) =>
  new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });

/**
 * A floating chair for coding mode: a rounded seat shell with a tall, slightly
 * reclined backrest and slim armrests, hovering over a glowing ring and a soft
 * cone of light. The seat top is at `seatY`; `accent` tints the glow.
 */
export function buildHoverChair(seatY: number, accent: string, k: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'hoverChair';
  const shell = toon('#e9edf3');
  const trim = toon('#3a3f4b');
  const cushion = toon(shade(accent, 0.9));
  const W = 0.56 * k;
  const D = 0.5 * k;
  const front = 0.2 * k;
  const back = front - D;

  const seat = box(W, 0.08 * k, D, 0.04 * k, shell);
  seat.position.set(0, seatY - 0.07 * k, (front + back) / 2);
  g.add(seat);
  const pad = box(W - 0.08 * k, 0.05 * k, D - 0.08 * k, 0.025 * k, cushion);
  pad.position.set(0, seatY - 0.025 * k, (front + back) / 2 + 0.01 * k);
  g.add(pad);
  // Tall backrest, reclined, with a cushion insert.
  const backrest = box(W * 0.92, 0.78 * k, 0.07 * k, 0.04 * k, shell);
  backrest.position.set(0, seatY + 0.33 * k, back + 0.02 * k);
  backrest.rotation.x = -0.16;
  g.add(backrest);
  const backPad = box(W * 0.7, 0.55 * k, 0.04 * k, 0.02 * k, cushion);
  backPad.position.set(0, seatY + 0.3 * k, back + 0.065 * k);
  backPad.rotation.x = -0.16;
  g.add(backPad);
  // Slim armrests on short struts.
  for (const sx of [-1, 1]) {
    const arm = box(0.05 * k, 0.04 * k, D * 0.75, 0.02 * k, trim);
    arm.position.set(sx * (W / 2 + 0.01 * k), seatY + 0.17 * k, (front + back) / 2 - 0.02 * k);
    g.add(arm);
    const strut = box(0.03 * k, 0.17 * k, 0.04 * k, 0.012 * k, trim);
    strut.position.set(sx * (W / 2 + 0.01 * k), seatY + 0.08 * k, back + 0.12 * k);
    g.add(strut);
  }
  // Under-seat hover unit: a disc, a glowing ring and a light cone to the floor.
  const unitY = seatY - 0.2 * k;
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * k, 0.2 * k, 0.07 * k, 32), trim);
  disc.position.set(0, unitY, (front + back) / 2);
  g.add(disc);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.19 * k, 0.012 * k, 10, 48), glow(accent, 0.95));
  ring.rotation.x = Math.PI / 2;
  ring.position.set(0, unitY - 0.04 * k, (front + back) / 2);
  ring.name = 'ring';
  g.add(ring);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.3 * k, unitY - 0.05 * k, 32, 1, true), glow(accent, 0.16));
  cone.position.set(0, (unitY - 0.05 * k) / 2, (front + back) / 2);
  cone.name = 'cone';
  g.add(cone);
  const floorGlow = new THREE.Mesh(new THREE.CircleGeometry(0.32 * k, 40), glow(accent, 0.3));
  floorGlow.rotation.x = -Math.PI / 2;
  floorGlow.position.set(0, 0.004, (front + back) / 2);
  floorGlow.name = 'floorGlow';
  g.add(floorGlow);
  return g;
}

function keyboardTexture(accent: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const x = c.getContext('2d')!;
  x.fillStyle = 'rgba(10, 30, 45, 0.45)';
  x.fillRect(0, 0, 512, 192);
  x.strokeStyle = '#e8fdff';
  x.fillStyle = accent;
  x.globalAlpha = 0.9;
  x.lineWidth = 4;
  x.strokeRect(4, 4, 504, 184);
  x.lineWidth = 2;
  x.globalAlpha = 0.55;
  const rows = [13, 13, 12, 11];
  rows.forEach((n, r) => {
    const w = 460 / 13.5;
    const off = 26 + r * 9;
    for (let i = 0; i < n; i++) x.strokeRect(off + i * w, 22 + r * 36, w - 6, 28);
  });
  x.strokeRect(150, 22 + 4 * 36 - 4, 210, 22); // space bar
  return new THREE.CanvasTexture(c);
}

/** The projected keyboard she types on: a glowing translucent plane tilted toward her. */
export function buildHoloKeyboard(seatY: number, accent: string, k: number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'holoKeyboard';
  const W = 0.5 * k;
  const D = 0.19 * k;
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshBasicMaterial({
    map: keyboardTexture(accent),
    color: new THREE.Color(accent).lerp(new THREE.Color('#ffffff'), 0.45),
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  plane.rotation.x = -Math.PI / 2 + 0.35;
  g.add(plane);
  const haze = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.08, D * 1.2), glow(accent, 0.22));
  haze.rotation.x = plane.rotation.x;
  haze.position.y = -0.004 * k;
  g.add(haze);
  g.position.set(0, seatY + 0.2 * k, 0.36 * k);
  g.userData.k = k;
  return g;
}
