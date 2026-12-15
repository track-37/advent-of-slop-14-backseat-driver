// HUD and the crash screen: DOM over the canvas, same styling language as the
// mic meter. The crash screen is where the driver blames you, in caps.

export interface Hud {
  set(speedMph: number, distanceMi: number, nearMisses: number, saved: number): void;
  /** Blinking turn-signal arrow for the driver's merge intent. */
  setBlink(dir: -1 | 0 | 1): void;
}

const CSS = `
#hud {
  position: fixed; top: 12px; left: 12px; z-index: 40;
  display: flex; align-items: stretch; gap: 8px;
  font: 13px/1.25 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #e8edf4; pointer-events: none; user-select: none;
}
#hud .hud-card {
  padding: 10px 14px; border-radius: 14px;
  background: rgba(8, 12, 18, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
}
#hud .hud-speed { font-size: 26px; font-weight: 800; letter-spacing: 0.01em; }
#hud .hud-speed small { font-size: 12px; font-weight: 600; opacity: 0.7; }
#hud .hud-row { opacity: 0.85; }
#hud .hud-row b { color: #ffd166; }
#hud .hud-blink {
  display: none;
  align-self: center;
  font-size: 22px;
  font-weight: 800;
  color: #ffa21f;
}
#hud .hud-blink.on { display: block; animation: hudblink 0.8s steps(2, jump-none) infinite; }
@keyframes hudblink { 50% { opacity: 0.15; } }
#hud-mute {
  pointer-events: auto; align-self: center;
  width: 38px; height: 38px; border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(8, 12, 18, 0.72); color: #e8edf4;
  font-size: 16px; cursor: pointer;
}
#crash-overlay {
  position: fixed; inset: 0; z-index: 60;
  display: flex; align-items: center; justify-content: center;
  background: radial-gradient(ellipse at 50% 45%, rgba(30, 8, 10, 0.55), rgba(8, 6, 8, 0.9));
  font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #f4e8ea;
  animation: crashfade 500ms ease;
}
@keyframes crashfade { from { opacity: 0; } to { opacity: 1; } }
#crash-overlay .cr-card {
  max-width: 460px; margin: 16px; padding: 26px 30px; text-align: center;
  border-radius: 18px; background: rgba(16, 10, 12, 0.85);
  border: 1px solid rgba(255, 255, 255, 0.12);
  backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
}
#crash-overlay h1 { margin: 0 0 4px; font-size: 34px; color: #ff5964; letter-spacing: 0.02em; }
#crash-overlay .cr-blame { margin: 0 0 14px; font-size: 19px; font-weight: 800; letter-spacing: 0.03em; }
#crash-overlay .cr-sub { margin: 0 0 18px; opacity: 0.8; }
#crash-overlay .cr-grid {
  display: grid; grid-template-columns: 1fr 1fr; gap: 8px 18px;
  margin: 0 0 18px; text-align: left; font-size: 14px;
}
#crash-overlay .cr-grid b { color: #ffd166; font-size: 17px; }
#crash-overlay .cr-best { margin: 0 0 16px; font-size: 13px; opacity: 0.75; }
#crash-overlay button {
  font: 700 16px/1 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #0b0e13; background: #ffd166; border: 0; border-radius: 999px;
  padding: 13px 24px; cursor: pointer;
}
#crash-overlay button:hover { background: #ffdd85; }
`;

let styleInjected = false;
function injectStyle(): void {
  if (styleInjected) return;
  styleInjected = true;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
}

