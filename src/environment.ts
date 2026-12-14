// The freeway environment: road, shoulders, guardrails, median, trees,
// overheads, roadside details and the scroll/recycle logic.
//
// World model (contracts.ts): the car stays at the origin facing -Z; the world
// scrolls toward +Z. ONE strip length (STRIP = 600 m) drives everything:
//   - the road is a single 600 m plane whose canvas texture scrolls via
//     offset.y (tile = 24 m, so offset.y = scroll/24 mod 1 — seamless);
//   - every recycled object is a "scroll item" with a base z; each frame
//     world z = base + scroll, and anything that passes behind the camera
//     (z > WRAP_Z) teleports forward by STRIP. Items are laid out with a
//     spacing period that spans more than one strip, and the wrap happens at
//     z = +30 (behind the camera) with re-entry at z = -570 (beyond the fog
//     edge, fog far = 460), so the wrap point is never visible.
// Draw calls stay low: everything instanced or merged (~17 draws).

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EDGE_LINE, LANES, LANE_W, ROAD_HALF } from './contracts';
import type { Environment } from './contracts';

export const STRIP = 600; // metres per scenery strip
const WRAP_Z = 30; // behind the camera: teleport forward by STRIP here
const ROAD_TILE = 24; // road texture tile length (m); 2 dash periods of 12 m
const ROAD_BACK = 40; // road/rails extend this far behind the car

// --- deterministic RNG -----------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- scroll machinery --------------------------------------------------------------

interface ScrollPart {
  mesh: THREE.InstancedMesh;
  slot: number; // instance index inside the mesh
  local: THREE.Matrix4; // static local transform (offset / rotation / scale)
}

interface ScrollItem {
  x: number;
  y: number;
  z: number; // base z; world z = z + scroll (wrapped)
  parts: ScrollPart[];
}

const scratchT = new THREE.Matrix4();
const scratchM = new THREE.Matrix4();

// --- road texture --------------------------------------------------------------------

