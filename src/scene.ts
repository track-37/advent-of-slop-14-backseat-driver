// The scene: bright-midday freeway seen from the middle of the back seat.
// Round 1 skeleton — real sky/lighting/renderer, placeholder road, placeholder
// seats, placeholder traffic. The interior, vehicle roster and environment get
// replaced by dedicated modules later.

import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

export interface SceneHandle {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  carGroup: THREE.Group;
  render(): void;
  resize(w: number, h: number): void;
}

// --- car-space constants (metres, car faces -Z, ground at y = 0) -------------
export const EYE = new THREE.Vector3(0, 1.32, 1.45); // middle back seat, eye height
const LANE_W = 3.7;
export const LANES = [-LANE_W, 0, LANE_W];

interface SkyParams {
  turbidity: number;
  rayleigh: number;
  mieCoefficient: number;
  mieDirectionalG: number;
  elevation: number; // degrees above horizon
  azimuth: number; // degrees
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

// --- road ---------------------------------------------------------------------

// One tile of asphalt: 20 m across, 24 m along (two 12 m dash periods).
function makeRoadTexture(): THREE.CanvasTexture {
  const w = 500;
  const h = 600;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g === null) throw new Error('road: no 2d context');
  const pxPerM = w / 20;
  const mx = (m: number): number => (m + 10) * pxPerM; // metres across -> px

  // Base asphalt with speckle.
  g.fillStyle = '#3d4148';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 26000; i++) {
    const v = 52 + Math.random() * 26;
    g.fillStyle = `rgba(${v}, ${v + 2}, ${v + 6}, 0.5)`;
    g.fillRect(Math.random() * w, Math.random() * h, 1.6, 1.6);
  }
  // Tyre polish in the wheel paths of each lane.
  g.fillStyle = 'rgba(0, 0, 0, 0.10)';
  for (const lane of LANES) {
    for (const off of [-0.95, 0.95]) {
      g.fillRect(mx(lane + off - 0.35), 0, 0.7 * pxPerM, h);
    }
  }
  // Shoulders: slightly different tone beyond the edge lines.
  g.fillStyle = 'rgba(90, 86, 78, 0.35)';
  g.fillRect(0, 0, mx(-6.1), h);
  g.fillRect(mx(6.1), 0, w - mx(6.1), h);

  // Lines: solid yellow left edge, solid white right edge, dashed white between.
  const line = (at: number, widthM: number, color: string): void => {
    g.fillStyle = color;
    g.fillRect(mx(at - widthM / 2), 0, widthM * pxPerM, h);
  };
  line(-5.85, 0.15, 'rgba(214, 178, 66, 0.95)'); // median side
  line(5.85, 0.15, 'rgba(235, 235, 228, 0.95)'); // right edge
  g.fillStyle = 'rgba(235, 235, 228, 0.92)';
  const dashPx = 3 * pxPerM; // 3 m dash
  const periodPx = 12 * pxPerM; // 12 m period
  // Lane boundaries between the three lanes sit at ±1.85 m.
  for (const at of [-1.85, 1.85]) {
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

function buildRoad(scene: THREE.Scene, anisotropy: number): void {
  const tex = makeRoadTexture();
  tex.anisotropy = anisotropy;
  const len = 480;
  tex.repeat.set(1, len / 24);
  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(20, len),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.94, metalness: 0 }),
  );
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0, -len / 2 + 40);
  road.receiveShadow = true;
  scene.add(road);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1600, 1600),
    new THREE.MeshStandardMaterial({ color: 0x5f7a49, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.04;
  ground.receiveShadow = true;
  scene.add(ground);
}

// --- placeholder traffic ------------------------------------------------------

const CAR_COLORS = [0xb33939, 0x2e86ab, 0xe8b830, 0xe8e8e2, 0x3a5a40, 0x6d597a];

function placeholderCar(color: number): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 0.6, 4.5),
    new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.15 }),
  );
  body.position.y = 0.62;
  body.castShadow = true;
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.6, 0.5, 2.3),
    new THREE.MeshStandardMaterial({ color: 0x232830, roughness: 0.2, metalness: 0.4 }),
  );
  cabin.position.set(0, 1.1, 0.15);
  cabin.castShadow = true;
  const wheelGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x191919, roughness: 0.9 });
  const wheelSpots: Array<[number, number]> = [
    [0.82, 1.45],
    [-0.82, 1.45],
    [0.82, -1.35],
    [-0.82, -1.35],
  ];
  for (const [x, z] of wheelSpots) {
    const wl = new THREE.Mesh(wheelGeo, wheelMat);
    wl.position.set(x, 0.33, z);
    wl.castShadow = true;
    g.add(wl);
  }
  g.add(body, cabin);
  return g;
}

