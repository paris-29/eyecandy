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
      "The user's own to-do list and reminders, shown in Eyecandy's Planner. When the user asks to be reminded of something, to set a timer or an alarm, or to note a to-do, use these tools (not cron, sleep or shell timers). For work that should run on a schedule (daily, every few hours, later once), add a routine with add_job. You are told the current local time in each list result.",
    tools: [
      tool('list', 'List open to-dos and upcoming reminders, with the current local time.', {}, async () => text(await request('list', {}))),
      tool('add_todo', 'Add an item to the to-do list.', { text: z.string().min(1).max(200) }, async (a) => text(await request('add_todo', a))),
      tool(
        'complete_todo',
        'Tick off a to-do. `match` is its id or a distinctive part of its text.',
        { match: z.string().min(1).max(200) },
        async (a) => text(await request('complete_todo', a)),
      ),
      tool('list_jobs', 'List the routines (scheduled jobs): what each runs, when, and how its last run went.', {}, async () => text(await request('list_jobs', {}))),
      tool(
        'add_job',
        'Schedule a routine: at its time you run `prompt` on your own (in a separate session, without being able to ask for permissions) and tell the user the result. Use for recurring or later work ("every morning summarise my calendar", "check the build every 2 hours"), not for plain reminders. `schedule`: "daily 09:00", "weekdays 18:30", "mon,wed,fri 07:15", "every 30m", "every 2h", "once 2026-12-10T09:00", or a cron line "M H * * DOW".',
        {
          name: z.string().min(1).max(80),
          prompt: z.string().min(1).max(2000),
          schedule: z.string().min(3).max(60),
          speak: z.boolean().default(false).describe('Read the result aloud when voice is on'),
        },
        async (a) => text(await request('add_job', a)),
      ),
      tool(
        'remove_job',
        'Delete a routine. `match` is its id or a distinctive part of its name.',
        { match: z.string().min(1).max(200) },
        async (a) => text(await request('remove_job', a)),
      ),
      tool(
        'run_job',
        'Run a routine right now (it still runs on its own schedule afterwards).',
        { match: z.string().min(1).max(200) },
        async (a) => text(await request('run_job', a)),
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