function makeRoadTexture(rng: () => number): THREE.CanvasTexture {
  // Tile: 12.2 m across (exactly the paved width) x 24 m along. 40 px/m.
  const pxPerM = 40;
  const w = Math.round(2 * ROAD_HALF * pxPerM); // 488
  const h = ROAD_TILE * pxPerM; // 960
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g === null) throw new Error('environment: no 2d context');
  const mx = (m: number): number => (m + ROAD_HALF) * pxPerM; // metres -> px

  // Base asphalt + speckle.
  g.fillStyle = '#363a41';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 26000; i++) {
    const v = 50 + rng() * 28;
    g.fillStyle = `rgba(${v}, ${v + 2}, ${v + 6}, 0.5)`;
    g.fillRect(rng() * w, rng() * h, 1.6, 1.6);
  }
  // Resurfacing patches (kept away from tile edges so the repeat stays clean).
  for (let i = 0; i < 16; i++) {
    const pw = (1.5 + rng() * 4) * pxPerM;
    const ph = (2 + rng() * 5) * pxPerM;
    const px = 24 + rng() * (w - 48 - pw);
    const py = 24 + rng() * (h - 48 - ph);
    g.fillStyle =
      rng() < 0.5
        ? `rgba(20, 22, 26, ${0.05 + rng() * 0.08})`
        : `rgba(120, 124, 130, ${0.04 + rng() * 0.05})`;
    g.fillRect(px, py, pw, ph);
    g.strokeStyle = 'rgba(0, 0, 0, 0.10)';
    g.lineWidth = 2;
    g.strokeRect(px, py, pw, ph);
  }
  // Faint tar seams: a few longitudinal, plus transverse ones off the edges.
  g.strokeStyle = 'rgba(0, 0, 0, 0.13)';
  g.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    const sx = 20 + rng() * (w - 40);
    g.beginPath();
    g.moveTo(sx, 0);
    g.lineTo(sx + (rng() * 8 - 4), h);
    g.stroke();
  }
  for (let y = 40; y < h - 40; y += 6 * pxPerM) {
    const jy = y + (rng() * 10 - 5);
    g.strokeStyle = `rgba(0, 0, 0, ${0.08 + rng() * 0.08})`;
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(0, jy);
    g.lineTo(w, jy);
    g.stroke();
  }
  // Tyre polish in the wheel paths of each lane (two dark strips per lane).
  g.fillStyle = 'rgba(0, 0, 0, 0.11)';
  for (const lane of LANES) {
    for (const off of [-0.95, 0.95]) {
      g.fillRect(mx(lane + off - 0.375), 0, 0.75 * pxPerM, h);
    }
  }
  // Paved shoulders: slightly different tone beyond the edge lines.
  g.fillStyle = 'rgba(84, 80, 72, 0.30)';
  g.fillRect(0, 0, mx(-EDGE_LINE - 0.12), h);
  g.fillRect(mx(EDGE_LINE + 0.12), 0, w - mx(EDGE_LINE + 0.12), h);
  // Markings: solid yellow at the median edge, solid white right edge,
  // 3 m dash / 9 m gap white between lanes (12 m period, 2 per tile).
  g.fillStyle = 'rgba(212, 176, 56, 0.96)';
  g.fillRect(mx(-EDGE_LINE - 0.075), 0, 0.15 * pxPerM, h);
  g.fillStyle = 'rgba(233, 233, 227, 0.96)';
  g.fillRect(mx(EDGE_LINE - 0.075), 0, 0.15 * pxPerM, h);
  g.fillStyle = 'rgba(233, 233, 227, 0.93)';
  const dashPx = 3 * pxPerM;
  const periodPx = 12 * pxPerM;
  for (const at of [-LANE_W / 2, LANE_W / 2]) {
    for (let y = 0; y < h; y += periodPx) {
      g.fillRect(mx(at - 0.075), y, 0.15 * pxPerM, dashPx);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// --- shared geometry helpers ----------------------------------------------------------

/** Add a per-vertex colour attribute filled with one colour (+ tiny jitter). */
function fillColors(geo: THREE.BufferGeometry, color: THREE.Color, jitter: number): void {
  const n = geo.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = color.r * (1 + (Math.random() - 0.5) * jitter);
    arr[i * 3 + 1] = color.g * (1 + (Math.random() - 0.5) * jitter);
    arr[i * 3 + 2] = color.b * (1 + (Math.random() - 0.5) * jitter);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
}

function nonIndexed(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  return geo.index !== null ? geo.toNonIndexed() : geo;
}

function mergeOrThrow(parts: THREE.BufferGeometry[], what: string): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  if (merged === null) throw new Error(`environment: ${what} merge failed`);
  return merged;
}

// --- guardrail (W-beam) ------------------------------------------------------------------

// Closed cross-section of a W-beam sheet: x = depth from the road-facing
// surface, y = height. Two corrugation ridges, ~0.31 m tall.
function makeGuardGeometry(mirror: boolean): THREE.BufferGeometry {
  const pts: Array<[number, number]> = [
    [0.0, 0.0],
    [0.075, 0.045],
    [0.02, 0.115],
    [0.075, 0.18],
    [0.025, 0.245],
    [0.06, 0.31],
    // back side (inner face), coming down
    [0.048, 0.31],
    [0.013, 0.245],
    [0.063, 0.18],
    [0.008, 0.115],
    [0.063, 0.045],
    [0.012, 0.0],
  ];
  const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const len = STRIP + ROAD_BACK + 20; // spans z +40 .. -580
  const geo = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
  geo.translate(0, 0, -580);
  if (mirror) {
    // Face the other way (right rail faces -x). Winding flips, but the rail
    // material is DoubleSide, so it renders correctly either way.
    geo.scale(-1, 1, 1);
  }
  return geo;
}

function makeJerseyGeometry(): THREE.BufferGeometry {
  // Jersey barrier profile: 0.9 m tall, 0.62 m base.
  const pts: Array<[number, number]> = [
    [-0.31, 0.0],
    [0.31, 0.0],
    [0.31, 0.1],
    [0.155, 0.42],
    [0.085, 0.9],
    [-0.085, 0.9],
    [-0.155, 0.42],
    [-0.31, 0.1],
  ];
  const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const len = STRIP + ROAD_BACK + 20;
  const geo = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
  geo.translate(0, 0, -580);
  // Per-20 m-segment tint variation (concrete pours are never identical).
  const pos = geo.getAttribute('position');
  const n = pos.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const z = pos.getZ(i);
    const seg = Math.floor((z + 580) / 20);
    const t = 0.9 + ((seg * 2654435761) >>> 28) * 0.0125; // hash -> 0..1
    arr[i * 3] = t;
    arr[i * 3 + 1] = t;
    arr[i * 3 + 2] = t;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

// --- overpass (merged: deck + railings + piers, vertex-tinted concrete) ------------------

function makeOverpassGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const box = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
  ): THREE.BufferGeometry => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    return nonIndexed(g);
  };
  // Deck slab (spans the freeway, |x| <= 22).
  parts.push(box(44, 1.1, 11, 0, 7.15, 0));
  // Railings along the deck's long edges.
  parts.push(box(44, 0.95, 0.18, 0, 8.15, 5.3));
  parts.push(box(44, 0.95, 0.18, 0, 8.15, -5.3));
  // Pier columns + caps, all outside the roadway (|x| >= 10.5).
  for (const px of [-18.5, -10.5, 10.5, 18.5]) {
    parts.push(box(1.7, 6.6, 2.4, px, 3.3, 0));
    parts.push(box(3.4, 0.6, 2.0, px, 6.3, 0));
  }
  const merged = mergeOrThrow(parts, 'overpass');
  fillColors(merged, new THREE.Color(0x9b988f), 0.06);
  return merged;
}

