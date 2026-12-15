// Showcase demo for the traffic vehicle roster (src/vehicles.ts).
// Midday sky + PMREM env (same pattern as scene.ts), sun with shadows, ground
// plane, all five kinds in a row with varied paint, front/rear 3/4 cameras,
// drag-to-orbit, brake toggle. Not part of the game build.

import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { createVehicles } from './vehicles';
import type { VehicleKind, VehicleRig } from './contracts';

interface SkyParams {
  turbidity: number;
  rayleigh: number;
  mieCoefficient: number;
  mieDirectionalG: number;
  elevation: number;
  azimuth: number;
}

// Low warm sun on the far side of the cars: horizontal panels (hood crown,
// roof) mirror it straight back into a front 3/4 camera, which is what makes
// the clearcoat streak unmistakable.
const SKY: SkyParams = {
  turbidity: 6.5,
  rayleigh: 2.0,
  mieCoefficient: 0.006,
  mieDirectionalG: 0.85,
  elevation: 14,
  azimuth: 30,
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

function countTriangles(root: THREE.Object3D): number {
  let tris = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry !== undefined) {
      const g = mesh.geometry;
      if (g.index !== null) {
        tris += g.index.count / 3;
      } else {
        const pos = g.attributes.position;
        if (pos !== undefined) tris += pos.count / 3;
      }
    }
  });
  return Math.round(tris);
}

function main(): void {
  // URL overrides so the showcase can be shot under more than one sun:
  // ?el=<degrees>&az=<degrees>&sun=<intensity>&env=<intensity>
  const q = new URLSearchParams(window.location.search);
  const num = (k: string, d: number): number => {
    const v = Number(q.get(k));
    return Number.isFinite(v) && q.get(k) !== null ? v : d;
  };

  SKY.elevation = num('el', SKY.elevation);
  SKY.azimuth = num('az', SKY.azimuth);
  const sunIntensity = num('sun', 3.0);
  const envIntensity = num('env', 0.3);

  const canvas = document.getElementById('c');
  if (canvas === null) throw new Error('demo: no canvas');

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
  scene.fog = new THREE.Fog(0xd7e3ee, 120, 600);

  const sky = new Sky();
  sky.scale.setScalar(1200);
  applySkyParams(sky, SKY);
  scene.add(sky);

  const envScene = new THREE.Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(100);
  applySkyParams(envSky, SKY);
  envScene.add(envSky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(envScene).texture;
  pmrem.dispose();
  // The Sky shader's absolute radiance is high; at intensity 1 the clearcoat
  // paint mirrors a white sky at grazing angles and every colour washes out.
  // (The game's scene.ts should set the same value when it integrates.)
  scene.environmentIntensity = envIntensity;

  const sun = new THREE.DirectionalLight(0xfff4e4, sunIntensity);
  const sunDir = sunDirection(SKY);
  sun.position.copy(sunDir).multiplyScalar(140);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -24;
  sun.shadow.camera.right = 24;
  sun.shadow.camera.top = 24;
  sun.shadow.camera.bottom = -24;
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 320;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  // Ground: a big asphalt pad with a grass surround.
  const pad = new THREE.Mesh(
    new THREE.PlaneGeometry(90, 90),
    new THREE.MeshStandardMaterial({ color: 0x383b40, roughness: 0.94, metalness: 0 }),
  );
  pad.rotation.x = -Math.PI / 2;
  pad.receiveShadow = true;
  scene.add(pad);

  const grass = new THREE.Mesh(
    new THREE.PlaneGeometry(1600, 1600),
    new THREE.MeshStandardMaterial({ color: 0x55703f, roughness: 1 }),
  );
  grass.rotation.x = -Math.PI / 2;
  grass.position.y = -0.04;
  grass.receiveShadow = true;
  scene.add(grass);

  // --- the roster -------------------------------------------------------------
  const factory = createVehicles();
  const lineup: Array<{ kind: VehicleKind; paint: number; x: number }> = [
    { kind: 'sedan', paint: 0xa02e28, x: -9.6 },
    { kind: 'hatchback', paint: 0x2e6f8e, x: -5.4 },
    { kind: 'suv', paint: 0x3a5a40, x: -1.2 },
    { kind: 'van', paint: 0xe9e7e0, x: 3.0 },
    { kind: 'truck', paint: 0x1d4f7a, x: 9.2 },
  ];

  const rigs: VehicleRig[] = [];
  const stats: string[] = [];
  for (const item of lineup) {
    const rig = factory(item.kind, item.paint);
    rig.root.position.x = item.x;
    scene.add(rig.root);
    rigs.push(rig);
    stats.push(
      `${item.kind.padEnd(10)} ${countTriangles(rig.root).toString().padStart(5)} tris  ` +
        `${rig.length.toFixed(1)}×${rig.width.toFixed(2)}×${rig.height.toFixed(2)} m`,
    );
  }
  const statsEl = document.getElementById('stats');
  if (statsEl !== null) statsEl.textContent = stats.join('\n');

  // --- camera: orbit around the lineup ---------------------------------------
  const target = new THREE.Vector3(0, 1.3, 0);
  const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 1400);

  const params = new URLSearchParams(window.location.search);
  let rear = params.get('cam') === 'rear';

  const sph = new THREE.Spherical();
  function setView(isRear: boolean): void {
    rear = isRear;
    if (rear) {
      camera.position.set(6.5, 2.8, 15.5);
    } else {
      camera.position.set(-6.5, 2.1, -15.0);
    }
    camera.lookAt(target);
    sph.setFromVector3(camera.position.clone().sub(target));
    const btn = document.getElementById('cam');
    if (btn !== null) btn.textContent = `View: ${rear ? 'rear' : 'front'} 3/4`;
  }
  setView(rear);

  function applyOrbit(): void {
    camera.position.setFromSpherical(sph).add(target);
    camera.lookAt(target);
  }

  // Drag to orbit, wheel to zoom.
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
  });
  window.addEventListener('pointerup', () => {
    dragging = false;
  });
  window.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    sph.theta -= dx * 0.005;
    sph.phi = THREE.MathUtils.clamp(sph.phi - dy * 0.005, 0.15, Math.PI / 2 - 0.02);
    applyOrbit();
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      sph.radius = THREE.MathUtils.clamp(sph.radius * (1 + Math.sign(e.deltaY) * 0.08), 6, 80);
      applyOrbit();
    },
    { passive: false },
  );

  // --- brakes -----------------------------------------------------------------
  let brakeOn = params.get('brake') === '1';
  function applyBrake(): void {
    for (const rig of rigs) rig.setBrake(brakeOn);
    const btn = document.getElementById('brake');
    if (btn !== null) {
      btn.textContent = `Brakes: ${brakeOn ? 'on' : 'off'}`;
      btn.classList.toggle('on', brakeOn);
    }
  }
  applyBrake();

  document.getElementById('brake')?.addEventListener('click', () => {
    brakeOn = !brakeOn;
    applyBrake();
  });
  document.getElementById('cam')?.addEventListener('click', () => {
    setView(!rear);
  });

  // --- resize + loop -----------------------------------------------------------
  function resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  // Debug handle for the screenshot harness.
  (window as unknown as { demo?: unknown }).demo = {
    scene,
    renderer,
    rigs,
    camera,
    target,
    setView,
    applyOrbit,
    sph,
  };

  renderer.setAnimationLoop(() => {
    renderer.render(scene, camera);
  });
}

main();
