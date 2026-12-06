// Planner tools for the assistant: read the to-do list and reminders, add to-dos,
// tick them off, set reminders / alarms / timers. The avatar UI owns the data; each
// call is a request over the protocol that the UI answers.

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import type { PlannerOp } from '@eyecandy/protocol';

export type PlannerRequest = (op: PlannerOp, args: Record<string, unknown>) => Promise<string>;

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });

export function plannerServer(request: PlannerRequest) {
  return createSdkMcpServer({
    name: 'planner',
    version: '0.1.0',
    instructions:
      "The user's own to-do list and reminders, shown in Eyecandy's Planner. When the user asks to be reminded of something, to set a timer or an alarm, or to note a to-do, use these tools (not cron, sleep or shell timers). You are told the current local time in each list result.",
    tools: [
      tool('list', 'List open to-dos and upcoming reminders, with the current local time.', {}, async () => text(await request('list', {}))),
      tool('add_todo', 'Add an item to the to-do list.', { text: z.string().min(1).max(200) }, async (a) => text(await request('add_todo', a))),
      tool(
        'complete_todo',
        'Tick off a to-do. `match` is its id or a distinctive part of its text.',
        { match: z.string().min(1).max(200) },
        async (a) => text(await request('complete_todo', a)),
      ),
      tool(
        'add_reminder',
        'Set a reminder, alarm (rings) or timer. Give either `in_minutes` from now or `at` as a local date-time (YYYY-MM-DDTHH:MM).',
        {
          text: z.string().min(1).max(200),
          kind: z.enum(['reminder', 'alarm', 'timer']).default('reminder'),
          in_minutes: z.number().positive().max(60 * 24 * 365).optional(),
          at: z.string().optional(),
        },
        async (a) => text(await request('add_reminder', a)),
      ),
    ],
  });
}
