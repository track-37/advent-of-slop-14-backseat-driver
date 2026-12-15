// The cabin interior module for day 14 "Backseat driver": everything the
// camera sees inside the player's car, built in car space (car faces -Z,
// ground at y = 0, EYE at (0, 1.32, 1.45) per contracts.ts).
//
// Framing this module is tuned for:
//   - the two front headrests (inner edges |x| = 0.26, z ~ 0.45) frame the
//     left/right of the view corridor;
//   - the dash top (y 1.06 at z ~ -0.3) hides the nearest ~8 m of road;
//   - the driver sits left (x -0.40); his head top stays <= 1.45 so he frames
//     rather than blocks, and the passenger side stays open;
//   - nothing comes within 0.3 m of EYE.
//
// update() animates: wheel rotation with steer, head yaw with lag, posture
// with composure (slouched vs upright; slouched = head forward+lower and the
// left arm resting on the door armrest), a ~0.3 s flinch when yell spikes,
// and a subtle speed-scaled vibration.

import * as THREE from 'three';
import type { Cabin, CabinState } from './contracts';

// --- car-space anchors ---------------------------------------------------------

const SEAT_X = 0.4; // seat centres at +/-0.40
const WHEEL_CENTRE = new THREE.Vector3(-SEAT_X, 0.85, 0.02);
const WHEEL_TILT = THREE.MathUtils.degToRad(-25); // face tilted up toward the driver
const WHEEL_R = 0.185;
const WHEEL_MAX_STEER = 1.75; // rad of rim rotation at full steer lock

// Driver skeleton anchors (car space). The pelvis is fixed on the cushion;
// everything else is posed per frame.
const PELVIS = new THREE.Vector3(-SEAT_X, 0.62, 0.38);
const SHOULDER_HALF = 0.165;
const L_UPPER = 0.285; // upper-arm bone length
const L_FORE = 0.265; // forearm bone length

const POSE_UPRIGHT = {
  shoulderMid: new THREE.Vector3(-SEAT_X, 1.07, 0.315),
  head: new THREE.Vector3(-SEAT_X, 1.31, 0.295),
  handL: new THREE.Vector3(-SEAT_X - WHEEL_R, 0.85, 0.02), // 9 o'clock on the rim
  handR: new THREE.Vector3(-SEAT_X + WHEEL_R, 0.85, 0.02), // 3 o'clock
};
const POSE_SLOUCH = {
  shoulderMid: new THREE.Vector3(-SEAT_X, 1.02, 0.29),
  head: new THREE.Vector3(-SEAT_X, 1.235, 0.26),
  handL: new THREE.Vector3(-0.7, 0.985, 0.62), // resting on the door armrest
  handR: new THREE.Vector3(-0.294, 0.712, 0.098), // low right on the rim
};
const ELBOW_HINT_L = new THREE.Vector3(-0.55, -0.95, -0.35);
const ELBOW_HINT_R = new THREE.Vector3(0.55, -0.95, -0.35);

// Flinch envelope: fast attack (~40 ms) to 1, exponential decay, gone by 0.5 s.
const FLINCH_ATTACK = 0.04;
const FLINCH_DECAY = 0.095;
const FLINCH_END = 0.5;
const YELL_JUMP = 0.18; // a yell delta of at least this re-triggers the flinch

// --- small helpers --------------------------------------------------------------

const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _q = new THREE.Quaternion();

/** Position/orient a unit-height mesh so it spans a->b (scale.y = length). */
function placeBone(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
  _dir.copy(b).sub(a);
  const len = _dir.length();
  mesh.position.copy(a).addScaledVector(_dir, 0.5);
  if (len > 1e-6) {
    _dir.divideScalar(len);
    _q.setFromUnitVectors(_up, _dir);
    mesh.quaternion.copy(_q);
  }
  mesh.scale.set(mesh.scale.x, len, mesh.scale.z);
}

const _ikDir = new THREE.Vector3();
const _ikPerp = new THREE.Vector3();

/**
 * Two-bone IK for an arm: given shoulder and a hand target, write the elbow
 * (bending toward `hint`) and the reachable hand position into the out params.
 */
