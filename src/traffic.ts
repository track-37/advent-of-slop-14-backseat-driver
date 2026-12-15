// The traffic world: everyone else on the freeway. Each car rolls one speed
// class at spawn (right lane slow, middle medium, left fast; 18-wheelers
// slowest and right-lane only) and keeps that cruise for life. Cars follow
// the leader in their lane and merge when stuck behind one, and drift back to
// their class lane when it is clear. The player's car stays at the origin; the
// world scrolls toward +Z at the player's speed.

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
  /** Current speed, m/s. Adapts down when following a slower leader. */
  speed: number;
  /** Cruise speed, m/s. Fixed for life. */
  cruise: number;
  /** The lane this car's speed class belongs to. */
  classLane: number;
  brake: boolean;
  /** Seconds stuck behind a slow leader; drives merge attempts. */
  stuckT: number;
  /** Seconds until this car re-checks its class lane. */
  think: number;
  /** Set once this car has passed the player laterally close by. */
  scoredNearMiss: boolean;
  paint: number;
}

const MPH = 0.44704;
const SPAWN_Z = -280;
const DESPAWN_Z = 26;
const TARGET_CARS = 9; // ~15% fewer than the old conveyor-belt pack
/** Cars are pre-seeded across this band so the freeway never starts empty. */
const SEED_NEAR = -40;
const SEED_FAR = -260;

interface SpeedClass {
  lane: number;
  min: number;
  max: number;
}

const CLASSES: SpeedClass[] = [
  { lane: 0, min: 72, max: 78 }, // left, fast
  { lane: 1, min: 62, max: 68 }, // middle
  { lane: 2, min: 50, max: 56 }, // right, slow
];
const TRUCK_CLASS: SpeedClass = { lane: 2, min: 46, max: 52 };

const CAR_KINDS: VehicleKind[] = ['sedan', 'sedan', 'hatchback', 'suv', 'van'];
const PAINTS = [0xb33939, 0x2e86ab, 0xe8b830, 0xe8e8e2, 0x3a5a40, 0x6d597a, 0x8d99ae, 0x2b2d31];

export interface Traffic {
  cars: TrafficCar[];
  update(dt: number, playerSpeed: number): void;
  /** Metres from the player's nose to the rear of the nearest car in a lane. */
  gapAhead(lane: number): number;
  /** True when no car sits in [z-ahead, z+behind] of this lane (merge is safe). */
  laneClear(lane: number, z: number, ahead?: number, behind?: number): boolean;
  reset(): void;
}

function pick<T>(list: readonly T[]): T {
  const v = list[Math.floor(Math.random() * list.length)];
  if (v === undefined) throw new Error('traffic: empty pick');
  return v;
}

function moveToward(v: number, target: number, step: number): number {
  if (v < target) return Math.min(target, v + step);
  return Math.max(target, v - step);
}

/** Nearest car ahead of `z` in `lane`; gap is metres to its rear bumper. */
export function leaderGap(
  cars: TrafficCar[],
  lane: number,
  z: number,
): { car: TrafficCar; gap: number } | null {
  let best: { car: TrafficCar; gap: number } | null = null;
  for (const c of cars) {
    if (c.lane !== lane) continue;
    // Only cars ahead of the point; a follower would pin the leader's speed.
    if (c.z >= z) continue;
    const gap = z - (c.z + c.rig.length / 2);
    if (best === null || gap < best.gap) best = { car: c, gap };
  }
  return best;
}

/** Room (metres) from `z` to the nearest car ahead in `lane`, Infinity if none. */
export function roomInLane(cars: TrafficCar[], lane: number, z: number): number {
  const l = leaderGap(cars, lane, z);
  return l === null ? Infinity : l.gap;
}

/** True when no car sits in [z-ahead, z+behind] of this lane (merge is safe). */
function laneClearIn(
  cars: TrafficCar[],
  lane: number,
  z: number,
  ahead = 35,
  behind = 18,
): boolean {
  for (const c of cars) {
    const inLane = c.lane === lane || c.laneFrom === lane;
    if (!inLane) continue;
    if (c.z < z - ahead || c.z > z + behind) continue;
    return false;
  }
  return true;
}

