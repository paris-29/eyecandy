import { invoke } from '@tauri-apps/api/core';
import { inTauri } from '../bridge';

/** FPS + GPU readout, shown when "Show FPS" is on in settings. */
export function createFpsMeter() {
  const el = document.createElement('div');
  el.className = 'debug-fps';
  el.hidden = true;
  document.body.appendChild(el);
  // WebKit masks the WebGL renderer string, so ask the shell which GPU it picked.
  let gpu = '';
  if (inTauri) {
    invoke<{ label: string }>('gpu_info').then((g) => (gpu = g.label), () => {});
  }
  let frames = 0;
  let since = performance.now();
  return {
    setVisible(v: boolean) {
      el.hidden = !v;
    },
    tick(now: number) {
      if (el.hidden) return;
      frames++;
      if (now - since >= 500) {
        el.textContent = `${Math.round((frames * 1000) / (now - since))} fps${gpu ? ` · ${gpu}` : ''}`;
        frames = 0;
        since = now;
      }
    },
  };
}
