// Self-contained demo for src/interior.ts: midday sky + PMREM env (pattern
// copied from scene.ts), a sun with shadows, a plain grey road with two white
// lines to judge framing, and the cabin at the origin.
//
// URL params:
//   ?steer=-1|0|1     steering angle fed to cabin.update
//   ?composure=0..1   posture fed to cabin.update (default 1)
//   ?yell=1           freeze the flinch at its peak
//   ?ext=1            inspect the cabin from a 3/4 view outside/above

import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { buildCabin } from './interior';
import type { CabinState } from './contracts';

const EYE = new THREE.Vector3(0, 1.32, 1.45);

interface SkyParams {
  turbidity: number;
  rayleigh: number;
  mieCoefficient: number;
  mieDirectionalG: number;
  elevation: number;
  azimuth: number;
}

const MIDDAY: SkyParams = {
  turbidity: 4.2,
  rayleigh: 1.1,
  mieCoefficient: 0.004,
  mieDirectionalG: 0.85,
  elevation: 62,
  azimuth: 152,
};

function sunDirection(p: SkyParams): THREE.Vector3 {
  const phi = THREE.MathUtils.degToRad(90 - p.elevation);
  const theta = THREE.MathUtils.degToRad(p.azimuth);
  return new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
}

function applySkyParams(sky: Sky, p: SkyParams): void {
  const mat = sky.material as THREE.ShaderMaterial;
  const uni = mat.uniforms as Record<string, THREE.IUniform>;
  const set = (name: string, value: number | THREE.Vector3): void => {
    const u = uni[name];
    if (u === undefined) return;
    if (typeof value === 'number') u.value = value;
    else (u.value as THREE.Vector3).copy(value);
  };
  set('turbidity', p.turbidity);
  set('rayleigh', p.rayleigh);
  set('mieCoefficient', p.mieCoefficient);
  set('mieDirectionalG', p.mieDirectionalG);
  set('sunPosition', sunDirection(p));
}

// --- renderer / scene --------------------------------------------------------------

const canvasEl = document.querySelector<HTMLCanvasElement>('#c');
if (canvasEl === null) throw new Error('demo: missing canvas');
const canvas: HTMLCanvasElement = canvasEl;

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.62;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xd7e3ee, 90, 460);

const sky = new Sky();
sky.scale.setScalar(1200);
applySkyParams(sky, MIDDAY);
scene.add(sky);

const envScene = new THREE.Scene();
const envSky = new Sky();
envSky.scale.setScalar(100);
applySkyParams(envSky, MIDDAY);
envScene.add(envSky);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(envScene).texture;
pmrem.dispose();

const sun = new THREE.DirectionalLight(0xfffaf0, 2.4);
const sunDir = sunDirection(MIDDAY);
sun.position.copy(sunDir).multiplyScalar(140);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
// Tight bounds around the car: the demo only needs cabin-quality shadows.
sun.shadow.camera.left = -4.5;
sun.shadow.camera.right = 4.5;
sun.shadow.camera.top = 4.5;
sun.shadow.camera.bottom = -4.5;
sun.shadow.camera.near = 100;
sun.shadow.camera.far = 200;
sun.shadow.bias = -0.0003;
sun.shadow.normalBias = 0.02;
sun.target.position.set(0, 0, 0.5);
scene.add(sun, sun.target);

// --- plain road for framing judgement ----------------------------------------------

const road = new THREE.Mesh(
  new THREE.PlaneGeometry(14, 500),
  new THREE.MeshStandardMaterial({ color: 0x2e3136, roughness: 0.94, metalness: 0 }),
);
road.rotation.x = -Math.PI / 2;
road.position.set(0, 0, -210);
road.receiveShadow = true;
scene.add(road);

for (const x of [-1.85, 1.85]) {
  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(0.16, 500),
    new THREE.MeshStandardMaterial({ color: 0xe8e8e0, roughness: 0.9, metalness: 0 }),
  );
  line.rotation.x = -Math.PI / 2;
  line.position.set(x, 0.006, -210);
  line.receiveShadow = true;
  scene.add(line);
}

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(1600, 1600),
  new THREE.MeshStandardMaterial({ color: 0x5f7a49, roughness: 1, metalness: 0 }),
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.04;
ground.receiveShadow = true;
scene.add(ground);

// --- cabin ---------------------------------------------------------------------------

const cabin = buildCabin();
scene.add(cabin.root);

// --- camera ---------------------------------------------------------------------------

const params = new URLSearchParams(location.search);
const camera = new THREE.PerspectiveCamera(62, 1, 0.05, 1400);
const ext = params.get('ext') === '1';
if (ext) {
  camera.position.set(3.0, 2.15, 3.45);
  camera.lookAt(0, 0.8, 0.45);
} else {
  camera.position.copy(EYE);
  camera.lookAt(0, 1.02, -30);
}

// --- state from URL params --------------------------------------------------------------

function numParam(name: string, fallback: number): number {
  const raw = params.get(name);
  if (raw === null) return fallback;
  const v = Number(raw);
  return Number.isFinite(v) ? v : fallback;
}

const state: CabinState = {
  steer: THREE.MathUtils.clamp(numParam('steer', 0), -1, 1),
  speed: 22,
  composure: THREE.MathUtils.clamp(numParam('composure', 1), 0, 1),
  yell: 0,
  brake: false,
};

// ?yell=1 freezes the flinch at its peak: one update at the attack time with
// the yell spike (which triggers it), then the loop runs with dt = 0.
const freezeFlinch = params.get('yell') === '1';
if (freezeFlinch) {
  cabin.update(0.04, { ...state, yell: 1 });
}

const hud = document.querySelector<HTMLElement>('#hud');
if (hud !== null) {
  hud.textContent = `steer ${state.steer} · composure ${state.composure}${freezeFlinch ? ' · flinch frozen' : ''}${ext ? ' · ext view' : ''}`;
}

// --- sizing: derive from the canvas box, not 100vh ---------------------------------------

function resize(): void {
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
const ro = new ResizeObserver(resize);
ro.observe(canvas);
window.addEventListener('resize', resize);
window.visualViewport?.addEventListener('resize', resize);
resize();

// --- frame loop ---------------------------------------------------------------------------

let prev = performance.now();
function frame(now: number): void {
  const dt = freezeFlinch ? 0 : Math.min(0.05, (now - prev) / 1000);
  prev = now;
  cabin.update(dt, state);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// --- debug handle for headless tests --------------------------------------------------------

declare global {
  interface Window {
    demo?: {
      cabin: ReturnType<typeof buildCabin>;
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      renderer: THREE.WebGLRenderer;
      setState(patch: Partial<CabinState>): void;
      setExt(on: boolean): void;
    };
  }
}

window.demo = {
  cabin,
  scene,
  camera,
  renderer,
  setState(patch: Partial<CabinState>): void {
    Object.assign(state, patch);
  },
  setExt(on: boolean): void {
    if (on) {
      camera.position.set(3.0, 2.15, 3.45);
      camera.lookAt(0, 0.8, 0.45);
    } else {
      camera.position.copy(EYE);
      camera.lookAt(0, 1.02, -30);
    }
  },
};
