// Traffic vehicle roster for day 14 "Backseat driver".
//
// Every kind is drawn as a SIDE PROFILE in metres (+x = nose, y up), extruded
// across the width with a small bevel so the shoulders round over, then rotated
// so the nose faces -Z. Wheel arches are cut into the profile with absarc. The
// cabin glass is a second, narrower extrusion (windscreen + side windows + rear
// glass as one shell) sitting slightly proud of the body so nothing z-fights.
//
// Geometry is shared per kind via a lazy module-level cache; only the paint and
// lamp materials are per rig (setBrake() is per rig). Materials follow the
// look-dev policy in contracts.ts: clearcoat paint, near-black glass at
// roughness 0.05, rubber 0.95, chrome metalness 1.

import * as THREE from 'three';
import type { VehicleFactory, VehicleKind, VehicleRig, WheelRig } from './contracts';

type Pt = readonly [number, number];

interface ArchSpec {
  /** Axle position along the profile x axis (metres, +x = nose). */
  x: number;
  /** Arch cut-out radius. */
  r: number;
}

// --- shared materials (built once, used by every rig) -------------------------

interface SharedMats {
  glass: THREE.MeshPhysicalMaterial;
  tireSide: THREE.MeshStandardMaterial;
  hub: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
  plate: THREE.MeshStandardMaterial;
  trailer: THREE.MeshStandardMaterial;
  amber: THREE.MeshStandardMaterial;
}

let shared: SharedMats | null = null;

function sharedMats(): SharedMats {
  if (shared !== null) return shared;

  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x0b0e13,
    roughness: 0.05,
    metalness: 0,
    envMapIntensity: 1.2,
  });

  const tireSide = new THREE.MeshStandardMaterial({
    color: 0x141414,
    roughness: 0.95,
    metalness: 0,
    map: makeTireSideTexture(),
  });

  const hub = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.55,
    metalness: 0.35,
    envMapIntensity: 0.6,
    map: makeHubTexture(),
  });

  const trim = new THREE.MeshStandardMaterial({
    color: 0x1b1d20,
    roughness: 0.7,
    metalness: 0.1,
  });

  const chrome = new THREE.MeshStandardMaterial({
    color: 0xc9ced6,
    roughness: 0.25,
    metalness: 1,
  });

  const plate = new THREE.MeshStandardMaterial({
    color: 0xe8e8e0,
    roughness: 0.6,
    metalness: 0,
  });

  const trailer = new THREE.MeshStandardMaterial({
    color: 0xf2f2ee,
    roughness: 0.55,
    metalness: 0.05,
    map: makeTrailerSideTexture(),
  });

  const amber = new THREE.MeshStandardMaterial({
    color: 0x7a4a08,
    emissive: 0xffa21f,
    emissiveIntensity: 0.9,
    roughness: 0.4,
  });

  shared = { glass, tireSide, hub, trim, chrome, plate, trailer, amber };
  return shared;
}

// --- canvas textures ----------------------------------------------------------

