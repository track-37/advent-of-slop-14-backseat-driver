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

  // The car: everything rigidly attached to the player's car lives in carGroup.
  // The cabin interior module fills it in; main.ts adds it.
  const carGroup = new THREE.Group();
  scene.add(carGroup);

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
      // Keep the horizontal field roughly constant so portrait phones still
      // see between the headrests; clamp the vertical so it never fisheyes.
      const fovH = THREE.MathUtils.degToRad(94);
      const fovV = THREE.MathUtils.radToDeg(
        2 * Math.atan(Math.tan(fovH / 2) / Math.max(0.4, camera.aspect)),
      );
      camera.fov = THREE.MathUtils.clamp(fovV, 58, 92);
      camera.updateProjectionMatrix();
    },
  };
  return handle;
}