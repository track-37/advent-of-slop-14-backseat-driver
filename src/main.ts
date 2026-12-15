// Entry point: canvas, scene, mic meter, game loop, crash flow.
// The world scrolls: the car stays at the origin, traffic and environment move.

import * as THREE from 'three';
import { buildScene } from './scene';
import { buildCabin } from './interior';
import { Mic } from './mic';
import { buildMeter, statusText } from './meter';
import { buildEnvironment } from './environment';
import { createVehicles } from './vehicles';
import { createTraffic } from './traffic';
import { createDriver } from './driver';
import { createAudio } from './audio';
import { buildHud, showCrash } from './ui';

const app = document.querySelector<HTMLElement>('#app');
if (app === null) throw new Error('Missing #app in index.html');

// --- canvas -------------------------------------------------------------------

const canvas = document.createElement('canvas');
canvas.id = 'scene';
const style = document.createElement('style');
style.textContent = `
  html, body { margin: 0; height: 100%; overflow: hidden; background: #0b0e13; }
  #scene { position: fixed; inset: 0; width: 100%; height: 100%; display: block; }
  #overlay {
    position: fixed; inset: 0; z-index: 50;
    display: flex; align-items: center; justify-content: center;
    background: radial-gradient(ellipse at 50% 40%, rgba(10, 14, 22, 0.55), rgba(6, 8, 12, 0.88));
    transition: opacity 400ms ease;
    font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
    color: #e8edf4;
  }
  #overlay.gone { opacity: 0; pointer-events: none; }
  #overlay .ov-card {
    max-width: 480px; margin: 16px; padding: 28px 30px;
    border-radius: 18px;
    background: rgba(12, 16, 24, 0.82);
    border: 1px solid rgba(255, 255, 255, 0.12);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    text-align: center;
  }
  #overlay h1 { margin: 0 0 6px; font-size: 30px; letter-spacing: 0.01em; }
  #overlay .ov-sub { margin: 0 0 18px; opacity: 0.85; }
  #overlay .ov-sub b { color: #ffd166; }
  #start-btn {
    font: 700 17px/1 system-ui, -apple-system, "Segoe UI", sans-serif;
    color: #0b0e13; background: #ffd166;
    border: 0; border-radius: 999px; padding: 14px 26px; cursor: pointer;
    transition: transform 120ms ease, background 120ms ease;
  }
  #start-btn:hover { transform: scale(1.04); background: #ffdd85; }
  #overlay .ov-note { margin: 14px 0 0; font-size: 12.5px; opacity: 0.6; }
`;
document.head.append(style);
app.append(canvas);

const scene = buildScene(canvas);
const cabin = buildCabin();
scene.carGroup.add(cabin.root);
const mic = new Mic();
const meter = buildMeter();
const audio = createAudio();
const hud = buildHud(() => {
  audio.toggleMute();
  return audio.muted;
});

// --- world ---------------------------------------------------------------------

const worldGroup = new THREE.Group();
scene.scene.add(worldGroup);
const environment = buildEnvironment(scene.renderer.capabilities.getMaxAnisotropy());
scene.scene.add(environment.root);
const traffic = createTraffic(createVehicles(), worldGroup);
const driver = createDriver();

// --- sizing: derive from the canvas box, not 100vh (mobile lesson) ------------

function resize(): void {
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  scene.resize(w, h);
}
const ro = new ResizeObserver(resize);
ro.observe(canvas);
window.addEventListener('resize', resize);
window.visualViewport?.addEventListener('resize', resize);
resize();

// --- start overlay --------------------------------------------------------------

const overlay = document.createElement('div');
overlay.id = 'overlay';
overlay.innerHTML = `
  <div class="ov-card">
    <h1>Backseat driver</h1>
    <p class="ov-sub">
      Up front, someone is driving like they're late. You have exactly one
      control: <b>your voice</b>. Yell to keep him safe — one crash ends the run.
    </p>
    <button id="start-btn" type="button">Start the engine 🔊</button>
    <p class="ov-note">
      Needs microphone access. Loudness is measured in your browser and nothing
      is recorded or sent anywhere. Best with the device turned sideways.
    </p>
  </div>
`;
document.body.append(overlay);

let phase: 'menu' | 'driving' | 'crashed' = 'menu';
let crashedAt = 0;
let shake = 0;
let lean = 0;
let lastScreech = 0;
let lastBlinkTick = 0;
let acked = false;
let bestMi = Number(localStorage.getItem('backseat-best') ?? '0');

const startBtnEl = overlay.querySelector<HTMLButtonElement>('#start-btn');
if (startBtnEl === null) throw new Error('overlay: missing start button');
// TS7 does not carry narrowing of a const into closures; alias it.
const startBtn: HTMLButtonElement = startBtnEl;

function micFailureMessage(): string {
  switch (mic.lastError) {
    case 'NotAllowedError':
      return 'The browser is blocking the mic for this site. Click the mic or lock icon in the address bar, set microphone to Allow, then press Try again — no reload needed.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No microphone was found on this device.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'The microphone is being used by another app. Close it, then press Try again.';
    case 'SecurityError':
      return 'The browser only allows the microphone on secure (https) pages.';
    default:
      return mic.lastError === null
        ? 'The mic did not start.'
        : `The mic did not start (${mic.lastError}).`;
  }
}

