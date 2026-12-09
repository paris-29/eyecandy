// The holographic display in coding mode: conversation log, tool activity,
// permission cards and the input line. Pure DOM; talks to the app through hooks.
import type { AgentState, HistoryItem, SessionItem, ToUi } from '@eyecandy/protocol';
import { attachCommandBar, parseSlash, SLASH_COMMANDS } from './commandBar';

export interface HoloHooks {
  send(text: string): void;
  interrupt(): void;
  reset(): void;
  close(): void;
  answer(id: string, decision: 'once' | 'session' | 'deny'): void;
  /** Mic button: listen for one spoken request. */
  talk(): void;
  /** Mic switch: true = keep the microphone closed (Talk still works once). */
  mute(muted: boolean): void;
  /** The panel was hidden or brought back by its own buttons. */
  collapsed(collapsed: boolean): void;
  /** The user is typing (she glances at the panel). */
  typing(): void;
  /** Asks for the recent sessions (answered with `showSessions`). */
  sessions(): void;
  /** Continue this session. */
  resume(item: SessionItem): void;
  /**
   * A "/" command the window handles (model, cd, theme, talk, routines, max, popout).
   * Returns a line to show, or false when this window cannot do it.
   */
  command(name: string, arg: string): string | false | void;
  /** @-mentions: files matching `query` (answer with `showFiles`). */
  files(query: string): void;
}