export function buildHud(onToggleMute: () => boolean): Hud {
  injectStyle();
  const root = document.createElement('div');
  root.id = 'hud';
  root.innerHTML = `
    <div class="hud-card">
      <div class="hud-speed"><span data-speed>0</span> <small>mph</small></div>
      <div class="hud-row" data-dist>0.00 mi driven</div>
      <div class="hud-row"><b data-nm>0</b> near-misses · <b data-saved>0</b> saves</div>
    </div>
    <div class="hud-card hud-blink" data-blink>←</div>
    <button id="hud-mute" type="button" title="mute">🔊</button>
  `;
  document.body.append(root);
  const speedEl = root.querySelector<HTMLElement>('[data-speed]');
  const distEl = root.querySelector<HTMLElement>('[data-dist]');
  const nmEl = root.querySelector<HTMLElement>('[data-nm]');
  const savedEl = root.querySelector<HTMLElement>('[data-saved]');
  const blinkEl = root.querySelector<HTMLElement>('[data-blink]');
  const muteEl = root.querySelector<HTMLButtonElement>('#hud-mute');
  if (
    speedEl === null ||
    distEl === null ||
    nmEl === null ||
    savedEl === null ||
    blinkEl === null ||
    muteEl === null
  ) {
    throw new Error('hud: missing elements');
  }
  muteEl.addEventListener('click', () => {
    const muted = onToggleMute();
    muteEl.textContent = muted ? '🔇' : '🔊';
  });
  return {
    set(speedMph, distanceMi, nearMisses, saved) {
      speedEl.textContent = String(Math.round(speedMph));
      distEl.textContent = `${distanceMi.toFixed(2)} mi driven`;
      nmEl.textContent = String(nearMisses);
      savedEl.textContent = String(saved);
    },
    setBlink(dir) {
      if (dir === 0) {
        blinkEl.classList.remove('on');
        return;
      }
      blinkEl.textContent = dir === -1 ? '←' : '→';
      blinkEl.classList.add('on');
    },
  };
}

const BLAME_REAR = [
  'YOU DIDN’T YELL!',
  'I HAD THAT. I HAD THAT!',
  'EYES UP THERE, BACKSEAT!',
  'THAT WAS FOR YOUR SILENCE!',
];
const BLAME_SIDE = [
  'WHICH LANE?! WHICH LANE?!',
  'I SAW THAT COMING. YOU DIDN’T!',
  'NEXT TIME YELL BEFORE I MOVE!',
  'YOU WERE TOO BUSY BREATHING!',
];

export interface CrashStats {
  distanceMi: number;
  nearMisses: number;
  saved: number;
  yells: number;
  cause: 'rear' | 'side' | null;
  bestMi: number | null;
  newBest: boolean;
}

export function showCrash(stats: CrashStats, onRestart: () => void): void {
  injectStyle();
  hideCrash();
  const lines = stats.cause === 'side' ? BLAME_SIDE : BLAME_REAR;
  const blame = lines[Math.floor(Math.random() * lines.length)] ?? 'YOU DIDN’T YELL!';
  const sub =
    stats.cause === 'side'
      ? 'Sideswiped mid-change. The other driver is fine. Mostly.'
      : 'Into the rear of the car ahead, at speed. Airbags: deployed. Dignity: not.';
  const overlay = document.createElement('div');
  overlay.id = 'crash-overlay';
  overlay.innerHTML = `
    <div class="cr-card">
      <h1>Crashed.</h1>
      <p class="cr-blame">“${blame}”</p>
      <p class="cr-sub">${sub}</p>
      <div class="cr-grid">
        <span>Distance <b>${stats.distanceMi.toFixed(2)} mi</b></span>
        <span>Near-misses <b>${stats.nearMisses}</b></span>
        <span>Saves from your yelling <b>${stats.saved}</b></span>
        <span>Yells <b>${stats.yells}</b></span>
      </div>
      <p class="cr-best">${
        stats.newBest
          ? 'New personal best!'
          : stats.bestMi !== null
            ? `Personal best: ${stats.bestMi.toFixed(2)} mi`
            : ''
      }</p>
      <button type="button">Drive again</button>
    </div>
  `;
  document.body.append(overlay);
  const btn = overlay.querySelector<HTMLButtonElement>('button');
  if (btn === null) throw new Error('crash: missing button');
  btn.addEventListener('click', () => {
    hideCrash();
    onRestart();
  });
}

export function hideCrash(): void {
  document.querySelector('#crash-overlay')?.remove();
}