function makeHubTexture(): THREE.CanvasTexture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const g = c.getContext('2d');
  if (g === null) throw new Error('vehicles: no 2d context for hub texture');
  const cx = s / 2;
  const cy = s / 2;

  // Outer edge of the tyre.
  g.fillStyle = '#161616';
  g.fillRect(0, 0, s, s);

  // Sidewall: a visible grey band with a lighter lettering-ish dash ring so
  // the wheel does not read as a black gap against the arch.
  g.fillStyle = '#4f4f4f';
  g.beginPath();
  g.arc(cx, cy, 52, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#8f8f8f';
  g.lineWidth = 2;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    g.beginPath();
    g.arc(cx, cy, 48, a, a + 0.28);
    g.stroke();
  }

  // Rim lip shadow, then the alloy face.
  g.fillStyle = '#202020';
  g.beginPath();
  g.arc(cx, cy, 44, 0, Math.PI * 2);
  g.fill();
  const rim = g.createRadialGradient(cx - 8, cy - 8, 6, cx, cy, 40);
  rim.addColorStop(0, '#a8aeb6');
  rim.addColorStop(0.7, '#71777f');
  rim.addColorStop(1, '#484d54');
  g.fillStyle = rim;
  g.beginPath();
  g.arc(cx, cy, 40, 0, Math.PI * 2);
  g.fill();

  // Five dark spokes so rotation is obvious.
  g.strokeStyle = '#191c20';
  g.lineWidth = 9;
  g.lineCap = 'round';
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.35;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * 11, cy + Math.sin(a) * 11);
    g.lineTo(cx + Math.cos(a) * 36, cy + Math.sin(a) * 36);
    g.stroke();
  }

  // Hub cap disc with a logo-ish centre.
  g.fillStyle = '#b7bdc5';
  g.beginPath();
  g.arc(cx, cy, 11, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#2b2f34';
  g.lineWidth = 3;
  g.beginPath();
  g.arc(cx, cy, 6, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#2b2f34';
  g.beginPath();
  g.arc(cx, cy, 2.5, 0, Math.PI * 2);
  g.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeTireSideTexture(): THREE.CanvasTexture {
  const w = 64;
  const h = 32;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g === null) throw new Error('vehicles: no 2d context for tyre texture');

  g.fillStyle = '#181818';
  g.fillRect(0, 0, w, h);
  // Sidewall rings near each rim edge.
  g.fillStyle = '#242424';
  g.fillRect(0, Math.round(h * 0.16), w, 2);
  g.fillRect(0, Math.round(h * 0.82), w, 2);
  // A little speckle so the sidewall is not flat.
  for (let i = 0; i < 240; i++) {
    const v = 20 + Math.random() * 14;
    g.fillStyle = `rgba(${v}, ${v}, ${v}, 0.5)`;
    g.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

function makeTrailerSideTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g === null) throw new Error('vehicles: no 2d context for trailer texture');

  g.fillStyle = '#f4f4f0';
  g.fillRect(0, 0, w, h);

  // Vertical ribbing: a shadow line plus a highlight line per rib so the
  // corrugation reads even at traffic distance.
  for (let x = 14; x < w; x += 24) {
    g.fillStyle = '#a9a9a1';
    g.fillRect(x, 10, 3, h - 20);
    g.fillStyle = '#ffffff';
    g.fillRect(x + 3, 10, 2, h - 20);
  }
  // Top and bottom rails.
  g.fillStyle = '#c9c9c2';
  g.fillRect(0, 0, w, 8);
  g.fillRect(0, h - 8, w, 8);
  // Subtle dirt gradient at the bottom.
  const grad = g.createLinearGradient(0, h - 60, 0, h);
  grad.addColorStop(0, 'rgba(90, 88, 80, 0)');
  grad.addColorStop(1, 'rgba(90, 88, 80, 0.25)');
  g.fillStyle = grad;
  g.fillRect(0, h - 60, w, 60);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// --- profile extrusion --------------------------------------------------------

/**
 * Body geometry from a side profile. `outline` runs from the front bottom
 * corner (index 0) up over the body and back down to the rear bottom corner
 * (last index); the two bottom corners must share a y. The bottom edge between
 * them is generated with wheel-arch cut-outs at the given axle positions.
 *
 * Extruded across `width` with a small bevel, then rotated so the nose faces
 * -Z and the width lies along X (re-centred on x = 0).
 */
function extrudeProfile(
  outline: readonly Pt[],
  arches: readonly ArchSpec[],
  width: number,
  bevel: number,
): THREE.BufferGeometry {
  const front = outline[0];
  const rear = outline[outline.length - 1];
  if (front === undefined || rear === undefined) {
    throw new Error('vehicles: profile needs at least two points');
  }

  const shape = new THREE.Shape();
  shape.moveTo(rear[0], rear[1]);

  // Bottom edge, rear -> front, with arch cut-overs.
  const sorted = [...arches].sort((a, b) => a.x - b.x);
  let cursor = rear[0];
  for (const arch of sorted) {
    const a = arch.x - arch.r;
    const b = arch.x + arch.r;
    if (b <= cursor) continue;
    if (a > cursor) shape.lineTo(a, rear[1]);
    shape.absarc(arch.x, rear[1], arch.r, Math.PI, 0, true);
    cursor = b;
  }
  shape.lineTo(front[0], front[1]);

  // Outline, front -> rear.
  for (let i = 1; i < outline.length; i++) {
    const p = outline[i];
    if (p !== undefined) shape.lineTo(p[0], p[1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width - 2 * bevel,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    // three.js offsets the mid-section OUTWARD by bevelSize; pulling the bevel
    // start back by the same amount keeps the mid-section (hood, roof, fascia)
    // exactly on the drawn profile and insets only the side caps, which is
    // where the shoulder round-over should live.
    bevelOffset: -bevel,
    bevelSegments: 2,
    curveSegments: 8,
    steps: 1,
  });
  finishExtrusion(geo);
  return geo;
}

/**
 * Cabin glass shell: a flat-edged polygon (the window band in side view)
 * extruded across `width` with no bevel. Same rotation/centring as the body.
 */
function extrudeBand(pts: readonly Pt[], width: number): THREE.BufferGeometry {
  const first = pts[0];
  if (first === undefined) throw new Error('vehicles: empty glass band');
  const shape = new THREE.Shape();
  shape.moveTo(first[0], first[1]);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    if (p !== undefined) shape.lineTo(p[0], p[1]);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: false,
    curveSegments: 4,
    steps: 1,
  });
  finishExtrusion(geo);
  return geo;
}

/** Rotate profile-space extrusion into world space: nose -Z, width along X. */
function finishExtrusion(geo: THREE.BufferGeometry): void {
  geo.rotateY(Math.PI / 2);
  // Extrusion ran along local z from -bevel..depth+bevel; recentre on x.
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  if (bb !== null) {
    geo.translate(-(bb.min.x + bb.max.x) / 2, 0, 0);
  }
}

/**
 * Greenhouse taper (tumblehome): above the beltline the extrusion's vertical
 * sides lean inward toward the roof, so the cabin reads as a cabin and not a
 * box. Applied to the body and its glass band with the same parameters so the
 * two stay parallel.
 */
function taperGeometry(geo: THREE.BufferGeometry, beltY: number, topY: number, k: number): void {
  const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
  if (pos === undefined) return;
  const span = topY - beltY;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y > beltY) {
      const t = span > 0 ? Math.min(1, (y - beltY) / span) : 0;
      pos.setX(i, pos.getX(i) * (1 - k * t));
    }
  }
  pos.needsUpdate = true;
}

/**
 * Cabin glass band from a greenhouse quadrilateral, computed so the shell sits
 * slightly proud of the body: the windscreen and rear-glass edges are offset
 * outward, the roof edge is dropped so a painted roof edge shows, and the band
 * is clipped between a raised beltline and the dropped roof line.
 *
 * `wsBase`..`rearBase` are the body profile points: windscreen base, roof
 * front, roof rear, rear-glass base (profile space, +x = nose).
 */