function buildPlaceholderTraffic(scene: THREE.Scene): void {
  const spots: Array<[number, number]> = [
    [-3.7, -18],
    [0, -34],
    [3.7, -47],
    [-3.7, -66],
    [3.7, -84],
    [0, -112],
  ];
  spots.forEach(([x, z], i) => {
    const car = placeholderCar(CAR_COLORS[i % CAR_COLORS.length] ?? 0x888888);
    car.position.set(x, 0, z);
    scene.add(car);
  });
}

// --- placeholder interior (framing check only; the cabin module replaces it) --

function buildPlaceholderInterior(carGroup: THREE.Group): void {
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.95 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: 0.85 });

  for (const x of [-0.4, 0.4]) {
    const seat = new THREE.Group();
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.72, 0.14), seatMat);
    back.position.set(0, 0.76, 0.45);
    back.rotation.x = 0.1;
    back.castShadow = true;
    const rest = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.26, 0.12), seatMat);
    rest.position.set(0, 1.26, 0.46);
    rest.castShadow = true;
    const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.5), seatMat);
    cushion.position.set(0, 0.5, 0.8);
    seat.add(back, rest, cushion);
    seat.position.x = x;
    carGroup.add(seat);
  }

  // Dashboard slab and a steering wheel in front of the driver's seat.
  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.22, 0.36), trimMat);
  dash.position.set(0, 0.95, -0.3);
  carGroup.add(dash);
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.022, 10, 28), trimMat);
  wheel.position.set(-0.4, 0.85, 0.02);
  wheel.rotation.x = THREE.MathUtils.degToRad(-65);
  carGroup.add(wheel);
}

// --- assembly ------------------------------------------------------------------

export function buildScene(canvas: HTMLCanvasElement): SceneHandle {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.6;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xd7e3ee, 90, 460);

  // Visible sky + a PMREM-filtered copy for image-based lighting.
  const sky = new Sky();
  sky.scale.setScalar(1200); // inside the camera's far plane; it is the backdrop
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
  // r187: scene.environmentIntensity overrides per-material envMapIntensity.
  // The Sky shader is HDR-bright; at the default 1 every diffuse surface
  // washes to pastel. (Found by the environment module's light-isolation probes.)
  scene.environmentIntensity = 0.25;

  // Sun.
  const sun = new THREE.DirectionalLight(0xfffaf0, 2.4);
  const sunDir = sunDirection(MIDDAY);
  sun.position.copy(sunDir).multiplyScalar(140);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -50;
  sun.shadow.camera.right = 50;
  sun.shadow.camera.top = 50;
  sun.shadow.camera.bottom = -50;
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 300;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  sun.target.position.set(0, 0, -40);
  scene.add(sun, sun.target);

  buildRoad(scene, renderer.capabilities.getMaxAnisotropy());
  buildPlaceholderTraffic(scene);

  // The car: everything rigidly attached to the player's car lives in carGroup.
  const carGroup = new THREE.Group();
  scene.add(carGroup);
  buildPlaceholderInterior(carGroup);

  const camera = new THREE.PerspectiveCamera(62, 1, 0.05, 1400);
  camera.position.copy(EYE);
  camera.lookAt(0, 1.02, -30);
  carGroup.add(camera);

  const handle: SceneHandle = {
    renderer,
    scene,
    camera,
    carGroup,
    render() {
      renderer.render(scene, camera);
    },
    resize(w: number, h: number): void {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
  };
  return handle;
}