export function createTraffic(factory: VehicleFactory, parent: THREE.Group): Traffic {
  const cars: TrafficCar[] = [];
  let clock = 0;

  function rollClass(): SpeedClass {
    if (Math.random() < 0.22) return TRUCK_CLASS;
    return pick(CLASSES);
  }

  function spawn(z?: number): void {
    const cls = rollClass();
    const kind: VehicleKind = cls === TRUCK_CLASS ? 'truck' : pick(CAR_KINDS);
    const paint = pick(PAINTS);
    const rig = factory(kind, paint);
    const cruise = (cls.min + Math.random() * (cls.max - cls.min)) * MPH;
    // The speed class owns the lane: slow/truck right, medium middle, fast left.
    const laneIdx = cls.lane;
    const car: TrafficCar = {
      rig,
      kind,
      lane: laneIdx,
      laneFrom: laneIdx,
      laneT: 1,
      laneDur: 1,
      x: LANES[laneIdx] ?? 0,
      z: z ?? SPAWN_Z - Math.random() * 60,
      speed: cruise,
      cruise,
      classLane: cls.lane,
      brake: false,
      stuckT: 0,
      think: 4 + Math.random() * 8,
      scoredNearMiss: false,
      paint,
    };
    rig.root.position.set(car.x, 0, car.z);
    parent.add(rig.root);
    cars.push(car);
  }

  /** Fill the strip so the freeway is never empty, including at start. */
  function seed(): void {
    let placed = 0;
    let attempts = 0;
    while (placed < TARGET_CARS && attempts < 40) {
      attempts += 1;
      const t = placed / TARGET_CARS;
      const z = SEED_NEAR + (SEED_FAR - SEED_NEAR) * t + (Math.random() - 0.5) * 14;
      if (cars.some((c) => Math.abs(c.z - z) < 20)) continue;
      spawn(z);
      placed += 1;
    }
  }

  function startLaneChange(c: TrafficCar, to: number, dur?: number): void {
    c.laneFrom = c.lane;
    c.lane = to;
    c.laneT = 0;
    c.laneDur = dur ?? 1.8 + Math.random() * 0.8;
  }

  /** Stuck behind a slow leader: take the adjacent lane with the most room. */
  function tryMerge(c: TrafficCar): void {
    const options = [c.lane - 1, c.lane + 1].filter((l) => l >= 0 && l < LANES.length);
    let best = -1;
    let bestRoom = 22;
    for (const l of options) {
      if (!laneClearIn(cars, l, c.z, 30, 15)) continue;
      const room = roomInLane(cars, l, c.z - c.rig.length / 2);
      if (room > bestRoom) {
        bestRoom = room;
        best = l;
      }
    }
    if (best >= 0) startLaneChange(c, best);
  }

  const traffic: Traffic = {
    cars,
    update(dt: number, playerSpeed: number): void {
      clock += dt;
      // Safety net: if the pack thins out, top it up.
      if (cars.length < TARGET_CARS && Math.random() < dt * 0.8) {
        const z = -260 + Math.random() * 180;
        if (!cars.some((c) => Math.abs(c.z - z) < 20)) spawn(z);
      }

      for (let i = cars.length - 1; i >= 0; i--) {
        const c = cars[i];
        if (c === undefined) continue;

        // Longitudinal: scroll relative to the player.
        c.z += (playerSpeed - c.speed) * dt;

        // Follow the leader in our lane: close the gap, slow down, merge if
        // the leader is slower and we stay stuck behind it.
        const leader = leaderGap(cars, c.lane, c.z - c.rig.length / 2);
        let target = c.cruise;
        if (leader !== null) {
          const safe = 12 + Math.max(0, c.speed - leader.car.speed) * 1.5;
          if (leader.gap < safe) target = Math.min(target, leader.car.speed);
          if (leader.gap < 18 && c.speed < leader.car.speed - 2) c.stuckT += dt;
          else c.stuckT = Math.max(0, c.stuckT - dt * 2);
        } else {
          c.stuckT = Math.max(0, c.stuckT - dt * 2);
        }
        c.speed = moveToward(c.speed, target, (target < c.speed ? 2.5 : 1.2) * dt);
        c.brake = leader !== null && leader.gap < 10;
        if (c.stuckT > 1.5 && c.laneT >= 1) {
          c.stuckT = 0;
          tryMerge(c);
        }

        // Lane discipline: drift back to the class lane when it is clear.
        c.think -= dt;
        if (c.laneT >= 1 && c.think <= 0) {
          c.think = 8 + Math.random() * 7;
          if (
            c.lane !== c.classLane &&
            c.stuckT === 0 &&
            roomInLane(cars, c.classLane, c.z) > 25 &&
            laneClearIn(cars, c.classLane, c.z, 25, 12)
          ) {
            startLaneChange(c, c.classLane);
          }
        }

        // Lateral: smoothstep across, with turn-signal lenses blinking.
        if (c.laneT < 1) {
          c.laneT = Math.min(1, c.laneT + dt / c.laneDur);
          const from = LANES[c.laneFrom] ?? 0;
          const to = LANES[c.lane] ?? 0;
          const t = c.laneT * c.laneT * (3 - 2 * c.laneT);
          c.x = from + (to - from) * t;
          c.rig.root.rotation.y =
            Math.atan2(-(to - from) / c.laneDur, c.speed) * (1 - c.laneT * 0.5);
          const dir = Math.sign(to - from) === -1 ? -1 : 1;
          c.rig.setBlink(dir, Math.floor(clock * 2.4) % 2 === 0);
        } else {
          c.rig.setBlink(0, false);
        }

        c.rig.root.position.set(c.x, 0, c.z);
        for (const w of c.rig.wheels) {
          w.spin.rotation.x -= (c.speed / w.radius) * dt;
        }

        if (c.z > DESPAWN_Z) {
          parent.remove(c.rig.root);
          cars.splice(i, 1);
          // Replace immediately so density never dips.
          if (!cars.some((o) => Math.abs(o.z - SPAWN_Z) < 20)) spawn(SPAWN_Z - Math.random() * 40);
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
        const gap = nose - (c.z + c.rig.length / 2);
        if (gap < best) best = gap;
      }
      return best;
    },
    laneClear(lane: number, z: number, ahead = 35, behind = 18): boolean {
      return laneClearIn(cars, lane, z, ahead, behind);
    },
    reset(): void {
      for (const c of cars) parent.remove(c.rig.root);
      cars.length = 0;
      seed();
    },
  };
  seed();
  return traffic;
}