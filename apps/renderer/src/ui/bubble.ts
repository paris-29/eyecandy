// A small speech bubble that follows her head: "…" while she thinks, a short
// line of what she says, or a "!" when she needs you.

export function createBubble(root: HTMLElement) {
  const el = document.createElement('div');
  el.className = 'bubble';
  el.hidden = true;
  root.appendChild(el);
  let hideAt = 0;
  let mode: 'none' | 'think' | 'say' | 'alert' = 'none';

  const show = (html: string, cls: string, seconds: number) => {
    el.className = `bubble ${cls}`;
    el.innerHTML = html;
    el.hidden = false;
    hideAt = seconds > 0 ? performance.now() / 1000 + seconds : Infinity;
  };

  return {
    /** Places the bubble's tail at (x, y) in window px (above her head). */
    anchor(x: number, y: number) {
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      if (!el.hidden && performance.now() / 1000 > hideAt) {
        el.hidden = true;
        mode = 'none';
      }
    },
    think() {
      if (mode === 'think') return;
      mode = 'think';
      show('<span class="dots"><i></i><i></i><i></i></span>', 'think', 0);
    },
    say(text: string) {
      mode = 'say';
      const first = text.replace(/\s+/g, ' ').trim();
      const short = first.length > 110 ? first.slice(0, 107).trimEnd() + '…' : first;
      const span = document.createElement('span');
      span.textContent = short;
      show('', 'say', Math.min(9, 3 + short.length / 18));
      el.appendChild(span);
    },
    /** "Listening…" while the mic waits for what you say. */
    listen() {
      mode = 'say';
      const span = document.createElement('span');
      span.textContent = 'Listening…';
      show('', 'say listen', 9);
      el.appendChild(span);
    },
    alert(text = '!') {
      mode = 'alert';
      const span = document.createElement('span');
      span.textContent = text;
      show('', 'alert', 4);
      el.appendChild(span);
    },
    clear() {
      mode = 'none';
      el.hidden = true;
    },
    get mode() {
      return mode;
    },
  };
}