// --- sign gantry ---------------------------------------------------------------------------

function makeGantryFrameGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const postL = new THREE.BoxGeometry(0.32, 7.4, 0.32);
  postL.translate(-7.7, 3.7, 0);
  const postR = new THREE.BoxGeometry(0.32, 7.4, 0.32);
  postR.translate(7.7, 3.7, 0);
  const beam = new THREE.BoxGeometry(16.2, 0.9, 0.45);
  beam.translate(0, 6.55, 0);
  parts.push(nonIndexed(postL), nonIndexed(postR), nonIndexed(beam));
  return mergeOrThrow(parts, 'gantry');
}

function makeSignGeometry(): THREE.BufferGeometry {
  // Two faces back-to-back so the pseudo-text reads correctly from both sides.
  const front = new THREE.PlaneGeometry(12.4, 2.7);
  front.translate(0, 6.55, 0.24);
  const back = new THREE.PlaneGeometry(12.4, 2.7);
  back.rotateY(Math.PI);
  back.translate(0, 6.55, -0.24);
  return mergeOrThrow([nonIndexed(front), nonIndexed(back)], 'sign');
}

function makeSignTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 224;
  const g = c.getContext('2d');
  if (g === null) throw new Error('environment: no 2d context');
  // Green field + white border.
  g.fillStyle = '#05693a';
  g.fillRect(0, 0, 1024, 224);
  g.strokeStyle = '#eef2ea';
  g.lineWidth = 9;
  g.strokeRect(13, 13, 998, 198);
  // Pseudo-text: an exit-shield block plus rows of white bars.
  g.fillStyle = '#eef2ea';
  const bar = (x: number, y: number, w: number, h: number): void => {
    g.fillRect(x, y, w, h);
  };
  bar(48, 42, 84, 64); // shield block
  bar(160, 52, 150, 26);
  bar(330, 52, 96, 26);
  bar(446, 52, 210, 26);
  bar(676, 52, 120, 26);
  bar(160, 116, 240, 18);
  bar(420, 116, 160, 18);
  bar(600, 116, 196, 18);
  bar(160, 156, 180, 18);
  bar(360, 156, 260, 18);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// --- roadside detail geometry --------------------------------------------------------------

/** Delineator post: white post + amber reflector, two material groups. */
function makeDelineatorGeometry(): THREE.BufferGeometry {
  const post = new THREE.CylinderGeometry(0.05, 0.06, 1.05, 8);
  post.translate(0, 0.525, 0);
  const refl = new THREE.BoxGeometry(0.045, 0.13, 0.1);
  refl.translate(-0.055, 0.92, 0); // faces the road (right side: -x)
  const merged = mergeGeometries([nonIndexed(post), nonIndexed(refl)], true);
  if (merged === null) throw new Error('environment: delineator merge failed');
  return merged;
}