function solveArm(
  shoulder: THREE.Vector3,
  handTarget: THREE.Vector3,
  hint: THREE.Vector3,
  elbow: THREE.Vector3,
  handOut: THREE.Vector3,
): void {
  _ikDir.copy(handTarget).sub(shoulder);
  const dist = _ikDir.length();
  const d = THREE.MathUtils.clamp(dist, Math.abs(L_UPPER - L_FORE) + 0.02, L_UPPER + L_FORE - 0.012);
  _ikDir.normalize();
  const a = (L_UPPER * L_UPPER - L_FORE * L_FORE + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, L_UPPER * L_UPPER - a * a));
  _ikPerp.copy(hint).addScaledVector(_ikDir, -hint.dot(_ikDir));
  if (_ikPerp.lengthSq() < 1e-8) _ikPerp.set(0, -1, 0);
  _ikPerp.normalize();
  elbow.copy(shoulder).addScaledVector(_ikDir, a).addScaledVector(_ikPerp, h);
  handOut.copy(shoulder).addScaledVector(_ikDir, d);
}

function addBox(
  parent: THREE.Object3D,
  mat: THREE.Material,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

// --- materials -------------------------------------------------------------------

/** Charcoal seat fabric: fine weave noise + panel lines with stitching. */
function makeFabricTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  if (g === null) throw new Error('interior: no 2d context');
  g.fillStyle = '#1c1f24';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5200; i++) {
    const v = 22 + Math.random() * 15;
    g.fillStyle = `rgba(${v}, ${v + 3}, ${v + 8}, 0.5)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 1.5, 1.5);
  }
  // Panel seams.
  g.strokeStyle = '#14161a';
  g.lineWidth = 2;
  for (const x of [86, 170]) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, 256);
    g.stroke();
  }
  // Stitching alongside the seams (quiet, not a racing stripe).
  g.strokeStyle = '#33373e';
  g.lineWidth = 1.1;
  g.setLineDash([4, 6]);
  for (const x of [80, 92, 164, 176]) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, 256);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

interface CabinMaterials {
  fabric: THREE.MeshPhysicalMaterial;
  headliner: THREE.MeshPhysicalMaterial;
  dash: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  mirrorFace: THREE.MeshStandardMaterial;
  screen: THREE.MeshStandardMaterial;
  carpet: THREE.MeshStandardMaterial;
  rim: THREE.MeshStandardMaterial;
  spoke: THREE.MeshStandardMaterial;
  jacket: THREE.MeshStandardMaterial;
  jacketDark: THREE.MeshStandardMaterial;
  skin: THREE.MeshStandardMaterial;
  hair: THREE.MeshStandardMaterial;
  hairline: THREE.MeshStandardMaterial;
  pants: THREE.MeshStandardMaterial;
  shoe: THREE.MeshStandardMaterial;
}

// three.js only honours material.envMapIntensity when material.envMap is set;
// with a null envMap it copies scene.environmentIntensity instead (see
// WebGLRenderer). The cabin binds the scene environment onto its own materials
// on first update (bindEnvironment), so the interior can stay dark while the
// sky outside stays bright. The wanted intensity rides on userData.envI.
function setEnvI(m: THREE.Material, v: number): void {
  m.userData.envI = v;
}

function makeMaterials(): CabinMaterials {
  const fabricTex = makeFabricTexture();
  const mats: CabinMaterials = {
    fabric: new THREE.MeshPhysicalMaterial({
      map: fabricTex,
      roughness: 0.95,
      metalness: 0,
      sheen: 0.4,
      sheenColor: new THREE.Color(0x4a4d52),
      sheenRoughness: 1.0,
    }),
    headliner: new THREE.MeshPhysicalMaterial({
      color: 0x6a6d72,
      roughness: 0.95,
      metalness: 0,
      sheen: 0.35,
      sheenRoughness: 0.95,
    }),
    dash: new THREE.MeshStandardMaterial({ color: 0x17191e, roughness: 0.88, metalness: 0 }),
    trim: new THREE.MeshStandardMaterial({ color: 0x0d0e12, roughness: 0.7, metalness: 0 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xdfe3e8, metalness: 1, roughness: 0.25 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0x0d1418,
      roughness: 0.02,
      metalness: 0,
      transparent: true,
      opacity: 0.06,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    mirrorFace: new THREE.MeshStandardMaterial({
      color: 0x0a0d10,
      metalness: 1,
      roughness: 0.05,
    }),
    screen: new THREE.MeshStandardMaterial({
      color: 0x05070c,
      emissive: 0x1c3d5c,
      emissiveIntensity: 0.5,
      roughness: 0.15,
      metalness: 0,
    }),
    carpet: new THREE.MeshStandardMaterial({ color: 0x121316, roughness: 1, metalness: 0 }),
    rim: new THREE.MeshStandardMaterial({ color: 0x23252b, roughness: 0.5, metalness: 0.1 }),
    spoke: new THREE.MeshStandardMaterial({ color: 0x3a3d44, roughness: 0.45, metalness: 0.5 }),
    jacket: new THREE.MeshStandardMaterial({
      color: 0x8f4522,
      roughness: 0.72,
      metalness: 0,
      emissive: 0x40200e,
      emissiveIntensity: 0.45,
    }),
    jacketDark: new THREE.MeshStandardMaterial({ color: 0x633016, roughness: 0.75, metalness: 0, emissive: 0x2c160a, emissiveIntensity: 0.45 }),
    skin: new THREE.MeshStandardMaterial({ color: 0xb98a68, roughness: 0.6, metalness: 0, emissive: 0x2a160c, emissiveIntensity: 0.35 }),
    hair: new THREE.MeshStandardMaterial({ color: 0x241b14, roughness: 0.85, metalness: 0 }),
    hairline: new THREE.MeshStandardMaterial({ color: 0x4a382a, roughness: 0.8, metalness: 0 }),
    pants: new THREE.MeshStandardMaterial({ color: 0x23252b, roughness: 0.9, metalness: 0 }),
    shoe: new THREE.MeshStandardMaterial({ color: 0x17181c, roughness: 0.6, metalness: 0 }),
  };
  // Wanted IBL intensity per surface class (interior stays dark against the sky).
  setEnvI(mats.fabric, 0.25);
  setEnvI(mats.headliner, 0.3);
  setEnvI(mats.dash, 0.3);
  setEnvI(mats.trim, 0.3);
  setEnvI(mats.chrome, 0.9);
  setEnvI(mats.glass, 1.2);
  setEnvI(mats.mirrorFace, 1.2);
  setEnvI(mats.screen, 0.4);
  setEnvI(mats.carpet, 0.25);
  setEnvI(mats.rim, 0.4);
  setEnvI(mats.spoke, 0.4);
  setEnvI(mats.jacket, 0.3);
  setEnvI(mats.jacketDark, 0.3);
  setEnvI(mats.skin, 0.3);
  setEnvI(mats.hair, 0.55);
  setEnvI(mats.hairline, 0.4);
  setEnvI(mats.pants, 0.4);
  setEnvI(mats.shoe, 0.4);
  return mats;
}

// --- seats ------------------------------------------------------------------------

function buildSeat(mats: CabinMaterials, x: number): THREE.Group {
  const g = new THREE.Group();
  g.position.x = x;

  // Cushion (extends forward from the seatback, toward -Z).
  const cushion = addBox(g, mats.fabric, 0.52, 0.15, 0.5, 0, 0.5, 0.2);
  cushion.rotation.x = -0.05; // front edge dips slightly

  // Reclined seatback. Its top stays low (y ~0.94): from the back seat the
  // sight line over it clears the driver's torso, arms and the wheel rim.
  const back = addBox(g, mats.fabric, 0.5, 0.44, 0.15, 0, 0.72, 0.52);
  back.rotation.x = 0.12;

  // Side bolsters on back and cushion.
  for (const side of [-1, 1]) {
    const bb = addBox(g, mats.fabric, 0.075, 0.4, 0.115, side * 0.2125, 0.74, 0.475);
    bb.rotation.x = 0.12;
    addBox(g, mats.fabric, 0.075, 0.115, 0.46, side * 0.2225, 0.545, 0.2);
  }

  // Headrest: two posts into the seatback top, then the pad. Inner edges land
  // at |x| = 0.26 so the headrests frame the view corridor; the pad is narrow
  // (outer edge 0.50) so the driver's door-side shoulder clears it.
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.12, 8), mats.spoke);
    post.position.set(side * 0.075, 0.97, 0.5);
    post.castShadow = true;
    g.add(post);
  }
  addBox(g, mats.fabric, 0.24, 0.22, 0.11, 0, 1.11, 0.48);

  return g;
}

// --- dashboard --------------------------------------------------------------------

function buildDashboard(mats: CabinMaterials): { group: THREE.Group; spin: THREE.Group; tilt: THREE.Group } {
  const g = new THREE.Group();

  // Top slab: its upper edge (y 1.06) is what hides the nearest ~8 m of road.
  addBox(g, mats.dash, 1.6, 0.11, 0.4, 0, 1.005, -0.3);
  // Dash face below it.
  addBox(g, mats.dash, 1.6, 0.62, 0.12, 0, 0.68, -0.5);
  // Knee bolster under the face.
  addBox(g, mats.dash, 1.56, 0.2, 0.16, 0, 0.44, -0.42);
  // Bright trim strip across the face.
  addBox(g, mats.chrome, 1.58, 0.02, 0.02, 0, 0.945, -0.445);
  // Defroster grille hint on the top slab.
  addBox(g, mats.trim, 0.9, 0.008, 0.06, 0, 1.062, -0.44);
  // Glovebox seam on the passenger side.
  addBox(g, mats.trim, 0.55, 0.01, 0.012, 0.4, 0.66, -0.4415);

  // Faint centre screen (mostly hidden from the back seat by the dash top,
  // but it grounds the centre stack in the ext view).
  const screen = addBox(g, mats.screen, 0.3, 0.185, 0.02, 0, 0.9, -0.43);
  screen.rotation.x = -0.15;
  screen.castShadow = false;

  // Air vents: two slots each, centre pair and outboard pair.
  for (const vx of [-0.6, -0.24, 0.24, 0.6]) {
    addBox(g, mats.trim, 0.15, 0.06, 0.015, vx, 0.965, -0.442);
    addBox(g, mats.rim, 0.13, 0.012, 0.018, vx, 0.955, -0.441);
    addBox(g, mats.rim, 0.13, 0.012, 0.018, vx, 0.975, -0.441);
  }

  // Steering column from the dash face to the wheel hub.
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.52, 10), mats.trim);
  column.position.set(-SEAT_X, 0.815, -0.24);
  column.rotation.x = Math.PI / 2 - 0.14;
  column.castShadow = true;
  g.add(column);

  // Steering wheel: tilt group (fixed rake) -> spin group (rotates with steer).
  const tilt = new THREE.Group();
  tilt.position.copy(WHEEL_CENTRE);
  tilt.rotation.x = WHEEL_TILT;
  const spin = new THREE.Group();
  tilt.add(spin);

  const rimMesh = new THREE.Mesh(new THREE.TorusGeometry(WHEEL_R, 0.021, 12, 36), mats.rim);
  rimMesh.castShadow = true;
  spin.add(rimMesh);

  // Three spokes: 9, 3 and 6 o'clock.
  const spokeL = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.03, 0.018), mats.spoke);
  spokeL.position.set(-0.1, 0, 0);
  const spokeR = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.03, 0.018), mats.spoke);
  spokeR.position.set(0.1, 0, 0);
  const spokeB = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.155, 0.018), mats.spoke);
  spokeB.position.set(0, -0.1, 0);
  for (const s of [spokeL, spokeR, spokeB]) {
    s.castShadow = true;
    spin.add(s);
  }

  // Hub + emblem.
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.045, 14), mats.spoke);
  hub.rotation.x = Math.PI / 2;
  hub.castShadow = true;
  spin.add(hub);
  addBox(spin, mats.chrome, 0.03, 0.03, 0.012, 0, 0, 0.028);

  g.add(tilt);
  return { group: g, spin, tilt };
}

// --- windshield frame, headliner, mirror ------------------------------------------

function buildGlassHouse(mats: CabinMaterials): THREE.Group {
  const g = new THREE.Group();

  // Windshield glass: subtle tinted plane from the dash cowl up to the header.
  // The top edge sits high (y 1.72) so the opening gains a few degrees of sky
  // and road over the dash line.
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.46, 0.908), mats.glass);
  glass.position.set(0, 1.389, -0.19);
  glass.rotation.x = THREE.MathUtils.degToRad(43.2);
  g.add(glass);

  // Header strip the glass tucks into, headliner fabric.
  addBox(g, mats.headliner, 1.44, 0.1, 0.09, 0, 1.72, 0.13);

  // Headliner: single-sided plane facing down (dollhouse-readable from above
  // in the ext view), raked back ~2° from a high front edge. Its nearest point
  // stays ~0.40 m above EYE, well outside the keep-out sphere.
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.75), mats.headliner);
  roof.position.set(0, 1.7395, 0.972);
  roof.rotation.x = THREE.MathUtils.degToRad(92);
  roof.receiveShadow = true;
  g.add(roof);

  // A-pillars: slanted boxes from the dash corners up to the roof edge.
  const pillarGeo = new THREE.BoxGeometry(0.085, 0.96, 0.075);
  for (const side of [-1, 1]) {
    const bottom = new THREE.Vector3(side * 0.745, 1.03, -0.47);
    const top = new THREE.Vector3(side * 0.67, 1.72, 0.15);
    const pillar = new THREE.Mesh(pillarGeo, mats.headliner);
    placeBone(pillar, bottom, top);
    pillar.castShadow = true;
    pillar.receiveShadow = true;
    g.add(pillar);
  }

  // Rear-view mirror: stem into the header, thin dark shell, and a near-black
  // reflective face (the face is what reads as "mirror"; a bright face or a
  // bare housing edge reads as a picture frame).
  const mirror = new THREE.Group();
  mirror.position.set(-0.15, 1.56, 0.155);
  mirror.rotation.x = 0.12; // face tilted down toward the driver
  addBox(mirror, mats.trim, 0.022, 0.13, 0.022, 0, 0.085, 0); // stem (into header)
  addBox(mirror, mats.trim, 0.27, 0.095, 0.03, 0, 0, 0); // shell
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.066), mats.mirrorFace);
  face.position.set(0, 0, 0.0165); // 1.5 mm proud of the shell front
  mirror.add(face);
  g.add(mirror);

  return g;
}

// --- body structure: doors, pillars, floor, rear bench ----------------------------

function buildStructure(mats: CabinMaterials): THREE.Group {
  const g = new THREE.Group();

  // Floor pan + transmission hump.
  addBox(g, mats.carpet, 1.52, 0.05, 2.55, 0, 0.105, 0.625);
  addBox(g, mats.carpet, 0.26, 0.1, 1.1, 0, 0.18, 0.3);

  // Centre console (below the back-seat sightline; grounds the ext view).
  addBox(g, mats.trim, 0.24, 0.3, 0.85, 0, 0.42, 0.3);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), mats.chrome);
  knob.position.set(0, 0.6, 0.12);
  knob.castShadow = true;
  g.add(knob);

  // Doors: trim panel, armrest, chrome pull, beltline cap.
  for (const side of [-1, 1]) {
    addBox(g, mats.dash, 0.055, 0.78, 2.1, side * 0.785, 0.72, 0.65);
    addBox(g, mats.trim, 0.11, 0.085, 0.6, side * 0.72, 0.92, 0.72); // armrest
    addBox(g, mats.chrome, 0.02, 0.03, 0.14, side * 0.752, 0.99, 0.42); // pull
    addBox(g, mats.trim, 0.06, 0.05, 2.05, side * 0.785, 1.115, 0.65); // beltline
    // B-pillar up to the roof edge.
    addBox(g, mats.headliner, 0.075, 0.63, 0.1, side * 0.775, 1.315, 0.95);
    // Side glass, barely-there tint like the windshield.
    const win = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.46), mats.glass);
    win.position.set(side * 0.79, 1.36, 0.65);
    win.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    g.add(win);
  }

  // Rear bench: the camera sits over this cushion; it grounds the ext view and
  // any camera that looks down. Headrests stay clear of the EYE keep-out sphere.
  addBox(g, mats.fabric, 1.36, 0.16, 0.62, 0, 0.5, 1.38);
  const rearBack = addBox(g, mats.fabric, 1.36, 0.62, 0.15, 0, 0.86, 1.8);
  rearBack.rotation.x = 0.1;
  for (const rx of [-0.42, 0, 0.42]) {
    addBox(g, mats.fabric, 0.26, 0.2, 0.1, rx, 1.24, 1.78);
  }

  return g;
}

// --- the driver ---------------------------------------------------------------------

interface DriverRig {
  group: THREE.Group;
  torso: THREE.Mesh;
  yoke: THREE.Mesh;
  deltoidL: THREE.Mesh;
  deltoidR: THREE.Mesh;
  upperL: THREE.Mesh;
  upperR: THREE.Mesh;
  foreL: THREE.Mesh;
  foreR: THREE.Mesh;
  elbowL: THREE.Mesh;
  elbowR: THREE.Mesh;
  handL: THREE.Mesh;
  handR: THREE.Mesh;
  cuffL: THREE.Mesh;
  cuffR: THREE.Mesh;
  neck: THREE.Mesh;
  collar: THREE.Mesh;
  head: THREE.Group;
}

function buildDriver(mats: CabinMaterials): DriverRig {
  const group = new THREE.Group();
  group.name = 'driver';

  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.18, 1, 16), mats.jacket);
  torso.scale.set(1.1, 1, 0.7); // chest wider than deep
  torso.castShadow = true;
  torso.receiveShadow = true;
  group.add(torso);

  // Hips (pants) bridging torso and seat.
  const hips = new THREE.Mesh(new THREE.SphereGeometry(0.1, 14, 10), mats.pants);
  hips.position.copy(PELVIS).add(new THREE.Vector3(0, -0.02, 0.02));
  hips.scale.set(1.9, 1.3, 1.6);
  hips.castShadow = true;
  group.add(hips);

  // Shoulder yoke + deltoids.
  const yoke = new THREE.Mesh(new THREE.CapsuleGeometry(0.082, 0.21, 6, 12), mats.jacket);
  yoke.rotation.z = Math.PI / 2;
  yoke.castShadow = true;
  group.add(yoke);
  const deltoidL = new THREE.Mesh(new THREE.SphereGeometry(0.088, 12, 10), mats.jacket);
  const deltoidR = new THREE.Mesh(new THREE.SphereGeometry(0.088, 12, 10), mats.jacket);
  deltoidL.castShadow = true;
  deltoidR.castShadow = true;
  group.add(deltoidL, deltoidR);

  // Arms: two-segment bones with sphere elbows, cuffs and hands.
  const upperL = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.055, 1, 10), mats.jacket);
  const upperR = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.055, 1, 10), mats.jacket);
  const foreL = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.05, 1, 10), mats.jacket);
  const foreR = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.05, 1, 10), mats.jacket);
  const elbowL = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), mats.jacket);
  const elbowR = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), mats.jacket);
  const cuffL = new THREE.Mesh(new THREE.CylinderGeometry(0.047, 0.05, 1, 10), mats.jacketDark);
  const cuffR = new THREE.Mesh(new THREE.CylinderGeometry(0.047, 0.05, 1, 10), mats.jacketDark);
  const handL = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 10), mats.skin);
  const handR = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 10), mats.skin);
  handL.scale.set(0.95, 0.8, 1.15);
  handR.scale.set(0.95, 0.8, 1.15);
  for (const m of [upperL, upperR, foreL, foreR, elbowL, elbowR, cuffL, cuffR, handL, handR]) {
    m.castShadow = true;
    group.add(m);
  }

  // Neck.
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.055, 1, 10), mats.skin);
  neck.castShadow = true;
  group.add(neck);

  // Head group: skull, hair cap, nose hint. Seen from behind, so no face detail.
  const head = new THREE.Group();
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.105, 20, 16), mats.skin);
  skull.scale.set(0.96, 1.12, 1.0);
  skull.castShadow = true;
  head.add(skull);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.108, 20, 16), mats.hair);
  hair.scale.set(1.0, 1.06, 1.0);
  hair.position.set(0, 0.012, 0.022); // covers back/top; face side stays skin
  hair.castShadow = true;
  head.add(hair);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 8), mats.skin);
  nose.position.set(0, -0.005, -0.102);
  head.add(nose);
  // Hairline rim: a slightly lighter band at the nape/temple break so the hair
  // cap is not a featureless ball from behind. Sits proud of the hair sphere
  // (which bulges backwards) at nape height.
  const hairline = new THREE.Mesh(new THREE.TorusGeometry(0.104, 0.007, 6, 18), mats.hairline);
  hairline.rotation.x = Math.PI / 2;
  hairline.position.set(0, -0.012, 0.022);
  head.add(hairline);
  // Ear hints peeking past the hair cap on both sides.
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), mats.skin);
    ear.scale.set(0.55, 1, 0.75);
    ear.position.set(side * 0.104, -0.015, 0.02);
    head.add(ear);
  }
  group.add(head);

  // Collar: shirt-fabric ring at the neck base so head and torso don't merge.
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.07, 1, 12, 1, true), mats.jacketDark);
  collar.castShadow = true;
  group.add(collar);

  // Static legs (hidden by the dash from the back seat; they complete the ext view).
  for (const side of [-1, 1]) {
    const hip = new THREE.Vector3(-SEAT_X + side * 0.095, 0.615, 0.4);
    const knee = new THREE.Vector3(-SEAT_X + side * 0.1, 0.585, -0.055);
    const ankle = new THREE.Vector3(-SEAT_X + side * 0.1, 0.165, -0.155);
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.075, 1, 10), mats.pants);
    placeBone(thigh, hip, knee);
    const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.055, 1, 10), mats.pants);
    placeBone(shin, knee, ankle);
    thigh.castShadow = true;
    shin.castShadow = true;
    group.add(thigh, shin);
    const foot = addBox(group, mats.shoe, 0.085, 0.05, 0.23, -SEAT_X + side * 0.1, 0.155, -0.24);
    foot.castShadow = true;
  }

  return {
    group,
    torso,
    yoke,
    deltoidL,
    deltoidR,
    upperL,
    upperR,
    foreL,
    foreR,
    elbowL,
    elbowR,
    handL,
    handR,
    cuffL,
    cuffR,
    neck,
    collar,
    head,
  };
}

// --- assembly ------------------------------------------------------------------------

export function buildCabin(): Cabin {
  const root = new THREE.Group();
  root.name = 'cabin';
  const mats = makeMaterials();

  root.add(buildSeat(mats, -SEAT_X));
  root.add(buildSeat(mats, SEAT_X));
  const dash = buildDashboard(mats);
  root.add(dash.group);
  root.add(buildGlassHouse(mats));
  root.add(buildStructure(mats));
  const driver = buildDriver(mats);
  root.add(driver.group);

  // --- animation state -----------------------------------------------------------
  let clock = 0;
  let steerSm = 0;
  let posture = 1; // 0 slouched .. 1 upright, eased toward s.composure
  let headYaw = 0;
  let flinchT = FLINCH_END + 1; // start "done"
  let prevYell = 0;
  let boundEnv: THREE.Texture | null | undefined; // undefined = not tried yet

  // three.js ignores material.envMapIntensity while material.envMap is null (it
  // copies scene.environmentIntensity instead), so bind the scene environment
  // onto the cabin's own materials the first time we can see the scene. That
  // keeps the interior dark under a bright sky without the game having to know.
  function bindEnvironment(): void {
    let node: THREE.Object3D | null = root;
    while (node !== null && node.parent !== null) node = node.parent;
    if (node === null) return;
    const env = (node as THREE.Scene).environment ?? null;
    if (env === boundEnv) return;
    boundEnv = env;
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of list) {
        const sm = m as THREE.MeshStandardMaterial;
        sm.envMap = env;
        const want = sm.userData.envI;
        sm.envMapIntensity = typeof want === 'number' ? want : 1;
        sm.needsUpdate = true;
      }
    });
  }

  // Scratch vectors (allocated once; update runs every frame).
  const shoulderMid = new THREE.Vector3();
  const headPos = new THREE.Vector3();
  const handLTarget = new THREE.Vector3();
  const handRTarget = new THREE.Vector3();
  const shoulderL = new THREE.Vector3();
  const shoulderR = new THREE.Vector3();
  const elbowL = new THREE.Vector3();
  const elbowR = new THREE.Vector3();
  const handL = new THREE.Vector3();
  const handR = new THREE.Vector3();
  const torsoA = new THREE.Vector3();
  const torsoB = new THREE.Vector3();
  const neckA = new THREE.Vector3();
  const neckB = new THREE.Vector3();
  const cuffA = new THREE.Vector3();
  const cuffB = new THREE.Vector3();
  const neckDir = new THREE.Vector3();
  const collarA = new THREE.Vector3();
  const collarB = new THREE.Vector3();

  function update(dt: number, s: CabinState): void {
    bindEnvironment();
    clock += dt;

    // Smoothed inputs.
    steerSm += (s.steer - steerSm) * (1 - Math.exp(-8 * dt));
    posture += (s.composure - posture) * (1 - Math.exp(-2.2 * dt));

    // Flinch: a jump in yell re-triggers; envelope peaks ~40 ms in, gone by 0.5 s.
    if (s.yell - prevYell >= YELL_JUMP) flinchT = 0;
    prevYell = s.yell;
    flinchT += dt;
    const flinch =
      flinchT < FLINCH_END
        ? Math.min(flinchT / FLINCH_ATTACK, 1) * Math.exp(-Math.max(0, flinchT - FLINCH_ATTACK) / FLINCH_DECAY)
        : 0;

    // Steering wheel.
    dash.spin.rotation.z = -steerSm * WHEEL_MAX_STEER;

    // Vibration, scaled by speed.
    const amp = 0.0016 * Math.min(s.speed / 26, 1.25);
    const vy = (Math.sin(clock * 41.3) + 0.5 * Math.sin(clock * 63.1)) * amp;
    const vx = Math.sin(clock * 29.7 + 1.7) * amp * 0.5;
    driver.group.position.set(vx, vy, 0);
    dash.tilt.position.y = WHEEL_CENTRE.y + vy * 0.35;

    // Posture: lerp joint targets between slouch and upright, then add flinch.
    shoulderMid.lerpVectors(POSE_SLOUCH.shoulderMid, POSE_UPRIGHT.shoulderMid, posture);
    headPos.lerpVectors(POSE_SLOUCH.head, POSE_UPRIGHT.head, posture);
    handLTarget.lerpVectors(POSE_SLOUCH.handL, POSE_UPRIGHT.handL, posture);
    handRTarget.lerpVectors(POSE_SLOUCH.handR, POSE_UPRIGHT.handR, posture);
    shoulderMid.y += 0.02 * flinch; // shoulders rise
    headPos.y += 0.022 * flinch; // head snaps up...
    headPos.z += 0.01 * flinch; // ...and slightly back

    shoulderL.copy(shoulderMid).x -= SHOULDER_HALF;
    shoulderR.copy(shoulderMid).x += SHOULDER_HALF;

    // Torso, yoke, deltoids.
    torsoA.copy(PELVIS).y -= 0.02;
    torsoB.copy(shoulderMid).y += 0.06;
    placeBone(driver.torso, torsoA, torsoB); // keeps the build-time x/z squash
    driver.yoke.position.copy(shoulderMid);
    driver.deltoidL.position.copy(shoulderL);
    driver.deltoidR.position.copy(shoulderR);

    // Arms via two-bone IK.
    solveArm(shoulderL, handLTarget, ELBOW_HINT_L, elbowL, handL);
    solveArm(shoulderR, handRTarget, ELBOW_HINT_R, elbowR, handR);
    placeBone(driver.upperL, shoulderL, elbowL);
    placeBone(driver.upperR, shoulderR, elbowR);
    placeBone(driver.foreL, elbowL, handL);
    placeBone(driver.foreR, elbowR, handR);
    driver.elbowL.position.copy(elbowL);
    driver.elbowR.position.copy(elbowR);
    driver.handL.position.copy(handL);
    driver.handR.position.copy(handR);
    // Cuffs: short dark rings near each wrist, aligned with the forearm.
    cuffA.copy(handL).sub(elbowL).normalize().multiplyScalar(-0.075).add(handL);
    cuffB.copy(handL).sub(elbowL).normalize().multiplyScalar(-0.03).add(handL);
    placeBone(driver.cuffL, cuffA, cuffB);
    cuffA.copy(handR).sub(elbowR).normalize().multiplyScalar(-0.075).add(handR);
    cuffB.copy(handR).sub(elbowR).normalize().multiplyScalar(-0.03).add(handR);
    placeBone(driver.cuffR, cuffA, cuffB);

    // Neck + head.
    neckA.copy(shoulderMid).y += 0.03;
    neckB.copy(headPos).y -= 0.095;
    placeBone(driver.neck, neckA, neckB);
    // Collar rides at the neck base, aligned with the neck.
    neckDir.copy(neckB).sub(neckA).normalize();
    collarA.copy(neckA);
    collarB.copy(neckA).addScaledVector(neckDir, 0.055);
    placeBone(driver.collar, collarA, collarB);
    driver.head.position.copy(headPos);
    // Head yaws opposite the steer with a lag (attention on the road), nods
    // forward when slouched, snaps up on a flinch.
    const targetYaw = -steerSm * 0.1;
    headYaw += (targetYaw - headYaw) * (1 - Math.exp(-2.5 * dt));
    const pitch = -0.12 * (1 - posture) + 0.1 * flinch;
    driver.head.rotation.set(pitch, headYaw, 0);
  }

  return { root, update };
}
