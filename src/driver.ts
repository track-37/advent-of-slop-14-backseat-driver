// The driver up front. He behaves like every other car on the freeway —
// follows the leader, merges when stuck, drifts to his lane — except his
// target speed ramps up and up while nobody is watching, and a yell slams it
// back to 55 mph and cancels whatever merge he was trying. Composure (the
// smoothed mic level) still buys following distance and calms the cut-ins,
// and a yell in time is still the only thing that answers a 1.5-second
// threat.

import { LANES } from './contracts';
import { leaderGap, roomInLane, type Traffic, type TrafficCar } from './traffic';

const MPH = 0.44704;
const DEFAULT_SPEED = 55 * MPH;
const RAMP_PER_SEC = 1.5 * MPH; // unbounded: speed climbs until you yell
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
  /** -1 left blinker, +1 right, 0 none: his merge intent. */
  blink: -1 | 0 | 1;
  distance: number; // metres driven
  nearMisses: number;
  saved: number; // threats he dodged because you yelled
  yells: number;
  crashed: boolean;
  crashCause: CrashCause | null;
}

export interface Driver {
  state: DriverState;
  /** Ring buffer of behavioural events, for headless diagnosis. */
  events: string[];
  /** Closure internals, for headless diagnosis. */
  debug(): { laneT: number; laneFrom: number; laneDur: number; stuckT: number; ramp: number; t: number };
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
    speed: DEFAULT_SPEED,
    lane: 1,
    x: 0,
    steer: 0,
    brake: false,
    composure: 0,
    blink: 0,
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
  let stuckT = 0;
  let ramp = 0;
  let lastYell = -10;
  let prevYell = false;
  let yellMs = 0;
  let reactCooldown = 0;
  let brakeHold = 0;
  const seed = Math.random() * 100;

  function startChange(to: number, dur: number): void {
    laneFrom = state.lane;
    state.lane = to;
    laneT = 0;
    laneDur = dur;
    log(`start ${laneFrom}->${to} dur${dur}`);
    const dir = Math.sign((LANES[to] ?? 0) - (LANES[laneFrom] ?? 0));
    state.blink = dir === -1 ? -1 : dir === 1 ? 1 : 0;
  }

  /** A yell cancels the merge in progress: mirror the progress back out. */
  function cancelMerge(): void {
    if (laneT >= 1) return;
    log('cancelMerge');
    const f = laneFrom;
    laneFrom = state.lane;
    state.lane = f;
    laneT = 1 - laneT;
    state.blink = 0;
  }

  function react(traffic: Traffic): void {
    const options = [state.lane - 1, state.lane + 1].filter((l) => l >= 0 && l < LANES.length);
    for (const l of options) {
      if (traffic.laneClear(l, 0) && traffic.gapAhead(l) > 20) {
        log(`react swerve ->${l}`);
        startChange(l, 0.9);
        return;
      }
    }
    log('react brake');
    brakeHold = 0.8;
  }

  function log(ev: string): void {
    driver.events.push(`${t.toFixed(1)} ${ev}`);
    if (driver.events.length > 240) driver.events.shift();
  }

