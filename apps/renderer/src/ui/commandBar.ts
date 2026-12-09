// The chat input's helpers: "/" commands and "@" file mentions with a suggestion list
// above the input (arrows + Tab/Enter to pick, Esc to close). Used by the panel and the
// chat window (ui/holo.ts).

export interface SlashCommand {
  name: string;
  /** Shown after the name, e.g. "<name>". */
  args?: string;
  hint: string;
  aliases?: string[];
}

export const SLASH_COMMANDS: SlashCommand[] = [
  { name: 'help', hint: 'All commands and shortcuts' },
  { name: 'new', hint: 'Start a new conversation', aliases: ['clear'] },
  { name: 'resume', hint: 'Continue an earlier session' },
  { name: 'stop', hint: 'Stop what she is doing (Esc)' },
  { name: 'status', hint: 'This session: model, turns, cost, folder', aliases: ['cost'] },
  { name: 'compact', hint: 'Summarise the conversation to free context (Claude Code)' },
  { name: 'model', args: '<opus|sonnet|haiku|id>', hint: 'Switch the model (empty = default)' },
  { name: 'cd', args: '<folder>', hint: 'Work in another project folder' },
  { name: 'theme', args: '<holo|terminal|sakura|paper|midnight>', hint: 'Change the look' },
  { name: 'talk', hint: 'Say something (voice)' },
  { name: 'mute', hint: 'Microphone off', aliases: ['unmute'] },
  { name: 'routines', hint: 'Open Planner › Routines' },
  { name: 'max', hint: 'Maximise or restore the chat window' },
  { name: 'popout', hint: 'Coding mode: chat in its own window' },
];

interface Suggestion {
  /** What replaces the token. */
  insert: string;
  label: string;
  hint?: string;
}

export interface CommandBarHooks {
  /** Asks for files matching an @-mention; answer with `showFiles`. */
  files(query: string): void;
}

export function attachCommandBar(input: HTMLTextAreaElement, anchor: HTMLElement, hooks: CommandBarHooks) {
  const box = document.createElement('div');
  box.className = 'cmd-suggest';
  box.hidden = true;
  box.setAttribute('role', 'listbox');
  anchor.appendChild(box);
  let items: Suggestion[] = [];
  let active = 0;
  /** The token being completed: its start index in the input and kind. */
  let token: { start: number; kind: '/' | '@'; query: string } | null = null;
  let filesFor = '';
  let filesTimer = 0;

  const close = () => {
    box.hidden = true;
    items = [];
    token = null;
  };

  const render = () => {
    if (!items.length) {
      box.hidden = true;
      return;
    }
    box.replaceChildren(
      ...items.map((s, i) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `cmd-item${i === active ? ' on' : ''}`;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(i === active));
        const l = document.createElement('span');
        l.className = 'cmd-label';
        l.textContent = s.label;
        row.append(l);
        if (s.hint) {
          const h = document.createElement('span');
          h.className = 'cmd-hint';
          h.textContent = s.hint;
          row.append(h);
        }
        // mousedown, so the textarea keeps focus.
        row.addEventListener('mousedown', (e) => {
          e.preventDefault();
          active = i;
          accept();
        });
        return row;
      }),
    );
    box.hidden = false;
    box.querySelector('.cmd-item.on')?.scrollIntoView({ block: 'nearest' });
  };

  /** Replaces the token with the picked suggestion. */
  const accept = () => {
    const s = items[active];
    if (!s || !token) return close();
    const before = input.value.slice(0, token.start);
    const after = input.value.slice(input.selectionStart);
    input.value = before + s.insert + after;
    const caret = before.length + s.insert.length;
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new Event('input'));
    close();
  };

  const update = () => {
    const caret = input.selectionStart;
    const head = input.value.slice(0, caret);
    // "/" only as the first word; "@" anywhere after a space.
    const slash = /^\/([\w-]*)$/.exec(head);
    const at = /(?:^|\s)@([^\s@]*)$/.exec(head);
    if (slash) {
      token = { start: 0, kind: '/', query: slash[1].toLowerCase() };
      const q = token.query;
      items = SLASH_COMMANDS.filter((c) => c.name.startsWith(q) || c.aliases?.some((a) => a.startsWith(q))).map((c) => ({
        insert: `/${c.name}${c.args ? ' ' : ''}`,
        label: `/${c.name}${c.args ? ` ${c.args}` : ''}`,
        hint: c.hint,
      }));
      active = Math.min(active, Math.max(0, items.length - 1));
      render();
    } else if (at) {
      token = { start: caret - at[1].length - 1, kind: '@', query: at[1] };
      if (token.query !== filesFor) {
        filesFor = token.query;
        window.clearTimeout(filesTimer);
        filesTimer = window.setTimeout(() => hooks.files(filesFor), 120);
      }
    } else close();
  };

  input.addEventListener('input', update);
  input.addEventListener('click', update);
  input.addEventListener('blur', () => window.setTimeout(close, 120));

  return {
    get open() {
      return !box.hidden;
    },
    /** Keys while the list is open; true = handled (the caller must not act on it). */
    key(e: KeyboardEvent): boolean {
      if (box.hidden) return false;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        render();
        return true;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        // Enter on a command that is already complete runs it (the caller submits).
        const s = items[active];
        if (e.key === 'Enter' && token?.kind === '/' && s && input.value.trim() === s.insert.trim()) {
          close();
          return false;
        }
        accept();
        return true;
      }
      if (e.key === 'Escape') {
        close();
        return true;
      }
      return false;
    },
    /** The agent's answer to `files`. */
    showFiles(query: string, files: string[]) {
      if (!token || token.kind !== '@' || query !== token.query) return;
      items = files.map((f) => ({ insert: `@${f} `, label: f.split('/').pop() ?? f, hint: f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '' }));
      active = 0;
      render();
    },
    close,
  };
}

/** "/model sonnet" -> { name: 'model', arg: 'sonnet' } (aliases resolved), or null if not a command. */
export function parseSlash(text: string): { name: string; arg: string; known: boolean } | null {
  const m = /^\/([\w-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return null;
  const word = m[1].toLowerCase();
  const cmd = SLASH_COMMANDS.find((c) => c.name === word || c.aliases?.includes(word));
  return { name: cmd ? (word === 'unmute' ? 'unmute' : word === 'clear' ? 'new' : word === 'cost' ? 'status' : cmd.name) : word, arg: (m[2] ?? '').trim(), known: !!cmd };
}
