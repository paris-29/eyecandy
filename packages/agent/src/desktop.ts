// Desktop tools for the agent (Linux / Hyprland): look at the screen, move and
// click the mouse, type, press keys, list and focus windows, open URLs and apps.
// Programs run with execFile (no shell). Every input-injecting tool is asked for
// in the permission prompt (see permissions.ts).

import { execFile } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

const run = promisify(execFile);
/** Longest side of screenshots sent to the model, in pixels. */
const SHOT_MAX_WIDTH = 1366;

interface Monitor {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
  focused: boolean;
}

/** Last screenshot's mapping from image pixels to Hyprland layout pixels. */
let shot: { originX: number; originY: number; perPixel: number; width: number; height: number } | null = null;

async function hyprJson<T>(what: string): Promise<T> {
  const { stdout } = await run('hyprctl', [what, '-j']);
  return JSON.parse(stdout) as T;
}

async function focusedMonitor(): Promise<Monitor> {
  const ms = await hyprJson<Monitor[]>('monitors');
  const m = ms.find((x) => x.focused) ?? ms[0];
  if (!m) throw new Error('no monitor found');
  return m;
}

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });

/** Screenshot coordinates (from the last screenshot) to Hyprland layout pixels. */
function toLayout(x: number, y: number): [number, number] {
  if (!shot) throw new Error('Take a screenshot first, so click positions can be mapped to the screen.');
  return [Math.round(shot.originX + x * shot.perPixel), Math.round(shot.originY + y * shot.perPixel)];
}

const BUTTONS = { left: '0xC0', right: '0xC1', middle: '0xC2' } as const;
const MODIFIERS: Record<string, string> = { ctrl: 'ctrl', control: 'ctrl', alt: 'alt', shift: 'shift', super: 'logo', meta: 'logo', win: 'logo', logo: 'logo' };

export const DESKTOP_INPUT_TOOLS = new Set(['click', 'move_mouse', 'scroll', 'type_text', 'press_keys', 'focus_window', 'open_app']);