function tryStart(): void {
  audio.init();
  void mic.start().then(() => {
    if (mic.status === 'denied' || mic.status === 'unsupported') {
      const note = overlay.querySelector<HTMLElement>('.ov-note');
      if (note !== null) note.textContent = micFailureMessage();
      startBtn.textContent = 'Try again 🔁';
      return;
    }
    overlay.classList.add('gone');
    phase = 'driving';
  });
}
startBtn.addEventListener('click', tryStart);

// --- frame loop -------------------------------------------------------------------

const camBase = scene.camera.position.clone();
let prev = performance.now();

function frame(now: number): void {
  const dt = Math.min(0.05, (now - prev) / 1000);
  prev = now;

  // A thrown frame must never kill the rAF loop: surface it and keep driving.
  try {
    mic.update();
    meter.set(mic);
    meter.setStatus(statusText(mic.status));

    if (phase === 'driving') {
      const wasYell = mic.yell;
      driver.update(dt, mic.level, mic.yell, traffic);
      traffic.update(dt, driver.state.speed);
      environment.update(dt, driver.state.speed);
      cabin.update(dt, {
        steer: driver.state.steer,
        speed: driver.state.speed,
        composure: driver.state.composure,
        yell: mic.level,
        brake: driver.state.brake,
      });
      audio.set(driver.state.speed, driver.state.steer, driver.state.brake);
      if (mic.yell && !wasYell) {
        lean = 1;
        if (!acked) {
          acked = true;
          audio.yellAck();
        }
      }
      // Tyre screech on hard lateral moves, rate-limited.
      if (Math.abs(driver.state.steer) > 0.8 && now - lastScreech > 900) {
        lastScreech = now;
        audio.screech(Math.min(1, Math.abs(driver.state.steer)));
      }
      if (driver.state.crashed) {
        phase = 'crashed';
        crashedAt = now;
        shake = 1;
        audio.crash();
      }
      hud.set(
        driver.state.speed / 0.44704,
        driver.state.distance / 1609.34,
        driver.state.nearMisses,
        driver.state.saved,
      );
    } else if (phase === 'crashed') {
      // The world keeps creeping to a stop while the dust settles.
      const slow = Math.max(0, 1 - (now - crashedAt) / 1500);
      traffic.update(dt, driver.state.speed * slow * 0.3);
      environment.update(dt, driver.state.speed * slow * 0.3);
      cabin.update(dt, {
        steer: 0,
        speed: driver.state.speed * slow * 0.3,
        composure: 0,
        yell: 0,
        brake: true,
      });
      audio.set(driver.state.speed * slow * 0.3, 0, true);
      if (now - crashedAt > 1400) {
        phase = 'menu';
        const mi = driver.state.distance / 1609.34;
        const newBest = mi > bestMi;
        if (newBest) {
          bestMi = mi;
          localStorage.setItem('backseat-best', String(mi));
        }
        showCrash(
          {
            distanceMi: mi,
            nearMisses: driver.state.nearMisses,
            saved: driver.state.saved,
            yells: driver.state.yells,
            cause: driver.state.crashCause,
            bestMi: newBest ? null : bestMi,
            newBest,
          },
          () => {
            traffic.reset();
            driver.reset();
            acked = false;
            phase = 'driving';
          },
        );
      }
    }

    // Render the simulated lane. Collisions already use driver.state.x; without
    // moving the car (and the camera inside it) the view and the sim disagree,
    // and traffic drives straight through the car you can see in front of you.
    scene.carGroup.position.x = driver.state.x;
    const blink = phase === 'driving' ? driver.state.blink : 0;
    hud.setBlink(blink);
    if (blink !== 0 && now - lastBlinkTick > 800) {
      lastBlinkTick = now;
      audio.blinkerTick();
    }

    // Camera: crash shake, idle sway with speed vibration, lean-in on a yell.
    shake = Math.max(0, shake - dt * 0.8);
    lean *= Math.exp(-dt * 3);
    const st = now / 1000;
    const vib = phase === 'driving' ? Math.min(1, driver.state.speed / 35) : 0;
    const sx = Math.sin(st * 1.7) * 0.004 + Math.sin(st * 9.3) * 0.0016 * vib;
    const sy = Math.sin(st * 2.3) * 0.003 + Math.sin(st * 11.7) * 0.0013 * vib;
    if (shake > 0) {
      const s = shake * shake * 0.12;
      scene.camera.position.set(
        camBase.x + (Math.random() - 0.5) * s,
        camBase.y + (Math.random() - 0.5) * s,
        camBase.z + (Math.random() - 0.5) * s,
      );
    } else {
      scene.camera.position.set(camBase.x + sx, camBase.y + sy, camBase.z - lean * 0.05);
    }

    scene.render();
  } catch (err) {
    window.lastFrameError = err instanceof Error ? (err.stack ?? err.message) : String(err);
    console.error(err);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// --- debug handle for headless tests ----------------------------------------------

declare global {
  interface Window {
    /** Set when a frame throws; the loop survives and surfaces the stack. */
    lastFrameError?: string;
    backseat?: {
      mic: Mic;
      scene: ReturnType<typeof buildScene>;
      driver: ReturnType<typeof createDriver>;
      traffic: ReturnType<typeof createTraffic>;
      phase: () => 'menu' | 'driving' | 'crashed';
    };
  }
}
window.backseat = {
  mic,
  scene,
  driver,
  traffic,
  phase: () => phase,
};