/** "3 min ago", "yesterday", "5 Dec". */
function ago(ms: number): string {
  const s = (Date.now() - ms) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 2 * 86400) return 'yesterday';
  if (s < 7 * 86400) return `${Math.round(s / 86400)} days ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
const folder = (cwd: string) => cwd.replace(/\/+$/, '').split(/[\\/]/).pop() || cwd;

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
      <button class="holo-btn holo-continue" title="Continue an earlier session" aria-label="Continue an earlier session">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2"/></svg>
      </button>
      <button class="holo-btn holo-new" title="Start a new conversation (/new)">New</button>
      <button class="holo-btn holo-pop" type="button" title="Open the chat in its own window (/popout)" aria-label="Pop out" hidden>
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-8 8M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/></svg>
      </button>
      <button class="holo-btn holo-max" type="button" title="Maximise (/max)" aria-label="Maximise" hidden>
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path class="i-max" d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><path class="i-restore" d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>
      </button>
      <button class="holo-btn holo-min" title="Hide the chat (she keeps working)">–</button>
      <button class="holo-btn holo-close" title="Leave coding mode">✕</button>
    </header>
    <div class="holo-session" title="This session"></div>
    <div class="holo-log" role="log" aria-live="polite"></div>
    <div class="holo-picker" hidden><div class="picker-head">Continue a session</div><div class="picker-list"></div></div>
    <form class="holo-input">
      <span class="holo-prompt">›</span>
      <textarea rows="1" spellcheck="false" aria-label="Message" placeholder="Message, / for commands, @ for files"></textarea>
      <button class="holo-btn holo-mic" type="button" title="Talk (voice, or press T)" aria-label="Talk" hidden>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3a3 3 0 00-3 3v6a3 3 0 006 0V6a3 3 0 00-3-3zM5 11a7 7 0 0014 0M12 18v3"/><path class="slash" d="M4 4l16 16"/></svg>
      </button>
      <button class="holo-btn holo-send" type="submit">Send</button>
    </form>`;
  root.appendChild(el);
  // Collapsed form: a small dock right beside her (placed each frame by `anchorDock`)
  // with a button that brings the chat back, and the mic when voice is on.
  const tab = document.createElement('div');
  tab.className = 'holo-dock';
  tab.hidden = true;
  tab.innerHTML = `
    <button class="dock-chat" title="Show the chat" aria-label="Show the chat">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v11H9l-5 4z"/></svg>
      <span class="holo-dot"></span>
    </button>
    <button class="dock-mic" title="Talk" aria-label="Microphone" hidden>
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3a3 3 0 00-3 3v6a3 3 0 006 0V6a3 3 0 00-3-3zM5 11a7 7 0 0014 0M12 18v3"/><path class="slash" d="M4 4l16 16"/></svg>
    </button>`;
  root.appendChild(tab);
  let collapsed = false;
  const setCollapsed = (c: boolean, fromUser = false) => {
    if (c === collapsed) return;
    collapsed = c;
    el.classList.toggle('collapsed', c);
    tab.hidden = !c || el.hidden;
    if (!c && !el.hidden) setTimeout(() => input.focus(), 50);
    if (fromUser) hooks.collapsed(c);
  };
  (tab.querySelector('.dock-chat') as HTMLButtonElement).addEventListener('click', () => setCollapsed(false, true));
  const dockMic = tab.querySelector('.dock-mic') as HTMLButtonElement;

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

  // ---- this session: model, turns, cost ----------------------------------------------------
  const sessionBar = $<HTMLDivElement>('.holo-session');
  const info = { id: '', model: '', turns: 0, cost: 0, cwd: '' };
  const showInfo = () => {
    const parts = [info.model || 'default model', `${info.turns} ${info.turns === 1 ? 'turn' : 'turns'}`];
    if (info.cost > 0) parts.push(`$${info.cost.toFixed(2)}`);
    if (info.id) parts.push(info.id.slice(0, 8));
    sessionBar.textContent = parts.join(' · ');
  };
  showInfo();

  // ---- "/" commands and "@" files ---------------------------------------------------------
  const bar = attachCommandBar(input, $<HTMLFormElement>('form'), { files: (q) => hooks.files(q) });
  const help = () =>
    add(
      'system help',
      `<div class="help-title">Commands</div>${SLASH_COMMANDS.map((c) => `<div><code>/${c.name}${c.args ? ` ${esc(c.args)}` : ''}</code> ${esc(c.hint)}</div>`).join('')}<div class="help-title">Also</div><div><code>@file</code> mention a file in the project · <code>Esc</code> stop · <code>Shift+Enter</code> new line · other <code>/commands</code> go to Claude Code (its own commands and skills)</div>`,
    );
  /** Runs a "/" command; false = not ours (it goes to Claude Code as typed). */
  const runSlash = (text: string): boolean => {
    const c = parseSlash(text);
    if (!c || !c.known) return false;
    switch (c.name) {
      case 'help':
        help();
        return true;
      case 'new':
        $<HTMLButtonElement>('.holo-new').click();
        return true;
      case 'resume':
        $<HTMLButtonElement>('.holo-continue').click();
        return true;
      case 'stop':
        hooks.interrupt();
        return true;
      case 'status':
        add('system', esc(`${info.model || 'Default model'} · ${info.turns} turns · $${info.cost.toFixed(2)} · session ${info.id || 'not started'} · ${info.cwd || '~'}`));
        return true;
      case 'compact':
        // Claude Code's own command: it goes through as a message.
        return false;
      case 'mute':
      case 'unmute':
        showMuted(c.name === 'mute');
        hooks.mute(muted);
        add('system', muted ? 'Microphone off.' : 'Microphone on.');
        return true;
    }
    const r = hooks.command(c.name, c.arg);
    if (r === false) add('system', esc(`/${c.name} isn't available here.`));
    else if (r) add('system', esc(r));
    return true;
  };

  // ---- Continue: recent sessions, and the earlier part of this one ----------------------
  const picker = $<HTMLDivElement>('.holo-picker');
  const pickerList = $<HTMLDivElement>('.picker-list');
  const row = (it: SessionItem) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'session-row';
    b.innerHTML = `<span class="s-title">${esc(it.title)}</span><span class="s-meta">${esc(folder(it.cwd))}${it.branch ? ` · ${esc(it.branch)}` : ''} · ${ago(it.updated)}</span>`;
    b.title = it.cwd;
    b.addEventListener('click', () => {
      picker.hidden = true;
      hooks.resume(it);
    });
    return b;
  };
  const showSessions = (items: SessionItem[]) => {
    pickerList.replaceChildren();
    const mine = items.filter((i) => i.eyecandy);
    const other = items.filter((i) => !i.eyecandy);
    const group = (label: string, list: SessionItem[]) => {
      if (!list.length) return;
      const h = document.createElement('div');
      h.className = 'picker-group';
      h.textContent = label;
      pickerList.append(h, ...list.map(row));
    };
    group('Eyecandy', mine);
    group('From Claude Code', other);
    if (!items.length) pickerList.innerHTML = '<div class="picker-empty">No earlier sessions yet.</div>';
  };
  $<HTMLButtonElement>('.holo-continue').addEventListener('click', () => {
    picker.hidden = !picker.hidden;
    if (!picker.hidden) {
      pickerList.innerHTML = '<div class="picker-empty">Loading…</div>';
      hooks.sessions();
    }
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !picker.hidden) {
      picker.hidden = true;
      e.stopPropagation();
    }
  });

  const submit = () => {
    const text = input.value.trim();
    if (!text) return;
    bar.close();
    if (text.startsWith('/') && runSlash(text)) {
      input.value = '';
      input.style.height = '';
      return;
    }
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
    if (bar.key(e)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape') {
      hooks.interrupt();
    }
  });
  input.addEventListener('input', () => {
    input.style.height = '';
    input.style.height = `${Math.min(input.scrollHeight, el.classList.contains('big') ? 220 : 96)}px`;
    hooks.typing();
  });
  stopBtn.addEventListener('click', () => hooks.interrupt());
  // One mic button (input row, and the dock when the chat is hidden): tap while the mic is
  // open = switch it off (stays off: no wake word, no listening); tap while closed = switch
  // it on and listen now.
  const micBtn = $<HTMLButtonElement>('.holo-mic');
  let micOpen = false;
  const micClick = () => {
    if (micOpen) {
      showMuted(true);
      hooks.mute(true);
    } else {
      if (muted) {
        showMuted(false);
        hooks.mute(false);
      }
      hooks.talk();
    }
  };
  micBtn.addEventListener('click', micClick);
  dockMic.addEventListener('click', micClick);
  const paintMic = () => {
    for (const b of [micBtn, dockMic]) {
      b.classList.toggle('listening', micOpen);
      b.classList.toggle('muted', muted && !micOpen);
      b.setAttribute('aria-pressed', String(micOpen));
      b.title = micOpen ? 'Mic on: tap to switch it off' : muted ? 'Mic off: tap to switch it on and talk' : 'Tap to talk (T)';
    }
  };
  /** Switched off (settings.micMuted): the mic stays closed until tapped on again. */
  let muted = false;
  const showMuted = (m: boolean) => {
    muted = m;
    paintMic();
  };
  $<HTMLButtonElement>('.holo-new').addEventListener('click', () => {
    log.replaceChildren();
    streams.clear();
    tools.clear();
    add('system', 'New conversation.');
    info.id = '';
    info.turns = 0;
    info.cost = 0;
    showInfo();
    hooks.reset();
  });
  $<HTMLButtonElement>('.holo-close').addEventListener('click', () => hooks.close());
  const maxBtn = $<HTMLButtonElement>('.holo-max');
  const popBtn = $<HTMLButtonElement>('.holo-pop');
  maxBtn.addEventListener('click', () => void hooks.command('max', ''));
  popBtn.addEventListener('click', () => void hooks.command('popout', ''));
  $<HTMLButtonElement>('.holo-min').addEventListener('click', () => setCollapsed(true, true));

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
        // A window that opened later asks for open cards again: show each one once.
        if (log.querySelector(`[data-perm="${CSS.escape(m.id)}"]`)) break;
        const card = add(
          `permission risk-${m.risk}`,
          `<div class="perm-title">${esc(m.title)}</div><pre class="perm-detail">${esc(m.detail)}</pre>
           <div class="perm-actions"><button data-d="once">Allow once</button><button data-d="session">Allow this session</button><button data-d="deny">Deny</button></div>`,
        );
        card.dataset.perm = m.id;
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
      case 'session':
        info.id = m.sessionId;
        showInfo();
        break;
      case 'permission-answered': {
        const card = log.querySelector<HTMLElement>(`[data-perm="${CSS.escape(m.id)}"]`);
        if (card && !card.classList.contains('answered')) {
          card.classList.add('answered');
          card.querySelector('.perm-actions')!.innerHTML = `<span>🎙 ${m.decision === 'deny' ? 'Denied' : m.decision === 'session' ? 'Allowed for this session' : 'Allowed once'}</span>`;
        }
        break;
      }
      case 'result':
        info.turns++;
        info.cost += m.costUsd ?? 0;
        showInfo();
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
      input.placeholder = `Ask ${name}…  / commands · @ files`;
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
    /** Fills the session picker (and the welcome card, when the log is empty). */
    showSessions(items: SessionItem[]) {
      showSessions(items);
      if (!log.childElementCount && items.length) {
        const card = add('welcome', '<div class="w-title">Pick up where you left off</div>');
        card.append(...items.slice(0, 3).map(row));
        const hint = document.createElement('div');
        hint.className = 'w-hint';
        hint.textContent = 'Or just type to start something new.';
        card.append(hint);
      }
    },
    /** Shows the earlier messages of the session being continued, dimmed. */
    history(items: HistoryItem[]) {
      log.replaceChildren();
      streams.clear();
      tools.clear();
      if (!items.length) return;
      for (const it of items) {
        if (it.role === 'user') add(`user past${it.voice ? ' voice' : ''}`, esc(it.text));
        else if (it.role === 'assistant') add('assistant past', md(it.text));
        else add('tool ok past', `<span class="tool-name">${esc(it.text.split(' ')[0])}</span> ${esc(it.text.split(' ').slice(1).join(' '))}`);
      }
      add('divider', '<span>continued</span>');
    },
    clear() {
      log.replaceChildren();
      streams.clear();
      tools.clear();
    },
    /** Something you said out loud (shown like a typed message). */
    heard(text: string) {
      add('user voice', esc(text));
    },
    /** Shows the mic button only when voice is on; `listening` highlights it. */
    /** `open`: the microphone is open right now (listening, or waiting for the wake word). */
    setVoice(on: boolean, listening: boolean, open = listening) {
      micBtn.hidden = !on;
      dockMic.hidden = !on;
      micOpen = open || listening;
      paintMic();
    },
    /** @-mention results from the agent. */
    showFiles(query: string, items: string[]) {
      bar.showFiles(query, items);
    },
    /** Model and folder for the session line. */
    setSession(model: string, cwd: string) {
      info.model = model;
      info.cwd = cwd;
      showInfo();
    },
    /** Which window buttons to show: maximise (chat window), pop out (coding panel). */
    setWindowControls(c: { maximize?: boolean; maximized?: boolean; popout?: boolean }) {
      maxBtn.hidden = !c.maximize;
      maxBtn.classList.toggle('on', !!c.maximized);
      maxBtn.title = c.maximized ? 'Restore (/max)' : 'Maximise (/max)';
      el.classList.toggle('big', !!c.maximized);
      popBtn.hidden = !c.popout;
    },
    /** Reflects the mic switch (settings.micMuted); it shows only while voice is on. */
    setMuted(m: boolean, voiceOn: boolean) {
      showMuted(m);
      void voiceOn;
    },
    /** Puts the collapsed dock at (x, y) in window px (beside her). */
    anchorDock(x: number, y: number) {
      if (tab.hidden) return;
      tab.style.left = `${Math.max(22, Math.min(innerWidth - 22, x))}px`;
      tab.style.top = `${Math.max(30, Math.min(innerHeight - 90, y))}px`;
    },
    get state() {
      return state;
    },
    get visible() {
      return !el.hidden;
    },
  };
}
