// Shared contracts between the core game and the three module builds
// (vehicles, cabin interior, environment). Everything a module build needs to
// agree on lives here; the core game imports these too.
//
// World conventions
// -----------------
// - Metres, y up, gravity down. The player's car sits at the origin and faces
//   -Z (three.js camera convention). Ground is y = 0.
// - The car does NOT move. The world scrolls toward +Z: traffic drifts
//   backward at (playerSpeed - trafficSpeed), scenery at playerSpeed.
// - Car space: EYE (the camera) is at (0, 1.32, 1.45). The driver's seat is
//   left (x < 0), the passenger seat right (x > 0). Seat centres x = ±0.40.
// - Three lanes, centres at LANES, each LANE_W wide. Asphalt edge lines at
//   ±5.85; asphalt half-width ROAD_HALF.

import type * as THREE from 'three';

export const LANE_W = 3.7;
export const LANES: readonly number[] = [-LANE_W, 0, LANE_W];
export const ROAD_HALF = 6.1;
export const EDGE_LINE = 5.85;

/** Camera anchor in car space, re-exported so modules agree with the core. */
export const EYE = { x: 0, y: 1.32, z: 1.45 } as const;

// --- vehicles -----------------------------------------------------------------

export type VehicleKind = 'sedan' | 'hatchback' | 'suv' | 'van' | 'truck';

export interface WheelRig {
  /** Pivot at the hub: rotate about Y to steer. */
  steer: THREE.Object3D;
  /** Child of steer: rotate about X to roll. */
  spin: THREE.Object3D;
  /** Wheel radius in metres; the traffic module rolls spin by speed/radius*dt. */
  radius: number;
}

export interface VehicleRig {
  /**
   * The whole vehicle. Origin at ground centre (y = 0 between the wheels,
   * x centred, z centred on the wheelbase), facing -Z. The game moves and
   * yaws this node; nothing else is touched from outside.
   */
  root: THREE.Group;
  wheels: WheelRig[];
  /** Light the brake lamps (emissive), 0..1 intensity. */
  setBrake(on: boolean): void;
  /** Turn-signal lenses: dir -1 left, +1 right, 0 none; on/off is the blink phase. */
  setBlink(dir: -1 | 0 | 1, on: boolean): void;
  /** Bounding size in metres, for traffic spacing and near-miss tests. */
  length: number;
  width: number;
  height: number;
}

export type VehicleFactory = (kind: VehicleKind, paint?: number) => VehicleRig;

/**
 * Build the vehicle factory. Geometries are shared per kind (built once, on
 * first use); only paint/lamp materials are per instance. Triangle budgets:
 * sedan/hatchback ≤ 3k, suv/van ≤ 4k, truck (cab + trailer) ≤ 7k.
 */
export type VehicleModuleBuilder = () => VehicleFactory;

// --- cabin interior -----------------------------------------------------------

export interface CabinState {
  /** -1 full left .. +1 full right. */
  steer: number;
  /** Player speed in m/s (for wheel/ vibration cues). */
  speed: number;
  /** 0 reckless .. 1 calm. Drives posture: slouched vs upright. */
  composure: number;
  /** 0..1 current mic loudness; the driver flinches/leans when it spikes. */
  yell: number;
  brake: boolean;
}

export interface Cabin {
  /** Parent this into the car group. Contains seats, headrests, dash,
   *  windshield frame, A-pillars, roof edge, rear-view mirror and the driver
   *  (head, shoulders, arms on the wheel). The passenger seat stays empty. */
  root: THREE.Group;
  /** Per-frame animation: head/arms sway with steer, posture with composure,
   *  a flinch when yell spikes, wheel rotation with steer. */
  update(dt: number, s: CabinState): void;
}

export type CabinBuilder = () => Cabin;

// --- environment ---------------------------------------------------------------

export interface Environment {
  /** Parent into the scene: road, shoulders, guardrails, median, trees,
   *  overpasses, signs. Static geometry may be instanced. */
  root: THREE.Group;
  /**
   * Scroll the world. The road surface texture must scroll with the car
   * (offset along its length by playerSpeed*dt), and recycled scenery
   * (overpasses, tree clusters) must wrap around a strip length. Trees and
   * rails are static per strip and recycle with it.
   */
  update(dt: number, playerSpeed: number): void;
}

export type EnvironmentBuilder = () => Environment;

// --- material policy (the look-dev gate) ---------------------------------------
//
// Roughness must span the range, never a uniform "plastic 0.5":
//   car paint        MeshPhysicalMaterial, clearcoat 1, clearcoatRoughness
//                    0.12, roughness 0.3-0.45, metalness 0
//   glass            MeshPhysicalMaterial, near-black tint, roughness 0.05,
//                    metalness 0, envMapIntensity 1.2 (no transmission: cost)
//   rubber           roughness 0.95, colour 0x141414
//   chrome/bright    metalness 1, roughness 0.25
//   asphalt/concrete roughness >= 0.9
//   fabric seats     roughness 0.95, sheen 0.4
// Shadows: castShadow on vehicles and scenery, receiveShadow on road/ground.
// Every surface class gets trim/detail: wheel arches, mirrors, lamps, plates,
// door lines. Bare boxes are the amateur tell.