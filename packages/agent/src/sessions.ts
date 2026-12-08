// Continue: the sessions Eyecandy can pick up again, and what was said in them.
// Sessions live in Claude Code's own store (~/.claude/projects); the ones started in
// Eyecandy carry the tag "eyecandy".

import { getSessionMessages, listSessions, tagSession } from '@anthropic-ai/claude-agent-sdk';
import type { HistoryItem, SessionItem } from '@eyecandy/protocol';

export const EYECANDY_TAG = 'eyecandy';

const EMOTION_TAG = /\s*\[(neutral|happy|excited|relaxed|shy|surprised|sad|angry|pout|sleepy|thinking|confused|smug|wink|bored)\]\s*$/i;

/** Marks a session as Eyecandy's (once it exists on disk). */
export async function markEyecandy(sessionId: string, cwd: string): Promise<void> {
  try {
    await tagSession(sessionId, EYECANDY_TAG, { dir: cwd });
  } catch {
    /* not written yet; tried again after the next turn */
  }
}

const clean = (t: string) =>
  t
    .replace(/^\[voice\]\s*/, '')
    .replace(/<[a-z-]+>[\s\S]*?<\/[a-z-]+>/g, '') // command wrappers, reminders
    .replace(/\s+/g, ' ')
    .trim();

/** Eyecandy's sessions first (newest first), then the most recent other Claude Code sessions. */
export async function recentSessions(): Promise<SessionItem[]> {
  const all = await listSessions({ limit: 120 });
  const items = all
    .filter((s) => s.cwd)
    .map((s) => ({
      id: s.sessionId,
      title: clean(s.customTitle || s.summary || s.firstPrompt || 'Untitled').slice(0, 90) || 'Untitled',
      cwd: s.cwd!,
      updated: s.lastModified,
      branch: s.gitBranch || undefined,
      eyecandy: s.tag === EYECANDY_TAG,
    }))
    .sort((a, b) => b.updated - a.updated);
  return [...items.filter((s) => s.eyecandy).slice(0, 12), ...items.filter((s) => !s.eyecandy).slice(0, 6)];
}

type Block = { type: string; text?: string; name?: string; input?: Record<string, unknown> };

/** What was said, as panel lines: your messages, her replies, and the tools she used. */
export async function sessionHistory(sessionId: string, limit = 80): Promise<HistoryItem[]> {
  const msgs = await getSessionMessages(sessionId);
  const out: HistoryItem[] = [];
  for (const m of msgs) {
    if (m.parent_tool_use_id) continue; // subagents
    const content = (m.message as { content?: unknown } | undefined)?.content;
    if (m.type === 'user') {
      const raw = typeof content === 'string' ? content : Array.isArray(content) ? (content as Block[]).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n') : '';
      const text = clean(raw);
      if (text) out.push({ role: 'user', text, voice: raw.startsWith('[voice]') || undefined });
    } else if (m.type === 'assistant' && Array.isArray(content)) {
      for (const b of content as Block[]) {
        if (b.type === 'text' && b.text?.trim()) out.push({ role: 'assistant', text: b.text.replace(EMOTION_TAG, '').trim() });
        else if (b.type === 'tool_use' && b.name) {
          const i = b.input ?? {};
          const what = String(i.description ?? i.command ?? i.file_path ?? i.pattern ?? i.url ?? i.query ?? '').slice(0, 80);
          out.push({ role: 'tool', text: `${b.name.replace(/^mcp__\w+__/, '')}${what ? ` ${what}` : ''}` });
        }
      }
    }
  }
  return out.slice(-limit);
}