/** Mile marker: short green post with a pale head. */
function makeMarkerGeometry(): THREE.BufferGeometry {
  const post = new THREE.BoxGeometry(0.07, 0.55, 0.07);
  post.translate(0, 0.275, 0);
  const head = new THREE.BoxGeometry(0.16, 0.2, 0.05);
  head.translate(0, 0.62, 0);
  return mergeOrThrow([nonIndexed(post), nonIndexed(head)], 'marker');
}

// --- vegetation -------------------------------------------------------------------------------

interface TreeBlob {
  dx: number;
  dy: number;
  dz: number;
  s: number;
}

interface TreeSpec {
  kind: 0 | 1; // 0 = broadleaf, 1 = pine
  x: number;
  z: number;
  s: number; // uniform tree scale
  blobs: TreeBlob[]; // broadleaf canopy blobs
}

function placeTrees(rng: () => number): TreeSpec[] {
  const trees: TreeSpec[] = [];
  for (const side of [-1, 1] as const) {
    // Clusters every 40-80 m on each side; none on the median.
    let z = 25;
    while (z > -(STRIP - 15)) {
      const cx = side * (17 + rng() * 28); // cluster centre 17..45 m out
      const n = 4 + Math.floor(rng() * 5); // 4..8 trees per cluster
      const spreadX = 8 + rng() * 10;
      const spreadZ = 8 + rng() * 12;
      for (let i = 0; i < n; i++) {
        for (let attempt = 0; attempt < 8; attempt++) {
          const x = cx + (rng() * 2 - 1) * spreadX;
          const tz = z + (rng() * 2 - 1) * spreadZ;
          if (Math.abs(x) < 10.5 || Math.abs(x) > 58) continue;
          let ok = true;
          for (const t of trees) {
            const dx = t.x - x;
            const dz = t.z - tz;
            if (dx * dx + dz * dz < 2.9 * 2.9) {
              ok = false;
              break;
            }
          }
          if (!ok) continue;
          const kind: 0 | 1 = rng() < 0.55 ? 0 : 1;
          const s = 1.0 + rng() * 0.8;
          const blobs: TreeBlob[] = [];
          if (kind === 0) {
            const nb = 2 + Math.floor(rng() * 2); // 2-3 blobs
            for (let b = 0; b < nb; b++) {
              blobs.push({
                dx: (rng() * 2 - 1) * 0.45,
                dy: 2.8 + rng() * 1.1,
                dz: (rng() * 2 - 1) * 0.45,
                s: 1.4 + rng() * 0.8,
              });
            }
          }
          trees.push({ kind, x, z: tz, s, blobs });
          break;
        }
      }
      z -= 40 + rng() * 40;
    }
  }
  return trees;
}

// --- assembly ----------------------------------------------------------------------------------

