// Demo harness for the freeway environment module: midday sky + PMREM env,
// sun with shadows, fog matched to the horizon, the Environment added, and a
// camera at the back-seat eye point.
//
// URL params:
//   ?t=SECONDS   fast-forward the scroll deterministically before first render
//   ?view=eye|side|high   camera placement

import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { buildEnvironment } from './environment';
import { EYE } from './contracts';

const SPEED = 28; // m/s (~100 km/h)

const params = new URLSearchParams(location.search);
const tSec = Number(params.get('t') ?? '0');
const viewName = params.get('view') ?? 'eye';

interface View {
  pos: [number, number, number];
  look: [number, number, number];
}
const VIEWS: Record<string, View> = {
  eye: { pos: [EYE.x, EYE.y, EYE.z], look: [0, 1.02, -30] },
  side: { pos: [23, 6.0, 17], look: [-3, 1.0, -36] },
  high: { pos: [12, 40, 30], look: [0, 2, -130] },
};
const view = VIEWS[viewName] ?? VIEWS['eye']!;

// --- renderer / scene (pattern copied from scene.ts) --------------------------------

const canvasEl = document.querySelector<HTMLCanvasElement>('#c');
if (canvasEl === null) throw new Error('demo: no canvas');
const canvas: HTMLCanvasElement = canvasEl;
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.55;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xd7e3ee, 90, 460);

const skyParams = {
  turbidity: 4.2,
  rayleigh: 1.1,
  mieCoefficient: 0.004,
  mieDirectionalG: 0.85,
  elevation: 62,
  azimuth: 152,
};

function sunDirection(): THREE.Vector3 {
  const phi = THREE.MathUtils.degToRad(90 - skyParams.elevation);
  const theta = THREE.MathUtils.degToRad(skyParams.azimuth);
  return new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
}

function applySky(sky: Sky): void {
  const mat = sky.material as THREE.ShaderMaterial;
  const uni = mat.uniforms as Record<string, THREE.IUniform>;
  uni['turbidity']!.value = skyParams.turbidity;
  uni['rayleigh']!.value = skyParams.rayleigh;
  uni['mieCoefficient']!.value = skyParams.mieCoefficient;
  uni['mieDirectionalG']!.value = skyParams.mieDirectionalG;
  (uni['sunPosition']!.value as THREE.Vector3).copy(sunDirection());
}

const sky = new Sky();
sky.scale.setScalar(1200);
applySky(sky);
scene.add(sky);

const envScene = new THREE.Scene();
const envSky = new Sky();
envSky.scale.setScalar(100);
applySky(envSky);
envScene.add(envSky);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(envScene).texture;
pmrem.dispose();
// three r187: with scene.environment set, per-material envMapIntensity is
// overridden by scene.environmentIntensity. The Sky shader is HDR-bright, so
// without this the whole scene washes out (see probe: 0.2-0.3 is right).
scene.environmentIntensity = 0.25;

const sun = new THREE.DirectionalLight(0xfffaf0, 2.4);
sun.position.copy(sunDirection()).multiplyScalar(140);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -80;
sun.shadow.camera.right = 80;
sun.shadow.camera.top = 80;
sun.shadow.camera.bottom = -80;
sun.shadow.camera.near = 20;
sun.shadow.camera.far = 320;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
sun.target.position.set(0, 0, -40);
scene.add(sun, sun.target);

// --- environment -------------------------------------------------------------------------

const env = buildEnvironment(renderer.capabilities.getMaxAnisotropy());
scene.add(env.root);

const camera = new THREE.PerspectiveCamera(62, 1, 0.05, 1400);
camera.position.set(...view.pos);
camera.lookAt(...view.look);

// --- fast-forward (?t=SECONDS) -------------------------------------------------------------

const DT = 1 / 60;
const steps = Math.max(0, Math.round(tSec / DT));
for (let i = 0; i < steps; i++) env.update(DT, SPEED);
const scrolled = steps * DT * SPEED;
// With ?t= the scene is a deterministic still: don't keep scrolling.
const frozen = tSec > 0;

// --- sizing ----------------------------------------------------------------------------------

function resize(): void {
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// --- loop -------------------------------------------------------------------------------------

const hud = document.querySelector<HTMLElement>('#hud');
let last = performance.now();
let elapsed = 0;

function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = THREE.MathUtils.clamp((now - last) / 1000, 0, 0.05);
  last = now;
  elapsed += dt;
  if (!frozen) env.update(dt, SPEED);
  renderer.render(scene, camera);
  if (hud !== null && Math.floor(elapsed * 4) !== Math.floor((elapsed - dt) * 4)) {
    const total = scrolled + elapsed * SPEED;
    hud.textContent =
      `view=${viewName}  t=${tSec}s  scroll=${total.toFixed(0)}m  ` +
      `draws=${renderer.info.render.calls}  tris=${renderer.info.render.triangles}`;
  }
}
requestAnimationFrame(frame);

// Debug handle for headless checks.
(window as unknown as Record<string, unknown>).__demo = { env, renderer, scene, camera };
