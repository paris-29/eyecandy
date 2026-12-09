// Release builds: the agent sidecar as one ESM file plus its two native dependencies,
// staged in apps/shell/resources/agent (bundled into the installers as a Tauri resource).
// The shell runs it with the user's Node (22+) when the repo is not there.
//   node scripts/bundle.mjs
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkgDir = join(here, '..');
const out = join(pkgDir, '../../apps/shell/resources/agent');
// Exact installed versions of the native pieces (their platform packages come with them).
// Read from node_modules directly: some packages do not export ./package.json.
const version = (name) => JSON.parse(readFileSync(join(realpathSync(join(pkgDir, 'node_modules', name)), 'package.json'), 'utf8')).version;
const NATIVE = ['@anthropic-ai/claude-agent-sdk', 'sherpa-onnx-node'];

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'README.md'), 'Staged by packages/agent/scripts/bundle.mjs for the installers (Tauri resource). Only this file is committed.\n');
await build({
  entryPoints: [join(pkgDir, 'src/index.ts')],
  outfile: join(out, 'index.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: NATIVE,
  // Bundled CommonJS dependencies may call require().
  banner: { js: "import { createRequire as __ecRequire } from 'node:module'; const require = __ecRequire(import.meta.url);" },
  logLevel: 'info',
});
const deps = Object.fromEntries(NATIVE.map((n) => [n, version(n)]));
writeFileSync(join(out, 'package.json'), JSON.stringify({ name: 'eyecandy-agent', private: true, type: 'module', dependencies: deps }, null, 2));
// npm (not pnpm): a flat node_modules with this platform's optional binaries.
execFileSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock', '--loglevel=error'], {
  cwd: out,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
// The SDK's own Claude Code binary (~400 MB) is not shipped: installed builds use the
// user's Claude Code (EYECANDY_BUNDLED, src/claudeBin.ts).
for (const dir of readdirSync(join(out, 'node_modules/@anthropic-ai'))) {
  if (dir.startsWith('claude-agent-sdk-')) rmSync(join(out, 'node_modules/@anthropic-ai', dir), { recursive: true, force: true });
}
console.log(`agent bundled into ${out} (${Object.entries(deps).map(([k, v]) => `${k}@${v}`).join(', ')})`);
