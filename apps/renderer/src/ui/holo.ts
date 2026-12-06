// The holographic display in coding mode: conversation log, tool activity,
// permission cards and the input line. Pure DOM; talks to the app through hooks.
import type { AgentState, ToUi } from '@eyecandy/protocol';

export interface HoloHooks {
  send(text: string): void;
  interrupt(): void;
  reset(): void;
  close(): void;
  answer(id: string, decision: 'once' | 'session' | 'deny'): void;
  /** The user is typing (she glances at the panel). */
  typing(): void;
}

const STATUS: Record<AgentState, string> = {
  starting: 'Starting…',
  idle: 'Ready',
  thinking: 'Thinking…',
  working: 'Working',
  waiting: 'Needs you',
  error: 'Error',
  stopped: 'Offline',
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Small, safe Markdown subset: code fences, inline code, bold, bullet lines. */
function md(text: string): string {
  const parts = text.split(/```(\w*)\n?([\s\S]*?)```/g);
  let html = '';
  for (let i = 0; i < parts.length; i++) {
    if (i % 3 === 0) {
      html += esc(parts[i])
        .replace(/`([^`\n]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
        .replace(/^[-*] (.*)$/gm, '<span class="li">$1</span>')
        .replace(/\n/g, '<br>');
    } else if (i % 3 === 2) {
      html += `<pre>${esc(parts[i].replace(/\n$/, ''))}</pre>`;
    }
  }
  return html;
}

export function createHolo(root: HTMLElement, hooks: HoloHooks) {
  const el = document.createElement('section');
  el.className = 'holo';
  el.hidden = true;
  el.innerHTML = `
    <header class="holo-head">
      <span class="holo-dot"></span>
      <div class="holo-title"><b class="holo-name"></b><span class="holo-cwd"></span></div>
      <span class="holo-status"></span>
      <button class="holo-btn holo-stop" title="Stop (Esc)">Stop</button>
      <button class="holo-btn holo-new" title="Start a new conversation">New</button>
      <button class="holo-btn holo-min" title="Hide the chat (she keeps working)">–</button>
      <button class="holo-btn holo-close" title="Leave coding mode">✕</button>
    </header>
    <div class="holo-log" role="log" aria-live="polite"></div>
    <form class="holo-input">
      <span class="holo-prompt">›</span>
      <textarea rows="1" spellcheck="false" aria-label="Message"></textarea>
      <button class="holo-btn holo-send" type="submit">Send</button>
    </form>`;
  root.appendChild(el);
  // Collapsed form: a small tab that brings the chat back.
  const tab = document.createElement('button');
  tab.className = 'holo-tab';
  tab.hidden = true;
  tab.innerHTML = '<span class="holo-dot"></span><span>Chat</span>';
  root.appendChild(tab);
  let collapsed = false;
  const setCollapsed = (c: boolean) => {
    collapsed = c;
    el.classList.toggle('collapsed', c);
    tab.hidden = !c || el.hidden;
    if (!c) setTimeout(() => input.focus(), 50);
  };
  tab.addEventListener('click', () => setCollapsed(false));

  const $ = <T extends HTMLElement>(s: string) => el.querySelector(s) as T;
  const log = $<HTMLDivElement>('.holo-log');
  const input = $<HTMLTextAreaElement>('textarea');
  const status = $<HTMLSpanElement>('.holo-status');
  const stopBtn = $<HTMLButtonElement>('.holo-stop');
  const streams = new Map<string, HTMLElement>();
  const tools = new Map<string, HTMLElement>();
  let state: AgentState = 'stopped';

  const scroll = () => (log.scrollTop = log.scrollHeight);
  const add = (cls: string, html: string) => {
    const d = document.createElement('div');
    d.className = `holo-line ${cls}`;
    d.innerHTML = html;
    log.appendChild(d);
    scroll();
    return d;
  };
  const setState = (s: AgentState, detail?: string) => {
    state = s;
    status.textContent = detail && s === 'working' ? `${STATUS[s]}: ${detail.replace(/^mcp__\w+__/, '')}` : STATUS[s];
    el.dataset.state = s;
    stopBtn.hidden = !(s === 'thinking' || s === 'working' || s === 'waiting');
  };
  setState('stopped');

  const submit = () => {
    const text = input.value.trim();
    if (!text) return;
    add('user', esc(text).replace(/\n/g, '<br>'));
    input.value = '';
    input.style.height = '';
    hooks.send(text);
  };
  $<HTMLFormElement>('form').addEventListener('submit', (e) => {
    e.preventDefault();
    submit();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape') {
      hooks.interrupt();
    }
  });
  input.addEventListener('input', () => {
    input.style.height = '';
    input.style.height = `${Math.min(input.scrollHeight, 96)}px`;
    hooks.typing();
  });
  stopBtn.addEventListener('click', () => hooks.interrupt());
  $<HTMLButtonElement>('.holo-new').addEventListener('click', () => {
    log.replaceChildren();
    streams.clear();
    tools.clear();
    add('system', 'New conversation.');
    hooks.reset();
  });
  $<HTMLButtonElement>('.holo-close').addEventListener('click', () => hooks.close());
  $<HTMLButtonElement>('.holo-min').addEventListener('click', () => setCollapsed(true));

  const handle = (m: ToUi) => {
    switch (m.type) {
      case 'status':
        setState(m.state, m.detail);
        tab.dataset.state = m.state;
        if (m.state === 'error' && m.detail) add('error', esc(m.detail));
        break;
      case 'text': {
        let s = streams.get(m.turn);
        if (!s) {
          s = add('assistant streaming', '');
          streams.set(m.turn, s);
        }
        s.textContent += m.delta;
        scroll();
        break;
      }
      case 'reply': {
        const s = streams.get(m.turn) ?? add('assistant', '');
        s.classList.remove('streaming');
        s.innerHTML = md(m.text);
        streams.set(m.turn, s);
        scroll();
        break;
      }
      case 'tool': {
        if (m.phase === 'start') {
          tools.set(m.id, add('tool running', `<span class="tool-name">${esc(m.name)}</span> ${esc(m.title)}`));
        } else {
          const t = tools.get(m.id);
          t?.classList.remove('running');
          t?.classList.add(m.ok ? 'ok' : 'failed');
        }
        break;
      }
      case 'permission': {
        const card = add(
          `permission risk-${m.risk}`,
          `<div class="perm-title">${esc(m.title)}</div><pre class="perm-detail">${esc(m.detail)}</pre>
           <div class="perm-actions"><button data-d="once">Allow once</button><button data-d="session">Allow this session</button><button data-d="deny">Deny</button></div>`,
        );
        card.querySelectorAll<HTMLButtonElement>('button').forEach((b) =>
          b.addEventListener('click', () => {
            const d = b.dataset.d as 'once' | 'session' | 'deny';
            hooks.answer(m.id, d);
            card.classList.add('answered');
            card.querySelector('.perm-actions')!.innerHTML =
              `<span>${d === 'deny' ? 'Denied' : d === 'session' ? 'Allowed for this session' : 'Allowed once'}</span>`;
          }),
        );
        break;
      }
      case 'result':
        if (!m.ok && m.error) add('error', esc(m.error));
        else if (m.durationMs) add('meta', `done in ${(m.durationMs / 1000).toFixed(1)} s`);
        break;
      case 'log':
        if (m.level === 'error') add('error', esc(m.message));
        break;
    }
  };

  return {
    show(name: string, cwd: string, accent: string, compact = false) {
      el.classList.toggle('compact', compact);
      $<HTMLButtonElement>('.holo-close').title = compact ? 'Close the chat' : 'Leave coding mode';
      $<HTMLElement>('.holo-name').textContent = name;
      $<HTMLElement>('.holo-cwd').textContent = cwd;
      input.placeholder = `Ask ${name}…`;
      el.style.setProperty('--holo', accent);
      el.hidden = false;
      tab.hidden = !collapsed;
      el.classList.remove('on');
      requestAnimationFrame(() => el.classList.add('on'));
      setTimeout(() => input.focus(), 300);
    },
    hide() {
      el.hidden = true;
      tab.hidden = true;
    },
    /** Hide or show the chat panel without leaving the mode. */
    setCollapsed,
    get collapsed() {
      return collapsed;
    },
    handle,
    note(text: string) {
      add('system', esc(text));
    },
    get state() {
      return state;
    },
    get visible() {
      return !el.hidden;
    },
  };
}
