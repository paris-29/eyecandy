// Installed builds use the user's own Claude Code (they need it for the login anyway)
// instead of shipping the SDK's 400 MB copy. Dev runs from the repo keep the SDK's own.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

let found: string | null | undefined;

/** The Claude Code executable to use, or undefined for the SDK's bundled one. */
export function claudeExecutable(): string | undefined {
  if (!process.env.EYECANDY_BUNDLED) return undefined;
  if (found !== undefined) return found ?? undefined;
  const names = process.platform === 'win32' ? ['claude.exe', 'claude.cmd'] : ['claude'];
  const dirs = [
    process.env.EYECANDY_CLAUDE_DIR,
    join(homedir(), '.local', 'bin'),
    join(homedir(), '.claude', 'local'),
    ...(process.env.PATH ?? '').split(delimiter),
    process.platform === 'win32' ? join(process.env.APPDATA ?? '', 'npm') : '/usr/local/bin',
  ].filter((d): d is string => !!d);
  for (const d of dirs) for (const n of names) {
    const p = join(d, n);
    if (existsSync(p)) return (found = p);
  }
  found = null;
  throw new Error('Claude Code was not found. Install it (https://claude.com/claude-code), log in once with `claude`, then reopen her chat.');
}