export function desktopServer() {
  return createSdkMcpServer({
    name: 'desktop',
    version: '0.1.0',
    instructions:
      'Tools for the user\'s Linux (Hyprland) desktop. Take a screenshot before clicking: click, move_mouse and scroll take coordinates in the pixels of the most recent screenshot. Prefer list_windows/focus_window and keyboard shortcuts over clicking when they can do the job.',
    tools: [
      tool('screenshot', 'Capture the screen the user is looking at. Returns an image; later click coordinates use its pixels.', {}, async () => {
        const m = await focusedMonitor();
        const physicalWidth = m.width;
        const s = Math.min(1, SHOT_MAX_WIDTH / physicalWidth);
        const file = join(tmpdir(), `eyecandy-shot-${process.pid}.png`);
        await run('grim', ['-o', m.name, '-s', s.toFixed(4), file]);
        const data = (await readFile(file)).toString('base64');
        await rm(file, { force: true });
        const width = Math.round(physicalWidth * s);
        const height = Math.round(m.height * s);
        // image px -> physical px (/s) -> layout px (/scale)
        shot = { originX: m.x, originY: m.y, perPixel: 1 / (s * m.scale), width, height };
        return {
          content: [
            { type: 'image' as const, data, mimeType: 'image/png' },
            { type: 'text' as const, text: `Screenshot of monitor ${m.name}, ${width}×${height} px. Use these pixels for click/move_mouse/scroll.` },
          ],
        };
      }),
      tool(
        'click',
        'Click at a point of the last screenshot.',
        { x: z.number().describe('x in screenshot pixels'), y: z.number().describe('y in screenshot pixels'), button: z.enum(['left', 'right', 'middle']).default('left'), double: z.boolean().default(false) },
        async ({ x, y, button, double }) => {
          const [lx, ly] = toLayout(x, y);
          await run('hyprctl', ['dispatch', 'movecursor', String(lx), String(ly)]);
          await run('ydotool', ['click', ...(double ? ['--repeat', '2', '--next-delay', '80'] : []), BUTTONS[button]]);
          return text(`${double ? 'Double-clicked' : 'Clicked'} ${button} at (${x}, ${y}).`);
        },
      ),
      tool('move_mouse', 'Move the pointer to a point of the last screenshot (hover).', { x: z.number(), y: z.number() }, async ({ x, y }) => {
        const [lx, ly] = toLayout(x, y);
        await run('hyprctl', ['dispatch', 'movecursor', String(lx), String(ly)]);
        return text(`Pointer at (${x}, ${y}).`);
      }),
      tool(
        'scroll',
        'Scroll the window under a point of the last screenshot. Positive amount scrolls down.',
        { x: z.number(), y: z.number(), amount: z.number().int().min(-30).max(30) },
        async ({ x, y, amount }) => {
          const [lx, ly] = toLayout(x, y);
          await run('hyprctl', ['dispatch', 'movecursor', String(lx), String(ly)]);
          await run('ydotool', ['mousemove', '--wheel', '-x', '0', '-y', String(-amount)]);
          return text(`Scrolled ${amount > 0 ? 'down' : 'up'} ${Math.abs(amount)}.`);
        },
      ),
      tool('type_text', 'Type text into the focused window, as if on the keyboard.', { text: z.string().max(4000) }, async (a) => {
        await run('wtype', ['--', a.text]);
        return text(`Typed ${a.text.length} characters.`);
      }),
      tool(
        'press_keys',
        'Press a key or shortcut in the focused window, e.g. "Return", "ctrl+l", "ctrl+shift+t", "super+1". Key names are XKB keysyms (Return, Tab, Escape, BackSpace, Up, F5, a ...).',
        { keys: z.string().max(60) },
        async ({ keys }) => {
          const parts = keys.split('+').map((p) => p.trim()).filter(Boolean);
          const key = parts.pop();
          if (!key) throw new Error('no key given');
          const mods = parts.map((p) => {
            const m = MODIFIERS[p.toLowerCase()];
            if (!m) throw new Error(`unknown modifier "${p}"`);
            return m;
          });
          const args = [...mods.flatMap((m) => ['-M', m]), '-k', key, ...mods.reverse().flatMap((m) => ['-m', m])];
          await run('wtype', args);
          return text(`Pressed ${keys}.`);
        },
      ),
      tool('list_windows', 'List open windows: title, app, workspace, and an address for focus_window.', {}, async () => {
        type C = { address: string; title: string; class: string; workspace: { id: number; name: string }; focusHistoryID: number; mapped: boolean };
        const cs = (await hyprJson<C[]>('clients')).filter((c) => c.mapped);
        const lines = cs
          .sort((a, b) => a.focusHistoryID - b.focusHistoryID)
          .map((c) => `${c.address}  [ws ${c.workspace.name}]  ${c.class} — ${c.title}${c.focusHistoryID === 0 ? '  (focused)' : ''}`);
        return text(lines.join('\n') || 'No windows.');
      }),
      tool('focus_window', 'Bring a window to the front (switching workspace if needed).', { address: z.string().regex(/^0x[0-9a-f]+$/i) }, async ({ address }) => {
        await run('hyprctl', ['dispatch', 'focuswindow', `address:${address}`]);
        return text(`Focused ${address}.`);
      }),
      tool('open_url', 'Open a web address in the default browser.', { url: z.string().url().refine((u) => /^https?:\/\//.test(u), 'http(s) only') }, async ({ url }) => {
        await run('xdg-open', [url]);
        return text(`Opened ${url}.`);
      }),
      tool(
        'open_app',
        'Start an application by its command name (e.g. "firefox", "code", "nautilus").',
        { command: z.string().regex(/^[\w.+-]+$/, 'a single program name, no arguments or shell syntax') },
        async ({ command }) => {
          await run('hyprctl', ['dispatch', 'exec', command]);
          return text(`Started ${command}.`);
        },
      ),
      tool('notify', 'Show a desktop notification.', { title: z.string().max(120), body: z.string().max(500).default('') }, async ({ title, body }) => {
        await run('notify-send', ['-a', 'Eyecandy', title, body]);
        return text('Notification shown.');
      }),
    ],
  });
}