function glassBand(
  wsBase: Pt,
  roofFront: Pt,
  roofRear: Pt,
  rearBase: Pt,
  out: number,
  roofDrop: number,
  beltRaise: number,
): Pt[] {
  // Outward normal of an edge a->b is (dy, -dx) normalised (nose-side up).
  const norm = (ax: number, ay: number, bx: number, by: number): Pt => {
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    return [dy / len, -dx / len];
  };

  const wn = norm(wsBase[0], wsBase[1], roofFront[0], roofFront[1]);
  const rn = norm(roofRear[0], roofRear[1], rearBase[0], rearBase[1]);

  // Offset windscreen / rear-glass lines, then clip them between the raised
  // beltline and the dropped roof line.
  const wsDir: Pt = [roofFront[0] - wsBase[0], roofFront[1] - wsBase[1]];
  const wsLen = Math.hypot(wsDir[0], wsDir[1]) || 1;
  const wsU: Pt = [wsDir[0] / wsLen, wsDir[1] / wsLen];
  const wsO: Pt = [wsBase[0] + wn[0] * out, wsBase[1] + wn[1] * out];

  const rDir: Pt = [roofRear[0] - rearBase[0], roofRear[1] - rearBase[1]];
  const rLen = Math.hypot(rDir[0], rDir[1]) || 1;
  const rU: Pt = [rDir[0] / rLen, rDir[1] / rLen];
  const rO: Pt = [rearBase[0] + rn[0] * out, rearBase[1] + rn[1] * out];

  const clip = (
    o: Pt,
    u: Pt,
    yBottom: number,
    yTop: number,
  ): { bottom: Pt; top: Pt } => {
    const tB = (yBottom - o[1]) / (u[1] || 1);
    const tT = (yTop - o[1]) / (u[1] || 1);
    return {
      bottom: [o[0] + u[0] * tB, yBottom],
      top: [o[0] + u[0] * tT, yTop],
    };
  };

  const ws = clip(wsO, wsU, wsBase[1] + beltRaise, roofFront[1] - roofDrop);
  const rg = clip(rO, rU, rearBase[1] + beltRaise, roofRear[1] - roofDrop);

  return [ws.bottom, ws.top, rg.top, rg.bottom];
}

// --- wheels -------------------------------------------------------------------

const wheelGeoCache = new Map<string, THREE.CylinderGeometry>();

function wheelGeometry(radius: number, width: number): THREE.CylinderGeometry {
  const key = `${radius.toFixed(3)}:${width.toFixed(3)}`;
  let geo = wheelGeoCache.get(key);
  if (geo === undefined) {
    geo = new THREE.CylinderGeometry(radius, radius, width, 15, 1);
    geo.rotateZ(Math.PI / 2); // axle along X; rolls about X
    wheelGeoCache.set(key, geo);
  }
  return geo;
}

interface WheelSpot {
  x: number;
  z: number;
  r: number;
  w: number;
}

function addWheel(root: THREE.Group, spot: WheelSpot): WheelRig {
  const m = sharedMats();
  const geo = wheelGeometry(spot.r, spot.w);
  const steer = new THREE.Object3D();
  steer.position.set(spot.x, spot.r, spot.z);
  const spin = new THREE.Object3D();
  steer.add(spin);
  const mesh = new THREE.Mesh(geo, [m.tireSide, m.hub, m.hub]);
  mesh.castShadow = true;
  spin.add(mesh);
  root.add(steer);
  return { steer, spin, radius: spot.r };
}

// --- small detail helpers -----------------------------------------------------

