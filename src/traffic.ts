// The traffic world: everyone else on the freeway, all going roughly the same
// speed. The player's car sits at the origin and the world scrolls toward +Z,
// so a traffic car's z grows at (playerSpeed - carSpeed) per second.

import * as THREE from 'three';
import type { VehicleFactory, VehicleKind, VehicleRig } from './contracts';
import { LANES } from './contracts';

export interface TrafficCar {
  rig: VehicleRig;
  kind: VehicleKind;
  lane: number;
  /** Lane we are leaving / entering during a change. */
  laneFrom: number;
  laneT: number; // 0..1, 1 = settled
  laneDur: number;
  x: number;
  z: number;
  speed: number;
  cruise: number;
  brake: boolean;
  /** Seconds until this car considers a lane change. */
  think: number;
  /** Set once this car has passed the player laterally close by. */
  scoredNearMiss: boolean;
  paint: number;
}

const SPAWN_Z = -280;
const DESPAWN_Z = 26;
const TARGET_CARS = 11;
/** Cars are pre-seeded across this band so the freeway never starts empty. */
const SEED_NEAR = -40;
const SEED_FAR = -260;

export interface Traffic {
  cars: TrafficCar[];
  /** Average cruise speed of the pack, m/s. The player runs this + 10 mph. */
  readonly cruise: number;
  update(dt: number, playerSpeed: number): void;
  /** Metres from the player's nose to the rear of the nearest car in a lane. */
  gapAhead(lane: number): number;
  /** True when no car sits in [z-ahead, z+behind] of this lane (merge is safe). */
  laneClear(lane: number, z: number, ahead?: number, behind?: number): boolean;
  reset(): void;
}

const PAINTS = [0xb33939, 0x2e86ab, 0xe8b830, 0xe8e8e2, 0x3a5a40, 0x6d597a, 0x8d99ae, 0x2b2d31];
const KINDS: VehicleKind[] = ['sedan', 'sedan', 'hatchback', 'suv', 'van', 'truck'];

function pick<T>(list: readonly T[]): T {
  const v = list[Math.floor(Math.random() * list.length)];
  if (v === undefined) throw new Error('traffic: empty pick');
  return v;
}

export function createTraffic(factory: VehicleFactory, parent: THREE.Group): Traffic {
  const cars: TrafficCar[] = [];
  let cruiseSum = 0;
  let cruiseN = 0;

  function spawn(lane: number, z?: number): void {
    const kind = pick(KINDS);
    const paint = pick(PAINTS);
    const rig = factory(kind, paint);
    const cruise = 26 + Math.random() * 3; // ~58-65 mph
    cruiseSum += cruise;
    cruiseN += 1;
    const car: TrafficCar = {
      rig,
      kind,
      lane,
      laneFrom: lane,
      laneT: 1,
      laneDur: 1,
      x: LANES[lane] ?? 0,
      z: z ?? SPAWN_Z - Math.random() * 60,
      speed: cruise,
      cruise,
      brake: false,
      think: 3 + Math.random() * 9,
      scoredNearMiss: false,
      paint,
    };
    rig.root.position.set(car.x, 0, car.z);
    parent.add(rig.root);
    cars.push(car);
  }

  /** Fill the strip so the freeway is never empty, including at start. */
  function seed(): void {
    for (let i = 0; i < TARGET_CARS; i++) {
      const lane = i % LANES.length;
      const t = i / TARGET_CARS;
      const z = SEED_NEAR + (SEED_FAR - SEED_NEAR) * t + (Math.random() - 0.5) * 14;
      if (!laneBusy(lane, z)) spawn(lane, z);
    }
  }

  function laneBusy(lane: number, z: number): boolean {
    for (const c of cars) {
      if (c.lane !== lane && c.laneFrom !== lane) continue;
      if (Math.abs(c.z - z) < 42) return true;
    }
    return false;
  }

  function startLaneChange(c: TrafficCar, to: number): void {
    c.laneFrom = c.lane;
    c.lane = to;
    c.laneT = 0;
    c.laneDur = 1.6 + Math.random() * 1.2;
  }

  const traffic: Traffic = {
    cars,
    get cruise(): number {
      return cruiseN === 0 ? 27.5 : cruiseSum / cruiseN;
    },
    update(dt: number, playerSpeed: number): void {
      // Safety net: if the pack thins out (crashes elsewhere, resets), top it up.
      if (cars.length < TARGET_CARS && Math.random() < dt * 0.8) {
        const lane = Math.floor(Math.random() * LANES.length);
        const z = -260 + Math.random() * 180;
        if (!laneBusy(lane, z)) spawn(lane, z);
      }

      for (let i = cars.length - 1; i >= 0; i--) {
        const c = cars[i];
        if (c === undefined) continue;

        // Longitudinal: the pack keeps its own speed; scroll relative to us.
        c.z += (playerSpeed - c.speed) * dt;

        // Lane changes: think, then move laterally if the target lane is clear.
        c.think -= dt;
        if (c.laneT < 1) {
          c.laneT = Math.min(1, c.laneT + dt / c.laneDur);
          const from = LANES[c.laneFrom] ?? 0;
          const to = LANES[c.lane] ?? 0;
          // Smoothstep so the car never snaps between lanes.
          const t = c.laneT * c.laneT * (3 - 2 * c.laneT);
          c.x = from + (to - from) * t;
          c.rig.root.rotation.y = Math.atan2(-(to - from) / c.laneDur, c.speed) * (1 - c.laneT * 0.5);
        } else if (c.think <= 0) {
          c.think = 5 + Math.random() * 10;
          const options = [c.lane - 1, c.lane + 1].filter((l) => l >= 0 && l < LANES.length);
          if (options.length > 0 && Math.random() < 0.55) {
            const to = pick(options);
            if (traffic.laneClear(to, c.z)) startLaneChange(c, to);
          }
        }

        // Brake lamps when the pack bunches up behind a slower car.
        c.brake = c.speed < c.cruise - 1.5;
        c.rig.setBrake(c.brake);

        c.rig.root.position.set(c.x, 0, c.z);
        for (const w of c.rig.wheels) {
          w.spin.rotation.x -= (c.speed / w.radius) * dt;
        }

        if (c.z > DESPAWN_Z) {
          parent.remove(c.rig.root);
          cars.splice(i, 1);
          // Replace immediately so density never dips: the pack is a fixed
          // population scrolling past, not a ramp-up.
          const lane = Math.floor(Math.random() * LANES.length);
          if (!laneBusy(lane, SPAWN_Z)) spawn(lane);
        }
      }
    },
    gapAhead(lane: number): number {
      const nose = -2.4; // player's front bumper in car space
      let best = Infinity;
      for (const c of cars) {
        // A car mid-change counts as being in its target lane.
        if (c.lane !== lane) continue;
        if (c.z > nose) continue; // behind us
        const rear = c.z + c.rig.length / 2;
        const gap = nose - rear;
        if (gap < best) best = gap;
      }
      return best;
    },
    laneClear(lane: number, z: number, ahead = 35, behind = 18): boolean {
      for (const c of cars) {
        const inLane = c.lane === lane || c.laneFrom === lane;
        if (!inLane) continue;
        // Block if the car sits between `ahead` m ahead and `behind` m behind.
        if (c.z < z - ahead || c.z > z + behind) continue;
        return false;
      }
      return true;
    },
    reset(): void {
      for (const c of cars) parent.remove(c.rig.root);
      cars.length = 0;
      cruiseSum = 0;
      cruiseN = 0;
      seed();
    },
  };
  seed();
  return traffic;
}