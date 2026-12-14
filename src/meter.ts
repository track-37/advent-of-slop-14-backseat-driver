// The mic-level meter pinned to the bottom of the page: live loudness bar,
// threshold tick, and a YELL lamp. Pure DOM over the canvas, pointer-transparent
// so it never eats a click meant for the game.

import type { Mic, MicStatus } from './mic';

const CSS = `
#mic-meter {
  position: fixed;
  left: 50%;
  bottom: max(10px, env(safe-area-inset-bottom, 0px));
  transform: translateX(-50%);
  width: min(560px, calc(100vw - 24px));
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 14px;
  border-radius: 999px;
  background: rgba(8, 12, 18, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: #e8edf4;
  font: 13px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  pointer-events: none;
  user-select: none;
  z-index: 40;
}
#mic-meter .mic-status {
  flex: 0 0 auto;
  max-width: 46%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: 0.85;
}
#mic-meter .mic-track {
  position: relative;
  flex: 1 1 auto;
  height: 10px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.12);
  overflow: hidden;
}
#mic-meter .mic-fill {
  position: absolute;
  inset: 0 auto 0 0;
  width: 0%;
  border-radius: 999px;
  background: #35d07f;
  transition: width 40ms linear, background-color 120ms linear;
}
#mic-meter .mic-tick {
  position: absolute;
  top: -2px;
  bottom: -2px;
  width: 2px;
  border-radius: 1px;
  background: rgba(255, 255, 255, 0.85);
  left: 0%;
  display: none;
}
#mic-meter .mic-yell {
  flex: 0 0 auto;
  font-weight: 800;
  letter-spacing: 0.06em;
  color: rgba(255, 255, 255, 0.28);
  transition: color 60ms linear, text-shadow 60ms linear;
}
#mic-meter .mic-yell.on {
  color: #ff5964;
  text-shadow: 0 0 12px rgba(255, 89, 100, 0.9);
}
`;

export interface Meter {
  /** Push the current mic state into the DOM. */
  set(mic: Mic): void;
  /** Set the status line (calibrating / running / denied / …). */
  setStatus(text: string): void;
}

export function buildMeter(): Meter {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);

  const root = document.createElement('div');
  root.id = 'mic-meter';
  root.innerHTML = `
    <span class="mic-status">mic off</span>
    <span class="mic-track">
      <span class="mic-fill"></span>
      <span class="mic-tick"></span>
    </span>
    <span class="mic-yell">YELL</span>
  `;
  document.body.append(root);

  const statusEl = root.querySelector<HTMLElement>('.mic-status');
  const fillEl = root.querySelector<HTMLElement>('.mic-fill');
  const tickEl = root.querySelector<HTMLElement>('.mic-tick');
  const yellEl = root.querySelector<HTMLElement>('.mic-yell');
  if (statusEl === null || fillEl === null || tickEl === null || yellEl === null) {
    throw new Error('meter: missing elements');
  }

  let lastStatus = '';
  return {
    set(mic: Mic): void {
      const pct = Math.round(mic.level * 100);
      fillEl.style.width = `${pct}%`;
      fillEl.style.backgroundColor =
        mic.level > 0.75 ? '#ff5964' : mic.level > 0.45 ? '#ffd166' : '#35d07f';
      if (mic.status === 'running' || mic.status === 'calibrating') {
        tickEl.style.display = 'block';
        tickEl.style.left = `${Math.round(mic.thresholdPct * 100)}%`;
      } else {
        tickEl.style.display = 'none';
      }
      yellEl.classList.toggle('on', mic.yell);
    },
    setStatus(text: string): void {
      if (text === lastStatus) return;
      lastStatus = text;
      statusEl.textContent = text;
    },
  };
}

export function statusText(status: MicStatus): string {
  switch (status) {
    case 'off':
      return 'mic off';
    case 'requesting':
      return 'asking for the mic…';
    case 'calibrating':
      return 'calibrating — stay quiet…';
    case 'running':
      return 'mic on — yell to drive safely';
    case 'denied':
      return 'mic blocked — allow microphone access';
    case 'unsupported':
      return 'no microphone support in this browser';
  }
}