function box(
  mat: THREE.Material,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

interface LampMats {
  head: THREE.MeshStandardMaterial;
  tail: THREE.MeshStandardMaterial;
}

function makeLampMats(): LampMats {
  const head = new THREE.MeshStandardMaterial({
    color: 0xdfe6ea,
    emissive: 0xfff2cc,
    emissiveIntensity: 0.55,
    roughness: 0.25,
    metalness: 0.1,
  });
  const tail = new THREE.MeshStandardMaterial({
    color: 0x7a0d0d,
    emissive: 0xff1a1a,
    emissiveIntensity: 0.22,
    roughness: 0.35,
  });
  return { head, tail };
}

// Per-side turn-signal lenses, one material pair per rig so a rig can blink
// one side without lighting the other.
function makeBlinkMats(): { left: THREE.MeshStandardMaterial; right: THREE.MeshStandardMaterial } {
  const make = (): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({
      color: 0x8a5a10,
      emissive: 0xffa21f,
      emissiveIntensity: 0,
      roughness: 0.3,
    });
  return { left: make(), right: make() };
}

// --- per-kind geometry cache --------------------------------------------------

interface KindGeo {
  body: THREE.BufferGeometry;
  glass: THREE.BufferGeometry | null;
  wheels: WheelSpot[];
  length: number;
  width: number;
  height: number;
  /** Extra painted/trim/detail meshes, built once, cloned per rig. */
  extras: THREE.Mesh[];
}

const kindGeoCache = new Map<VehicleKind, KindGeo>();

function sedanGeo(): KindGeo {
  // Three-box sedan: raked greenhouse, trunk lid, 4.75 m.
  const outline: Pt[] = [
    [2.19, 0.29], // front bottom
    [2.23, 0.52],
    [2.19, 0.78], // headlight line
    [1.97, 0.9], // hood front
    [1.55, 1.0], // hood crown
    [1.13, 1.0], // cowl
    [0.34, 1.435], // roof front
    [-0.62, 1.47], // roof crown
    [-1.02, 1.415], // roof rear
    [-1.42, 1.03], // rear glass base
    [-2.14, 0.985], // trunk lid
    [-2.34, 0.9],
    [-2.4, 0.6],
    [-2.34, 0.29], // rear bottom
  ];
  const arches: ArchSpec[] = [
    { x: -1.39, r: 0.4 },
    { x: 1.39, r: 0.4 },
  ];
  const band = glassBand([1.13, 1.0], [0.34, 1.435], [-1.02, 1.415], [-1.42, 1.03], 0.012, 0.05, 0.055);

  const extras: THREE.Mesh[] = [];
  const m = sharedMats();
  // Bumpers, plates, mirrors, seams, handles, exhaust. Z positions sit just
  // proud of the drawn fascia at the detail's height (mid-section = profile).
  extras.push(box(m.trim, 1.9, 0.2, 0.17, 0, 0.4, -2.155));
  extras.push(box(m.trim, 1.9, 0.18, 0.15, 0, 0.42, 2.345));
  extras.push(box(m.plate, 0.32, 0.11, 0.02, 0, 0.6, 2.415));
  extras.push(box(m.plate, 0.32, 0.11, 0.02, 0, 0.52, -2.245));
  for (const s of [-1, 1]) {
    extras.push(box(m.trim, 0.1, 0.024, 0.024, s * 0.955, 1.05, -1.07));
    extras.push(box(m.trim, 0.05, 0.11, 0.15, s * 1.005, 1.07, -1.07));
    extras.push(box(m.trim, 0.01, 0.62, 0.012, s * 0.931, 0.67, -0.3));
    extras.push(box(m.trim, 0.01, 0.62, 0.012, s * 0.931, 0.67, 0.62));
    extras.push(box(m.trim, 0.015, 0.03, 0.13, s * 0.935, 0.78, -0.02));
    extras.push(box(m.trim, 0.015, 0.03, 0.13, s * 0.935, 0.78, 0.68));
    extras.push(box(m.chrome, 0.1, 0.05, 0.04, s * 0.55, 0.3, 2.34));
  }

  const body = extrudeProfile(outline, arches, 1.86, 0.045);
  taperGeometry(body, 1.0, 1.45, 0.08);
  const glass = extrudeBand(band, 1.876);
  taperGeometry(glass, 1.0, 1.45, 0.08);

  return {
    body,
    glass,
    wheels: [
      { x: -0.82, z: 1.39, r: 0.33, w: 0.235 },
      { x: 0.82, z: 1.39, r: 0.33, w: 0.235 },
      { x: -0.82, z: -1.39, r: 0.33, w: 0.235 },
      { x: 0.82, z: -1.39, r: 0.33, w: 0.235 },
    ],
    length: 4.55,
    width: 1.86,
    height: 1.45,
    extras,
  };
}

function hatchbackGeo(): KindGeo {
  // Short-tail hatchback: roof runs back, steep hatch glass, 4.25 m.
  const outline: Pt[] = [
    [1.97, 0.29], // front bottom
    [2.01, 0.56],
    [1.97, 0.82],
    [1.77, 0.92], // hood front
    [1.3, 1.025], // hood crown
    [1.0, 1.03], // cowl
    [0.3, 1.47], // roof front
    [-0.75, 1.52], // roof mid
    [-1.45, 1.475], // roof rear
    [-1.85, 1.05], // hatch glass base
    [-2.05, 0.98], // tail top
    [-2.12, 0.62],
    [-2.08, 0.29], // rear bottom
  ];
  const arches: ArchSpec[] = [
    { x: -1.31, r: 0.39 },
    { x: 1.31, r: 0.39 },
  ];
  const band = glassBand([1.0, 1.03], [0.3, 1.47], [-1.45, 1.475], [-1.85, 1.05], 0.012, 0.05, 0.055);

  const extras: THREE.Mesh[] = [];
  const m = sharedMats();
  extras.push(box(m.trim, 1.86, 0.19, 0.16, 0, 0.4, -1.94));
  extras.push(box(m.trim, 1.86, 0.17, 0.14, 0, 0.42, 2.06));
  extras.push(box(m.plate, 0.32, 0.11, 0.02, 0, 0.62, 2.13));
  extras.push(box(m.plate, 0.32, 0.11, 0.02, 0, 0.5, -2.01));
  for (const s of [-1, 1]) {
    extras.push(box(m.trim, 0.1, 0.024, 0.024, s * 0.93, 1.07, -0.93));
    extras.push(box(m.trim, 0.05, 0.11, 0.15, s * 0.98, 1.09, -0.93));
    extras.push(box(m.trim, 0.01, 0.6, 0.012, s * 0.911, 0.66, -0.28));
    extras.push(box(m.trim, 0.01, 0.6, 0.012, s * 0.911, 0.66, 0.55));
    extras.push(box(m.trim, 0.015, 0.03, 0.13, s * 0.915, 0.77, 0.0));
    extras.push(box(m.trim, 0.015, 0.03, 0.13, s * 0.915, 0.77, 0.6));
    extras.push(box(m.chrome, 0.09, 0.05, 0.04, s * 0.5, 0.3, 2.09));
  }

  const body = extrudeProfile(outline, arches, 1.82, 0.045);
  taperGeometry(body, 1.03, 1.5, 0.08);
  const glass = extrudeBand(band, 1.836);
  taperGeometry(glass, 1.03, 1.5, 0.08);

  return {
    body,
    glass,
    wheels: [
      { x: -0.8, z: 1.31, r: 0.32, w: 0.23 },
      { x: 0.8, z: 1.31, r: 0.32, w: 0.23 },
      { x: -0.8, z: -1.31, r: 0.32, w: 0.23 },
      { x: 0.8, z: -1.31, r: 0.32, w: 0.23 },
    ],
    length: 4.1,
    width: 1.82,
    height: 1.5,
    extras,
  };
}

function suvGeo(): KindGeo {
  // Tall, upright greenhouse, roof rails, 4.85 m.
  const outline: Pt[] = [
    [2.42, 0.32], // front bottom
    [2.46, 0.62],
    [2.42, 0.92],
    [2.22, 1.06], // hood front
    [1.6, 1.16],
    [1.15, 1.22], // cowl
    [0.55, 1.72], // roof front
    [-0.6, 1.78], // roof mid
    [-1.62, 1.75], // roof rear
    [-2.08, 1.32], // rear glass base
    [-2.32, 1.2], // tail top
    [-2.42, 0.92],
    [-2.46, 0.6],
    [-2.38, 0.32], // rear bottom
  ];
  const arches: ArchSpec[] = [
    { x: -1.425, r: 0.44 },
    { x: 1.425, r: 0.44 },
  ];
  const band = glassBand([1.15, 1.22], [0.55, 1.72], [-1.62, 1.75], [-2.08, 1.32], 0.012, 0.05, 0.04);

  const extras: THREE.Mesh[] = [];
  const m = sharedMats();
  extras.push(box(m.trim, 1.99, 0.24, 0.18, 0, 0.44, -2.38));
  extras.push(box(m.trim, 1.99, 0.22, 0.16, 0, 0.46, 2.37));
  extras.push(box(m.plate, 0.32, 0.11, 0.02, 0, 0.72, 2.44));
  extras.push(box(m.plate, 0.32, 0.11, 0.02, 0, 0.56, -2.455));
  // Roof rails.
  extras.push(box(m.trim, 0.05, 0.055, 1.6, -0.7, 1.78, 0.8));
  extras.push(box(m.trim, 0.05, 0.055, 1.6, 0.7, 1.78, 0.8));
  for (const s of [-1, 1]) {
    extras.push(box(m.trim, 0.1, 0.024, 0.024, s * 0.985, 1.22, -1.1));
    extras.push(box(m.trim, 0.05, 0.12, 0.16, s * 1.035, 1.24, -1.1));
    extras.push(box(m.trim, 0.01, 0.66, 0.012, s * 0.976, 0.7, -0.32));
    extras.push(box(m.trim, 0.01, 0.66, 0.012, s * 0.976, 0.7, 0.6));
    extras.push(box(m.trim, 0.015, 0.03, 0.13, s * 0.98, 0.84, -0.05));
    extras.push(box(m.trim, 0.015, 0.03, 0.13, s * 0.98, 0.84, 0.62));
    extras.push(box(m.chrome, 0.1, 0.05, 0.04, s * 0.6, 0.34, 2.4));
  }

  const body = extrudeProfile(outline, arches, 1.95, 0.045);
  taperGeometry(body, 1.22, 1.78, 0.08);
  const glass = extrudeBand(band, 1.962);
  taperGeometry(glass, 1.22, 1.78, 0.08);

  return {
    body,
    glass,
    wheels: [
      { x: -0.86, z: 1.425, r: 0.36, w: 0.25 },
      { x: 0.86, z: 1.425, r: 0.36, w: 0.25 },
      { x: -0.86, z: -1.425, r: 0.36, w: 0.25 },
      { x: 0.86, z: -1.425, r: 0.36, w: 0.25 },
    ],
    length: 4.85,
    width: 1.95,
    height: 1.78,
    extras,
  };
}

function vanGeo(): KindGeo {
  // One-box high roof with a short sloped hood, 5.4 m.
  const outline: Pt[] = [
    [2.7, 0.3], // front bottom
    [2.76, 0.6],
    [2.72, 0.92],
    [2.55, 1.1], // hood front
    [1.95, 1.34],
    [1.72, 1.46], // cowl
    [1.52, 2.22], // roof front (near-vertical windscreen)
    [-2.1, 2.3], // roof mid
    [-2.34, 2.26], // roof rear
    [-2.44, 1.35],
    [-2.5, 0.62],
    [-2.44, 0.3], // rear bottom
  ];
  const arches: ArchSpec[] = [
    { x: -1.65, r: 0.44 },
    { x: 1.65, r: 0.44 },
  ];
  // Glass covers only the front cabin: windscreen + front side windows.
  const band: Pt[] = [
    [1.74, 1.55],
    [1.52, 2.14],
    [-0.05, 2.17],
    [-0.05, 1.55],
  ];

  const extras: THREE.Mesh[] = [];
  const m = sharedMats();
  extras.push(box(m.trim, 2.04, 0.22, 0.18, 0, 0.42, -2.67));
  extras.push(box(m.trim, 2.04, 0.2, 0.16, 0, 0.46, 2.42));
  extras.push(box(m.plate, 0.32, 0.11, 0.02, 0, 0.8, 2.495));
  extras.push(box(m.plate, 0.32, 0.11, 0.02, 0, 0.54, -2.755));
  for (const s of [-1, 1]) {
    // High-mounted mirrors at the A-pillar.
    extras.push(box(m.trim, 0.1, 0.024, 0.024, s * 1.03, 1.55, -1.68));
    extras.push(box(m.trim, 0.05, 0.13, 0.16, s * 1.08, 1.57, -1.68));
    // Sliding-door track + seams.
    extras.push(box(m.trim, 0.012, 0.045, 2.5, s * 0.951, 1.42, 0.35));
    extras.push(box(m.trim, 0.01, 1.0, 0.012, s * 0.951, 0.95, -0.95));
    extras.push(box(m.trim, 0.01, 1.0, 0.012, s * 0.951, 0.95, 1.7));
    extras.push(box(m.trim, 0.015, 0.03, 0.13, s * 0.955, 1.05, -0.75));
    extras.push(box(m.trim, 0.015, 0.03, 0.13, s * 0.955, 1.05, 1.0));
  }

  const body = extrudeProfile(outline, arches, 2.0, 0.045);
  taperGeometry(body, 1.46, 2.3, 0.05);
  const glass = extrudeBand(band, 2.012);
  taperGeometry(glass, 1.46, 2.3, 0.05);

  return {
    body,
    glass,
    wheels: [
      { x: -0.885, z: 1.65, r: 0.36, w: 0.25 },
      { x: 0.885, z: 1.65, r: 0.36, w: 0.25 },
      { x: -0.885, z: -1.65, r: 0.36, w: 0.25 },
      { x: 0.885, z: -1.65, r: 0.36, w: 0.25 },
    ],
    length: 5.4,
    width: 2.0,
    height: 2.3,
    extras,
  };
}

function truckGeo(): KindGeo {
  // Conventional 18-wheeler: hood + cab-over-chassis tractor, box trailer.
  const m = sharedMats();
  const extras: THREE.Mesh[] = [];

  // --- tractor chassis rails ---
  extras.push(box(m.trim, 0.12, 0.16, 5.6, -0.42, 0.68, -3.6));
  extras.push(box(m.trim, 0.12, 0.16, 5.6, 0.42, 0.68, -3.6));
  // Cab mount.
  extras.push(box(m.trim, 2.0, 0.26, 0.1, 0, 0.88, -3.72));

  // The hood, cab, fenders and cab glass need the per-rig paint material, so
  // they are built in buildTruck(). Only non-painted details live here.
  extras.push(box(m.trim, 1.7, 0.62, 0.05, 0, 1.28, -7.01)); // grille
  extras.push(box(m.chrome, 1.8, 0.7, 0.03, 0, 1.28, -7.005)); // grille surround
  extras.push(box(m.chrome, 2.3, 0.3, 0.18, 0, 0.72, -7.0)); // bumper
  for (const s of [-1, 1]) {
    // Exhaust stacks.
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 2.7, 10), m.chrome);
    stack.position.set(s * 1.02, 2.25, -2.42);
    stack.castShadow = true;
    extras.push(stack);
  }

  // --- trailer ---
  const trailerBox = new THREE.Mesh(new THREE.BoxGeometry(2.55, 3.0, 10.6), [
    m.trailer,
    m.trailer,
    m.trailer,
    m.trailer,
    m.trailer,
    m.trailer,
  ]);
  trailerBox.position.set(0, 2.68, 4.55);
  trailerBox.castShadow = true;
  extras.push(trailerBox);

  // Rear door seams.
  extras.push(box(m.trim, 0.02, 2.8, 0.02, -0.62, 2.68, 9.86));
  extras.push(box(m.trim, 0.02, 2.8, 0.02, 0.62, 2.68, 9.86));
  // Underride bar + hangers.
  extras.push(box(m.chrome, 2.2, 0.1, 0.08, 0, 0.52, 9.78));
  extras.push(box(m.chrome, 0.06, 0.5, 0.06, -0.9, 0.75, 9.8));
  extras.push(box(m.chrome, 0.06, 0.5, 0.06, 0.9, 0.75, 9.8));
  // Trailer chassis.
  extras.push(box(m.trim, 0.9, 0.14, 10.0, 0, 1.02, 4.6));
  // Landing gear.
  extras.push(box(m.trim, 0.09, 0.55, 0.28, -0.72, 0.88, 1.5));
  extras.push(box(m.trim, 0.09, 0.55, 0.28, 0.72, 0.88, 1.5));
  // Mud flaps.
  for (const s of [-1, 1]) {
    extras.push(box(m.trim, 0.36, 0.45, 0.02, s * 1.06, 0.42, -1.42));
    extras.push(box(m.trim, 0.36, 0.45, 0.02, s * 1.06, 0.42, 8.95));
  }
  // Marker lights.
  for (const x of [-0.5, 0, 0.5]) {
    extras.push(box(m.amber, 0.09, 0.05, 0.04, x, 4.2, -0.72));
  }

  return {
    body: new THREE.BufferGeometry(), // truck body parts are built per rig
    glass: null,
    wheels: [
      { x: -1.06, z: -5.7, r: 0.51, w: 0.3 },
      { x: 1.06, z: -5.7, r: 0.51, w: 0.3 },
      { x: -1.06, z: -2.05, r: 0.51, w: 0.3 },
      { x: 1.06, z: -2.05, r: 0.51, w: 0.3 },
      { x: -1.06, z: -3.25, r: 0.51, w: 0.3 },
      { x: 1.06, z: -3.25, r: 0.51, w: 0.3 },
      { x: -1.06, z: 7.2, r: 0.51, w: 0.3 },
      { x: 1.06, z: 7.2, r: 0.51, w: 0.3 },
      { x: -1.06, z: 8.4, r: 0.51, w: 0.3 },
      { x: 1.06, z: 8.4, r: 0.51, w: 0.3 },
    ],
    length: 16.9,
    width: 2.55,
    height: 4.2,
    extras,
  };
}

