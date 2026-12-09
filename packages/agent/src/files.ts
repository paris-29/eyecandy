// Files for @-mentions in the chat: the project's files (git's list when it is a repo,
// otherwise a bounded walk that skips build and dependency folders), ranked by how well
// their path matches what you typed after "@".

import { execFile } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';

const SKIP = new Set(['node_modules', '.git', 'target', 'dist', 'build', '.next', '.cache', '__pycache__', '.venv', 'venv', '.turbo']);
const MAX_FILES = 20_000;
const cache = new Map<string, { at: number; files: string[] }>();

function gitFiles(cwd: string): Promise<string[] | null> {
  return new Promise((resolve) => {
    execFile('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd, maxBuffer: 32 * 1024 * 1024, timeout: 4000 }, (err, out) =>
      resolve(err ? null : out.split('\n').filter(Boolean).slice(0, MAX_FILES)),
    );
  });
}

async function walk(root: string): Promise<string[]> {
  const out: string[] = [];
  const queue: Array<[string, number]> = [[root, 0]];
  while (queue.length && out.length < MAX_FILES) {
    const [dir, depth] = queue.shift()!;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.name.startsWith('.') && e.name !== '.github') continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP.has(e.name) && depth < 8) queue.push([p, depth + 1]);
      } else out.push(relative(root, p));
    }
  }
  return out;
}

async function listFiles(cwd: string): Promise<string[]> {
  const hit = cache.get(cwd);
  if (hit && Date.now() - hit.at < 15_000) return hit.files;
  const files = (await gitFiles(cwd)) ?? (await walk(cwd));
  cache.set(cwd, { at: Date.now(), files });
  return files;
}

/** Up to 30 paths for `query`: file-name matches first, then path matches, shorter first. */
export async function findFiles(cwd: string, query: string): Promise<string[]> {
  const files = await listFiles(cwd);
  const q = query.toLowerCase();
  if (!q) return files.filter((f) => !f.includes('/')).slice(0, 30);
  const scored: Array<[number, string]> = [];
  for (const f of files) {
    const lower = f.toLowerCase();
    const name = lower.slice(lower.lastIndexOf('/') + 1);
    let score = -1;
    if (name.startsWith(q)) score = 0;
    else if (name.includes(q)) score = 1;
    else if (lower.includes(q)) score = 2;
    else {
      // Letters in order ("hlts" finds holo.ts).
      let i = 0;
      for (const ch of lower) if (ch === q[i]) i++;
      if (i === q.length) score = 3;
    }
    if (score >= 0) scored.push([score * 1000 + f.length, f]);
  }
  return scored.sort((a, b) => a[0] - b[0]).slice(0, 30).map(([, f]) => f);
}
