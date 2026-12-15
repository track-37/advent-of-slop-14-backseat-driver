// The driver up front. He drives the way people drive when nobody is watching:
// fast, weaving, tailgating. The player's yell feeds his composure — fast
// attack, slow decay — and composure is what stands between a near-miss and a
// crash. Yell in time and he brakes or swerves; stay quiet and he doesn't.

import { LANES } from './contracts';
import type { Traffic, TrafficCar } from './traffic';

const MPS_PER_MPH = 0.44704;
const OVER_TAKE = 10 * MPS_PER_MPH; // he runs 10 mph over the pack, always
const PLAYER_LEN = 4.6;
const PLAYER_W = 1.85;
const NOSE = -2.4;
const TAIL = 2.2;

export type CrashCause = 'rear' | 'side';

export interface DriverState {
  speed: number; // m/s
  lane: number; // settled lane index
  x: number;
  steer: number; // -1..1 for the cabin
  brake: boolean;
  composure: number; // 0 reckless .. 1 calm
  distance: number; // metres driven
  nearMisses: number;
  saved: number; // threats he dodged because you yelled
  yells: number;
  crashed: boolean;
  crashCause: CrashCause | null;
}

export interface Driver {
  state: DriverState;
  reset(): void;
  update(dt: number, micLevel: number, yell: boolean, traffic: Traffic): void;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

export function createDriver(): Driver {
  const state: DriverState = {
    speed: 30,
    lane: 1,
    x: 0,
    steer: 0,
    brake: false,
    composure: 0,
    distance: 0,
    nearMisses: 0,
    saved: 0,
    yells: 0,
    crashed: false,
    crashCause: null,
  };

  let t = 0;
  let laneFrom = 1;
  let laneT = 1;
  let laneDur = 1;
  let think = 3;
  let lastYell = -10;
  let prevYell = false;
  let reactCooldown = 0;
  let brakeHold = 0;
  let surge = 0;
  let surgeT = 4;
  let panicT = 0;
  const seed = Math.random() * 100;

  function startChange(to: number, dur: number): void {
    laneFrom = state.lane;
    state.lane = to;
    laneT = 0;
    laneDur = dur;
  }

  function nearestAhead(traffic: Traffic): { car: TrafficCar; gap: number; ttc: number } | null {
    let best: { car: TrafficCar; gap: number; ttc: number } | null = null;
    for (const c of traffic.cars) {
      if (c.lane !== state.lane) continue;
      if (c.z > NOSE) continue;
      const gap = NOSE - (c.z + c.rig.length / 2);
      const closing = Math.max(0.5, state.speed - c.speed);
      const ttc = gap / closing;
      if (best === null || ttc < best.ttc) best = { car: c, gap, ttc };
    }
    return best;
  }

  const driver: Driver = {
    state,
    reset(): void {
      state.speed = 30;
      state.lane = 1;
      state.x = 0;
      state.steer = 0;
      state.brake = false;
      state.composure = 0;
      state.distance = 0;
      state.nearMisses = 0;
      state.saved = 0;
      state.yells = 0;
      state.crashed = false;
      state.crashCause = null;
      t = 0;
      laneFrom = 1;
      laneT = 1;
      laneDur = 1;
      think = 3;
      lastYell = -10;
      prevYell = false;
      reactCooldown = 0;
      brakeHold = 0;
      surge = 0;
      surgeT = 4;
      panicT = 0;
    },
    update(dt: number, micLevel: number, yell: boolean, traffic: Traffic): void {
      t += dt;
      if (state.crashed) return;

      // --- composure: the yell is the throttle, silence is the decay ---------
      const k = micLevel > state.composure ? 2.4 : 0.3;
      state.composure += (micLevel - state.composure) * (1 - Math.exp(-k * dt));
      if (yell && !prevYell) state.yells += 1;
      prevYell = yell;
      if (yell) lastYell = t;
      const yellRecent = t - lastYell < 0.6;

      // --- speed: 10 over the pack, with reckless surges when unwatched ------
      const base = traffic.cruise + OVER_TAKE;
      const wild = 1 - state.composure;
      const wobble =
        wild * 1.6 * Math.sin(t * 0.9 + seed) + wild * 1.1 * Math.sin(t * 2.3 + seed * 2);
      let target = base + wobble;

      // Reckless surges: he pulls out to overtake, then the slam decides
      // whether he brakes (if you yelled in time) or keeps closing (crash).
      if (state.composure < 0.5) {
        surgeT -= dt;
        if (surgeT <= 0) {
          const ahead0 = nearestAhead(traffic);
          if (ahead0 === null || ahead0.gap > 24) {
            surge = 2.5 + Math.random() * 1.5;
            surgeT = lerp(3.5, 10, state.composure) + Math.random() * 3;
          } else {
            surgeT = 1.0;
          }
        }
      }
      if (surge > 0) {
        surge -= dt;
        target += 9;
        if (surge <= 0) panicT = 2.5; // the slam: does he, or doesn't he?
      }

      const ahead = nearestAhead(traffic);
      // He runs 10 over the pack; following only overrides when genuinely
      // close, so the calm cruise is still the calm cruise.
      const matchGap = lerp(6, 20, state.composure);
      state.brake = false;
      if (ahead !== null) {
        if (ahead.gap < matchGap * 0.5) {
          target = Math.min(target, ahead.car.speed - 3);
          state.brake = true;
        } else if (ahead.gap < matchGap && surge <= 0) {
          target = Math.min(target, ahead.car.speed + 1);
        }
      }
      if (brakeHold > 0) {
        brakeHold -= dt;
        target = Math.min(target, state.speed * 0.55);
        state.brake = true;
      }

      const accel = state.brake ? -7 : 3.2;
      state.speed += Math.sign(target - state.speed) *
        Math.min(Math.abs(target - state.speed), Math.abs(accel) * dt);

      // --- lane changes: constant when reckless, rare and deliberate when calm
      if (laneT < 1) {
        laneT = Math.min(1, laneT + dt / laneDur);
        const from = LANES[laneFrom] ?? 0;
        const to = LANES[state.lane] ?? 0;
        const px = state.x;
        state.x = lerp(from, to, smooth(laneT));
        const lateral = (state.x - px) / Math.max(dt, 1e-4);
        state.steer = Math.max(-1, Math.min(1, lateral / 3));
      } else {
        state.steer = wild * 0.12 * Math.sin(t * 1.7 + seed);
        think -= dt;
        if (think <= 0) {
          think = lerp(2.5, 9, state.composure) + Math.random() * 3;
          const wantsChange = state.composure < 0.5 ? Math.random() < wild : Math.random() < 0.08;
          if (wantsChange) {
            const options = [state.lane - 1, state.lane + 1].filter((l) => l >= 0 && l < LANES.length);
            let bestLane = -1;
            let bestGap = -1;
            for (const l of options) {
              const g = traffic.gapAhead(l);
              if (g > bestGap) {
                bestGap = g;
                bestLane = l;
              }
            }
            // Reckless he cuts in with gaps a sane driver would never take;
            // calm he waits for a real opening.
            const reckless = state.composure < 0.5;
            if (
              bestLane >= 0 &&
              bestGap > (reckless ? 12 : 25) &&
              traffic.laneClear(bestLane, 0, reckless ? 20 : 35, reckless ? 10 : 18)
            ) {
              startChange(bestLane, reckless ? 1.2 : 1.6);
            }
          }
        }
      }

      // --- threats: the slam and the cut, dodged only if you yelled in time ---
      reactCooldown -= dt;
      const canReact = yellRecent || state.composure > 0.55;
      const react = (): void => {
        const options = [state.lane - 1, state.lane + 1].filter((l) => l >= 0 && l < LANES.length);
        for (const l of options) {
          if (traffic.laneClear(l, 0) && traffic.gapAhead(l) > 20) {
            startChange(l, 0.9);
            return;
          }
        }
        brakeHold = 0.8;
      };
      if (panicT > 0) {
        panicT -= dt;
        if (canReact && reactCooldown <= 0) {
          reactCooldown = 1.2;
          panicT = 0;
          state.saved += 1;
          react();
        }
      }
      if (ahead !== null && ahead.ttc < 1.5 && reactCooldown <= 0 && panicT <= 0 && canReact) {
        reactCooldown = 1.2;
        state.saved += 1;
        react();
      }
      // Without a reaction the surge keeps closing and the crash is earned.

      // --- collisions and near-misses ----------------------------------------
      for (const c of traffic.cars) {
        const lat = Math.abs(c.x - state.x);
        const overlapsZ = c.z + c.rig.length / 2 > NOSE && c.z - c.rig.length / 2 < TAIL;
        const overlapsX = lat < ((c.rig.width + PLAYER_W) / 2) * 0.9;
        if (overlapsZ && overlapsX) {
          state.crashed = true;
          state.crashCause = lat > 0.9 ? 'side' : 'rear';
          return;
        }
        // Near-miss: passed us laterally close by without touching.
        if (!c.scoredNearMiss && c.z - c.rig.length / 2 > TAIL && lat < 1.5) {
          c.scoredNearMiss = true;
          state.nearMisses += 1;
        }
      }

      state.distance += state.speed * dt;
    },
  };
  return driver;
}