function kindGeo(kind: VehicleKind): KindGeo {
  let geo = kindGeoCache.get(kind);
  if (geo === undefined) {
    switch (kind) {
      case 'sedan':
        geo = sedanGeo();
        break;
      case 'hatchback':
        geo = hatchbackGeo();
        break;
      case 'suv':
        geo = suvGeo();
        break;
      case 'van':
        geo = vanGeo();
        break;
      case 'truck':
        geo = truckGeo();
        break;
    }
    if (geo === undefined) throw new Error(`vehicles: unknown kind ${kind}`);
    kindGeoCache.set(kind, geo);
  }
  return geo;
}

// --- rig assembly -------------------------------------------------------------

function assembleCar(kind: VehicleKind, paint: number): VehicleRig {
  const geo = kindGeo(kind);
  const m = sharedMats();
  const lamps = makeLampMats();

  const root = new THREE.Group();

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: paint,
    // Slight per-instance roughness jitter so panels are not perfectly
    // uniform; the clearcoat still carries the sun streak.
    roughness: 0.38 + (Math.random() - 0.5) * 0.1,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
    // The midday sky IBL is bright; keeping the paint's env contribution
    // moderate stops the clearcoat from washing the colour out at oblique
    // angles. Clearcoat values themselves stay per the material policy.
    envMapIntensity: 0.45,
  });

  const body = new THREE.Mesh(geo.body, paintMat);
  body.castShadow = true;
  root.add(body);

  if (geo.glass !== null) {
    const glassMesh = new THREE.Mesh(geo.glass, m.glass);
    glassMesh.castShadow = true;
    root.add(glassMesh);
  }

  // Lamps + plates are per rig (lamp mats), extras are shared geometry.
  const isSedan = kind === 'sedan';
  const isHatch = kind === 'hatchback';
  const isSuv = kind === 'suv';
  const isVan = kind === 'van';

  // Head lamps.
  if (isSedan) {
    for (const s of [-1, 1]) root.add(box(lamps.head, 0.38, 0.09, 0.07, s * 0.6, 0.8, -2.18));
    root.add(box(m.trim, 0.55, 0.1, 0.03, 0, 0.7, -2.205));
  } else if (isHatch) {
    for (const s of [-1, 1]) root.add(box(lamps.head, 0.36, 0.1, 0.07, s * 0.58, 0.78, -1.96));
    root.add(box(m.trim, 0.5, 0.1, 0.03, 0, 0.7, -1.99));
  } else if (isSuv) {
    for (const s of [-1, 1]) root.add(box(lamps.head, 0.4, 0.11, 0.07, s * 0.64, 0.86, -2.42));
    root.add(box(m.trim, 0.62, 0.12, 0.03, 0, 0.8, -2.44));
  } else if (isVan) {
    for (const s of [-1, 1]) root.add(box(lamps.head, 0.34, 0.12, 0.07, s * 0.72, 0.88, -2.71));
    root.add(box(m.trim, 0.66, 0.12, 0.03, 0, 0.76, -2.745));
  }

  // Tail lamps.
  if (isSedan) {
    for (const s of [-1, 1]) root.add(box(lamps.tail, 0.34, 0.12, 0.06, s * 0.7, 0.84, 2.35));
  } else if (isHatch) {
    for (const s of [-1, 1]) root.add(box(lamps.tail, 0.12, 0.34, 0.06, s * 0.68, 0.86, 2.06));
  } else if (isSuv) {
    for (const s of [-1, 1]) root.add(box(lamps.tail, 0.16, 0.34, 0.06, s * 0.74, 1.02, 2.35));
  } else if (isVan) {
    for (const s of [-1, 1]) root.add(box(lamps.tail, 0.11, 0.6, 0.06, s * 0.8, 1.1, 2.47));
  }

  // Turn-signal lenses at the four corners (front pair + rear pair per side).
  const blink = makeBlinkMats();
  const fz = -(geo.length / 2 - 0.12);
  const rz = geo.length / 2 - 0.08;
  const bx = geo.width / 2 - 0.1;
  for (const s of [-1, 1] as const) {
    const mat = s === -1 ? blink.left : blink.right;
    root.add(box(mat, 0.13, 0.08, 0.05, s * bx, 0.72, fz));
    root.add(box(mat, 0.13, 0.08, 0.05, s * bx, 0.78, rz));
  }

  // B-pillars in body colour, standing a touch proud of the glass band so the
  // side windows read as windows and not one dark slab.
  if (isSedan) {
    for (const s of [-1, 1]) root.add(box(paintMat, 0.02, 0.34, 0.055, s * 0.895, 1.22, -0.3));
  } else if (isHatch) {
    for (const s of [-1, 1]) root.add(box(paintMat, 0.02, 0.34, 0.055, s * 0.878, 1.24, -0.28));
  } else if (isSuv) {
    for (const s of [-1, 1]) root.add(box(paintMat, 0.02, 0.4, 0.055, s * 0.948, 1.48, -0.32));
  }

  // Mirror heads get the paint colour; stalks are in extras (trim).
  // (Extras already contain stalks; add painted mirror heads here.)
  // We skip repainting extras; mirror heads use trim for simplicity.

  for (const e of geo.extras) {
    root.add(e.clone());
  }

  const wheels = geo.wheels.map((w) => addWheel(root, w));

  return {
    root,
    wheels,
    setBrake(on: boolean): void {
      lamps.tail.emissiveIntensity = on ? 2.6 : 0.22;
    },
    setBlink(dir: -1 | 0 | 1, on: boolean): void {
      const lit = on ? 2.2 : 0;
      blink.left.emissiveIntensity = dir === -1 ? lit : 0;
      blink.right.emissiveIntensity = dir === 1 ? lit : 0;
    },
    length: geo.length,
    width: geo.width,
    height: geo.height,
  };
}