  const driver: Driver = {
    state,
    events: [],
    debug(): { laneT: number; laneFrom: number; laneDur: number; stuckT: number; ramp: number; t: number } {
      return { laneT, laneFrom, laneDur, stuckT, ramp, t };
    },
    reset(): void {
      state.speed = DEFAULT_SPEED;
      state.lane = 1;
      state.x = 0;
      state.steer = 0;
      state.brake = false;
      state.composure = 0;
      state.blink = 0;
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
      stuckT = 0;
      ramp = 0;
      lastYell = -10;
      prevYell = false;
      yellMs = 0;
      reactCooldown = 0;
      brakeHold = 0;
    },
    update(dt: number, micLevel: number, yell: boolean, traffic: Traffic): void {
      t += dt;
      if (state.crashed) return;

      // --- composure: the yell is the throttle, silence is the decay ---------
      const k = micLevel > state.composure ? 2.4 : 0.3;
      state.composure += (micLevel - state.composure) * (1 - Math.exp(-k * dt));
      // A yell must be sustained ~120 ms to count. The blinker tick and single
      // noise spikes are blips: if they reset the ramp and cancelled merges,
      // the game would cancel its own merge through the speakers into the mic.
      if (yell) yellMs += dt * 1000;
      else yellMs = 0;
      const confirmed = yellMs >= 120;
      if (confirmed && !prevYell) {
        state.yells += 1;
        // A yell slams the ramp back to 55 and cancels his merge.
        log('yell-edge rampReset');
        ramp = 0;
        cancelMerge();
      }
      prevYell = confirmed;
      if (confirmed) lastYell = t;
      const yellRecent = t - lastYell < 0.6;

      // --- speed: 55 mph to start, then climbing while silent until you yell --
      // Sustained yelling pins the speed at 55; only silence lets it climb.
      if (!yell) ramp += dt * RAMP_PER_SEC;
      const wild = 1 - state.composure;
      const wobble = wild * 1.2 * Math.sin(t * 0.9 + seed) + wild * 0.8 * Math.sin(t * 2.3 + seed * 2);
      let target = DEFAULT_SPEED + ramp + wobble;

      // --- follow the leader, merge when stuck, like everyone else -----------
      const leader = leaderGap(traffic.cars, state.lane, NOSE);
      const matchGap = lerp(6, 20, state.composure);
      state.brake = false;
      if (leader !== null) {
        if (leader.gap < matchGap * 0.5) {
          target = Math.min(target, leader.car.speed - 3);
          state.brake = true;
        } else if (leader.gap < matchGap) {
          target = Math.min(target, leader.car.speed + 1);
        }
        if (leader.gap < 18 && state.speed < leader.car.speed - 2) stuckT += dt;
        else stuckT = Math.max(0, stuckT - dt * 2);
      } else {
        stuckT = Math.max(0, stuckT - dt * 2);
      }
      if (brakeHold > 0) {
        brakeHold -= dt;
        target = Math.min(target, state.speed * 0.55);
        state.brake = true;
      }

      // Integrate toward the target: gentle accel, hard brake.
      const accel = state.brake ? -7 : 3.2;
      state.speed +=
        Math.sign(target - state.speed) * Math.min(Math.abs(target - state.speed), Math.abs(accel) * dt);

      if (laneT < 1) {
        laneT = Math.min(1, laneT + dt / laneDur);
        const from = LANES[laneFrom] ?? 0;
        const to = LANES[state.lane] ?? 0;
        const px = state.x;
        state.x = lerp(from, to, smooth(laneT));
        const lateral = (state.x - px) / Math.max(dt, 1e-4);
        state.steer = Math.max(-1, Math.min(1, lateral / 3));
        if (laneT >= 1) state.blink = 0;
      } else {
        state.steer = wild * 0.12 * Math.sin(t * 1.7 + seed);
        // Merging when stuck, exactly like traffic.
        if (stuckT > 1.5) {
          stuckT = 0;
          const options = [state.lane - 1, state.lane + 1].filter((l) => l >= 0 && l < LANES.length);
          let best = -1;
          let bestRoom = 22;
          for (const l of options) {
            if (!traffic.laneClear(l, 0)) continue;
            const room = roomInLane(traffic.cars, l, NOSE);
            if (room > bestRoom) {
              bestRoom = room;
              best = l;
            }
          }
          if (best >= 0) {
            log(`merge->${best}`);
            startChange(best, 1.4);
          }
        } else {
          // Reckless cut-ins when unwatched; calm waits for real openings.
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
              const reckless = state.composure < 0.5;
              if (
                bestLane >= 0 &&
                bestGap > (reckless ? 12 : 25) &&
                traffic.laneClear(bestLane, 0, reckless ? 20 : 35, reckless ? 10 : 18)
              ) {
                log(`cutin->${bestLane}`);
                startChange(bestLane, reckless ? 1.2 : 1.6);
              }
            }
          }
        }
      }

      // --- threats: a 1.5 s collision is dodged only if you yelled in time ---
      reactCooldown -= dt;
      const canReact = yellRecent || state.composure > 0.55;
      if (leader !== null) {
        const closing = Math.max(0.5, state.speed - leader.car.speed);
        const ttc = leader.gap / closing;
        if (ttc < 1.5 && reactCooldown <= 0 && canReact) {
          reactCooldown = 1.2;
          state.saved += 1;
          react(traffic);
        }
      }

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

// TrafficCar is re-exported for consumers that want the type without
// importing the whole traffic module.
export type { TrafficCar };