export function buildEnvironment(anisotropy = 4): Environment {
  const root = new THREE.Group();
  const rng = mulberry32(0xda14);
  let scroll = 0;
  const scrollItems: ScrollItem[] = [];
  const scrollMeshes: THREE.InstancedMesh[] = [];

  const addScrollMesh = (m: THREE.InstancedMesh): void => {
    m.frustumCulled = false; // instances span the whole strip; geometry bounds lie
    scrollMeshes.push(m);
    root.add(m);
  };

  /** Create a scroll item with one instanced part. */
  const addItem = (
    mesh: THREE.InstancedMesh,
    slot: number,
    x: number,
    y: number,
    z: number,
    local?: THREE.Matrix4,
  ): void => {
    scrollItems.push({
      x,
      y,
      z,
      parts: [{ mesh, slot, local: local ?? new THREE.Matrix4() }],
    });
  };

  // --- road -----------------------------------------------------------------------------------
  const roadTex = makeRoadTexture(rng);
  roadTex.anisotropy = anisotropy;
  roadTex.repeat.set(1, STRIP / ROAD_TILE);
  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(2 * ROAD_HALF, STRIP),
    new THREE.MeshStandardMaterial({
      map: roadTex,
      roughness: 0.97,
      metalness: 0,
    }),
  );
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0, -STRIP / 2 + ROAD_BACK); // spans z +40 .. -560
  road.receiveShadow = true;
  root.add(road);

  // Ground: grass to the horizon (fog swallows the edge).
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1600, 1600),
    new THREE.MeshStandardMaterial({
      color: 0x4a5f38,
      roughness: 1,
    }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.03;
  ground.receiveShadow = true;
  root.add(ground);

  // Graded dirt strips beside the pavement (where the guardrails stand).
  const dirtParts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    const p = new THREE.PlaneGeometry(3.4, STRIP);
    p.rotateX(-Math.PI / 2);
    p.translate(sx * (ROAD_HALF + 1.7), 0.012, -STRIP / 2 + ROAD_BACK);
    dirtParts.push(nonIndexed(p));
  }
  const dirt = new THREE.Mesh(
    mergeOrThrow(dirtParts, 'dirt'),
    new THREE.MeshStandardMaterial({ color: 0x5d5646, roughness: 1 }),
  );
  dirt.receiveShadow = true;
  root.add(dirt);

  // --- distant hills: a haze-tinted ridge ring so the fog edge never meets
  // bare ground against sky -------------------------------------------------------------------
  {
    const hillGeo = new THREE.IcosahedronGeometry(1, 1);
    const hillMat = new THREE.MeshStandardMaterial({
      roughness: 1,
      metalness: 0,
    });
    const COUNT = 44;
    const hills = new THREE.InstancedMesh(hillGeo, hillMat, COUNT);
    hills.frustumCulled = false;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const col = new THREE.Color();
    for (let i = 0; i < COUNT; i++) {
      const ang = (i / COUNT) * Math.PI * 2 + rng() * 0.12;
      const radius = 350 + rng() * 130;
      const rx = 60 + rng() * 70;
      const ry = 22 + rng() * 24;
      const rz = 50 + rng() * 55;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * Math.PI);
      m.compose(
        new THREE.Vector3(Math.sin(ang) * radius, -ry * 0.22, Math.cos(ang) * radius),
        q,
        new THREE.Vector3(rx, ry, rz),
      );
      hills.setMatrixAt(i, m);
      col.setHSL(0.34 + rng() * 0.06, 0.22 + rng() * 0.12, 0.34 + rng() * 0.1);
      hills.setColorAt(i, col);
    }
    root.add(hills);
  }

  // --- median jersey barrier (static: uniform profile, no scroll needed) ----------------------
  {
    const jersey = new THREE.Mesh(
      makeJerseyGeometry(),
      new THREE.MeshStandardMaterial({
        color: 0x8f8c84,
        vertexColors: true,
        roughness: 0.95,
      }),
    );
    jersey.position.x = -6.35;
    jersey.castShadow = true;
    jersey.receiveShadow = true;
    root.add(jersey);
  }

  // --- W-beam guardrails (static ribbons; posts scroll beneath them) ---------------------------
  {
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x8f969d,
      metalness: 0.8,
      roughness: 0.4,
      side: THREE.DoubleSide,
    });
    for (const mirror of [false, true]) {
      const rail = new THREE.Mesh(makeGuardGeometry(mirror), railMat);
      rail.position.set(mirror ? 6.8 : -6.8, 0.47, 0);
      rail.castShadow = true;
      rail.receiveShadow = true;
      root.add(rail);
    }
  }

  // --- guardrail posts (instanced, scroll) --------------------------------------------------------
  {
    const postGeo = new THREE.BoxGeometry(0.06, 0.76, 0.12);
    postGeo.translate(0, 0.38, 0);
    const postMat = new THREE.MeshStandardMaterial({
      color: 0x868d95,
      metalness: 0.7,
      roughness: 0.45,
    });
    const period = 3.8;
    const zs: number[] = [];
    for (let z = WRAP_Z; z > -(STRIP + period); z -= period) zs.push(z);
    const posts = new THREE.InstancedMesh(postGeo, postMat, zs.length * 2);
    posts.castShadow = true;
    addScrollMesh(posts);
    let slot = 0;
    for (const z of zs) {
      addItem(posts, slot++, 6.86, 0, z);
      addItem(posts, slot++, -6.86, 0, z);
    }
  }

  // --- delineator posts with reflectors, right shoulder every 25 m ------------------------------
  {
    const geo = makeDelineatorGeometry();
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e2, roughness: 0.6, });
    const reflMat = new THREE.MeshStandardMaterial({
      color: 0xff8c1a,
      emissive: 0x5a2d00,
      roughness: 0.3,
    });
    const period = 25;
    const zs: number[] = [];
    for (let z = WRAP_Z; z > -(STRIP + period); z -= period) zs.push(z);
    const delin = new THREE.InstancedMesh(geo, [whiteMat, reflMat], zs.length);
    delin.castShadow = true;
    addScrollMesh(delin);
    let slot = 0;
    for (const z of zs) addItem(delin, slot++, 6.35, 0, z);
  }

  // --- mile markers, right shoulder every 100 m ---------------------------------------------------
  {
    const geo = makeMarkerGeometry();
    const mat = new THREE.MeshStandardMaterial({ color: 0x2c5e3a, roughness: 0.7, });
    const period = 100;
    const zs: number[] = [];
    for (let z = WRAP_Z; z > -(STRIP + period); z -= period) zs.push(z);
    const markers = new THREE.InstancedMesh(geo, mat, zs.length);
    addScrollMesh(markers);
    let slot = 0;
    for (const z of zs) addItem(markers, slot++, 6.3, 0, z);
  }

  // --- trees (instanced per part, per-item scroll) ---------------------------------------------------
  {
    const trees = placeTrees(rng);
    let nBroad = 0;
    let nBlob = 0;
    let nPine = 0;
    for (const t of trees) {
      if (t.kind === 0) {
        nBroad++;
        nBlob += t.blobs.length;
      } else nPine++;
    }

    // Broadleaf trunk: cylinder, base at y=0.
    const broadTrunkGeo = new THREE.CylinderGeometry(0.16, 0.26, 3, 6);
    broadTrunkGeo.translate(0, 1.5, 0);
    const trunkMat = new THREE.MeshStandardMaterial({
      roughness: 0.95,
      metalness: 0,
    });
    const broadTrunks = new THREE.InstancedMesh(broadTrunkGeo, trunkMat, Math.max(nBroad, 1));
    broadTrunks.castShadow = true;
    addScrollMesh(broadTrunks);

    // Canopy: one icosahedron geometry, 2-3 instances per tree, flat-shaded.
    const blobGeo = new THREE.IcosahedronGeometry(1, 1);
    const blobMat = new THREE.MeshStandardMaterial({
      roughness: 0.9,
      metalness: 0,
      flatShading: true,
    });
    const blobs = new THREE.InstancedMesh(blobGeo, blobMat, Math.max(nBlob, 1));
    blobs.castShadow = true;
    addScrollMesh(blobs);

    // Pine trunk + merged 3-cone stack.
    const pineTrunkGeo = new THREE.CylinderGeometry(0.09, 0.15, 1.6, 5);
    pineTrunkGeo.translate(0, 0.8, 0);
    const pineTrunks = new THREE.InstancedMesh(pineTrunkGeo, trunkMat, Math.max(nPine, 1));
    pineTrunks.castShadow = true;
    addScrollMesh(pineTrunks);

    const coneParts: THREE.BufferGeometry[] = [];
    const cone = (r: number, h: number, y: number): THREE.BufferGeometry => {
      const g = new THREE.ConeGeometry(r, h, 7);
      g.translate(0, y, 0);
      return nonIndexed(g);
    };
    coneParts.push(cone(1.55, 2.4, 2.3), cone(1.25, 2.0, 3.5), cone(0.9, 1.7, 4.7));
    const coneGeo = mergeOrThrow(coneParts, 'pine cones');
    const coneMat = new THREE.MeshStandardMaterial({
      roughness: 0.9,
      metalness: 0,
      flatShading: true,
    });
    const pineCones = new THREE.InstancedMesh(coneGeo, coneMat, Math.max(nPine, 1));
    pineCones.castShadow = true;
    addScrollMesh(pineCones);

    // Assign slots + per-instance colours, build the scroll items.
    let iBroad = 0;
    let iBlob = 0;
    let iPine = 0;
    const col = new THREE.Color();
    const ident = new THREE.Matrix4();
    for (const t of trees) {
      const item: ScrollItem = { x: t.x, y: 0, z: t.z, parts: [] };
      if (t.kind === 0) {
        item.parts.push({ mesh: broadTrunks, slot: iBroad, local: ident.clone() });
        col.setHSL(0.07 + rng() * 0.03, 0.4, 0.13 + rng() * 0.07);
        broadTrunks.setColorAt(iBroad, col);
        iBroad++;
        for (const b of t.blobs) {
          const local = new THREE.Matrix4();
          local.compose(
            new THREE.Vector3(b.dx * t.s, b.dy * t.s, b.dz * t.s),
            new THREE.Quaternion(),
            new THREE.Vector3(b.s * t.s, b.s * t.s, b.s * t.s),
          );
          item.parts.push({ mesh: blobs, slot: iBlob, local });
          col.setHSL(0.25 + rng() * 0.08, 0.6 + rng() * 0.2, 0.12 + rng() * 0.07);
          blobs.setColorAt(iBlob, col);
          iBlob++;
        }
      } else {
        item.parts.push({ mesh: pineTrunks, slot: iPine, local: ident.clone() });
        col.setHSL(0.07, 0.35, 0.12 + rng() * 0.06);
        pineTrunks.setColorAt(iPine, col);
        const local = new THREE.Matrix4();
        local.compose(
          new THREE.Vector3(0, 0, 0),
          new THREE.Quaternion(),
          new THREE.Vector3(t.s, t.s, t.s),
        );
        item.parts.push({ mesh: pineCones, slot: iPine, local });
        col.setHSL(0.35 + rng() * 0.07, 0.5 + rng() * 0.2, 0.09 + rng() * 0.05);
        pineCones.setColorAt(iPine, col);
        iPine++;
      }
      scrollItems.push(item);
    }
  }

  // --- sign gantries every ~250 m -------------------------------------------------------------------
  {
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x9aa1a9,
      metalness: 0.75,
      roughness: 0.4,
    });
    const signMat = new THREE.MeshStandardMaterial({
      map: makeSignTexture(),
      roughness: 0.55,
      metalness: 0,
    });
    const period = 250;
    const zs: number[] = [];
    for (let z = WRAP_Z; z > -(STRIP + period); z -= period) zs.push(z);
    const frames = new THREE.InstancedMesh(makeGantryFrameGeometry(), frameMat, zs.length);
    frames.castShadow = true;
    addScrollMesh(frames);
    const signs = new THREE.InstancedMesh(makeSignGeometry(), signMat, zs.length);
    signs.castShadow = true;
    addScrollMesh(signs);
    let slot = 0;
    for (const z of zs) {
      addItem(frames, slot, 0, 0, z);
      addItem(signs, slot, 0, 0, z);
      slot++;
    }
  }

  // --- concrete overpasses every ~400 m -----------------------------------------------------------------
  {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.95,
      metalness: 0,
    });
    const period = 400;
    const zs: number[] = [];
    for (let z = WRAP_Z; z > -(STRIP + period); z -= period) zs.push(z);
    const passes = new THREE.InstancedMesh(makeOverpassGeometry(), mat, zs.length);
    passes.castShadow = true;
    passes.receiveShadow = true;
    addScrollMesh(passes);
    let slot = 0;
    for (const z of zs) addItem(passes, slot++, 0, 0, z);
  }

  // --- update -------------------------------------------------------------------------------------
  function update(dt: number, speed: number): void {
    const ds = speed * dt;
    if (ds === 0) return;
    scroll += ds;
    // Road: tile = 24 m; increasing offset.y moves the pattern toward +Z
    // (toward the camera), matching the world scroll.
    roadTex.offset.y = (scroll / ROAD_TILE) % 1;
    for (const item of scrollItems) {
      let z = item.z + scroll;
      if (z > WRAP_Z) {
        item.z -= STRIP;
        z = item.z + scroll;
      }
      scratchT.makeTranslation(item.x, item.y, z);
      for (const p of item.parts) {
        scratchM.multiplyMatrices(scratchT, p.local);
        p.mesh.setMatrixAt(p.slot, scratchM);
      }
    }
    for (const m of scrollMeshes) m.instanceMatrix.needsUpdate = true;
  }

  // Initialise instance matrices at scroll = 0 (before the first render).
  for (const item of scrollItems) {
    scratchT.makeTranslation(item.x, item.y, item.z);
    for (const p of item.parts) {
      scratchM.multiplyMatrices(scratchT, p.local);
      p.mesh.setMatrixAt(p.slot, scratchM);
    }
  }
  for (const m of scrollMeshes) m.instanceMatrix.needsUpdate = true;

  return { root, update };
}