function buildTruck(paint: number): VehicleRig {
  const geo = kindGeo('truck');
  const m = sharedMats();
  const lamps = makeLampMats();

  const root = new THREE.Group();

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: paint,
    // Slight per-instance roughness jitter so panels are not perfectly
    // uniform; the clearcoat still carries the sun streak.
    roughness: 0.38 + (Math.random() - 0.5) * 0.1,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
    // The midday sky IBL is bright; keeping the paint's env contribution
    // moderate stops the clearcoat from washing the colour out at oblique
    // angles. Clearcoat values themselves stay per the material policy.
    envMapIntensity: 0.45,
  });

  // Cab (extruded, painted).
  const cabOutline: Pt[] = [
    [1.15, 1.02], // front bottom (hidden behind hood)
    [1.15, 1.8], // front face at cowl level
    [0.8, 3.0], // roof front (raked windscreen)
    [-0.2, 3.08], // roof mid
    [-1.08, 3.04], // roof rear
    [-1.18, 1.22], // rear bottom
  ];
  const cab = new THREE.Mesh(extrudeProfile(cabOutline, [], 2.42, 0.05), paintMat);
  cab.position.z = -3.72;
  cab.castShadow = true;
  root.add(cab);

  // Hood (extruded, painted).
  const hoodOutline: Pt[] = [
    [2.1, 0.95],
    [2.14, 1.3],
    [2.1, 1.6],
    [1.92, 1.7],
    [0.6, 1.8],
    [-0.1, 1.82],
    [-0.1, 0.95],
  ];
  const hood = new THREE.Mesh(extrudeProfile(hoodOutline, [], 1.9, 0.05), paintMat);
  hood.position.z = -4.85;
  hood.castShadow = true;
  root.add(hood);

  // Front fenders over the front wheels (painted).
  for (const s of [-1, 1]) {
    root.add(box(paintMat, 0.14, 0.3, 1.5, s * 1.06, 1.18, -5.7));
  }

  // Sun visor over the raked windscreen.
  const visor = box(paintMat, 2.3, 0.05, 0.34, 0, 3.0, -4.64);
  visor.rotation.x = -0.3;
  root.add(visor);

  // Cab glass band: windscreen + door glass, not a wrap-around slab.
  const cabBand: Pt[] = [
    [1.17, 1.86],
    [0.82, 2.92],
    [-1.02, 2.92],
    [-1.02, 1.86],
  ];
  const cabGlass = new THREE.Mesh(extrudeBand(cabBand, 2.43), m.glass);
  cabGlass.position.z = -3.72;
  cabGlass.castShadow = true;
  root.add(cabGlass);

  // Head lamps.
  for (const s of [-1, 1]) {
    root.add(box(lamps.head, 0.3, 0.14, 0.06, s * 0.78, 1.02, -6.96));
  }
  // Trailer tail lamps (light with the brakes).
  for (const s of [-1, 1]) {
    root.add(box(lamps.tail, 0.3, 0.1, 0.04, s * 1.02, 0.92, 9.86));
  }

  // Turn-signal lenses: cab front corners and trailer rear corners.
  const blink = makeBlinkMats();
  for (const s of [-1, 1] as const) {
    const mat = s === -1 ? blink.left : blink.right;
    root.add(box(mat, 0.16, 0.1, 0.05, s * 1.08, 1.0, -6.98));
    root.add(box(mat, 0.16, 0.1, 0.05, s * 1.1, 0.74, 9.9));
  }

  // Shared extras (chassis, grille, stacks, trailer, details).
  for (const e of geo.extras) {
    root.add(e.clone());
  }

  const wheels = geo.wheels.map((w) => addWheel(root, w));

  return {
    root,
    wheels,
    setBrake(on: boolean): void {
      lamps.tail.emissiveIntensity = on ? 2.6 : 0.22;
    },
    setBlink(dir: -1 | 0 | 1, on: boolean): void {
      const lit = on ? 2.2 : 0;
      blink.left.emissiveIntensity = dir === -1 ? lit : 0;
      blink.right.emissiveIntensity = dir === 1 ? lit : 0;
    },
    length: geo.length,
    width: geo.width,
    height: geo.height,
  };
}

export function createVehicles(): VehicleFactory {
  return (kind: VehicleKind, paint: number = 0xb33939): VehicleRig => {
    if (kind === 'truck') return buildTruck(paint);
    return assembleCar(kind, paint);
  };
}
