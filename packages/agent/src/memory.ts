// What she remembers about the user (name, preferences, projects, things they told her),
// kept between sessions in <config>/dev.eyecandy.app/memory.json. The facts go into her
// system prompt when a session starts; the `memory` tools add and remove them.

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';

export interface Fact {
  id: string;
  text: string;
  /** ms since epoch */
  at: number;
}

const MAX_FACTS = 200;

function configDir(): string {
  const base =
    process.platform === 'win32'
      ? (process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'))
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support')
        : (process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'));
  return join(base, 'dev.eyecandy.app');
}

/** The MemoryStore behind her memory (see the plan's swappable parts). */
export class MemoryStore {
  private path = join(configDir(), 'memory.json');

  all(): Fact[] {
    try {
      if (!existsSync(this.path)) return [];
      const d = JSON.parse(readFileSync(this.path, 'utf8')) as { facts?: Fact[] };
      return Array.isArray(d.facts) ? d.facts.filter((f) => f && typeof f.text === 'string') : [];
    } catch {
      return [];
    }
  }

  private save(facts: Fact[]) {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify({ facts }, null, 2));
    renameSync(tmp, this.path);
  }

  add(text: string): Fact {
    const facts = this.all();
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, 300);
    const same = facts.find((f) => f.text.toLowerCase() === clean.toLowerCase());
    if (same) return same;
    const fact = { id: `m${Date.now().toString(36)}`, text: clean, at: Date.now() };
    this.save([...facts, fact].slice(-MAX_FACTS));
    return fact;
  }

  /** Removes facts whose id is `match` or whose text contains it. Returns what was removed. */
  forget(match: string): Fact[] {
    const m = match.toLowerCase().trim();
    const facts = this.all();
    const gone = facts.filter((f) => f.id === match || f.text.toLowerCase().includes(m));
    if (gone.length) this.save(facts.filter((f) => !gone.includes(f)));
    return gone;
  }

  /** For the system prompt: one fact per line, oldest first. */
  prompt(): string {
    const facts = this.all();
    return facts.length ? facts.map((f) => `- ${f.text} (${f.id})`).join('\n') : '(nothing yet)';
  }
}

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });

export function memoryServer(store: MemoryStore) {
  return createSdkMcpServer({
    name: 'memory',
    version: '0.1.0',
    instructions:
      "Your long-term memory of the user, kept between sessions. Remember lasting things they tell you or that you learn (their name, what they like, their projects and goals, people and pets they mention, how they like you to behave). Don't store secrets, passwords or anything they ask you not to keep.",
    tools: [
      tool('remember', 'Keep one fact about the user for next time (a short sentence).', { fact: z.string().min(3).max(300) }, async (a) => {
        const f = store.add(a.fact);
        return text(`Remembered (${f.id}): ${f.text}`);
      }),
      tool('forget', 'Forget facts: by id, or every fact containing this text.', { match: z.string().min(2).max(200) }, async (a) => {
        const gone = store.forget(a.match);
        return text(gone.length ? `Forgot: ${gone.map((f) => f.text).join(' | ')}` : 'Nothing matched.');
      }),
      tool('recall', 'Everything you remember about the user.', {}, async () => text(store.prompt())),
    ],
  });
}
