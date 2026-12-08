// Voice model files: downloaded on first use into the app's data folder (the same
// folder Tauri's app_data_dir uses), never into the repo.

import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export function voiceDir(): string {
  const base =
    process.platform === 'win32'
      ? (process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'))
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support')
        : (process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'));
  return join(base, 'dev.eyecandy.app', 'voice');
}

const GH = 'https://github.com/k2-fsa/sherpa-onnx/releases/download';

interface Asset {
  label: string;
  /** Path (relative to voiceDir) that exists once the asset is installed. */
  check: string;
  url: string;
  kind: 'file' | 'tar.bz2';
  /** Approximate size in MB, for progress when the server sends no length. */
  mb: number;
}

export const ASR_DIR = 'sherpa-onnx-moonshine-base-en-quantized-2026-02-27';
export const TTS_DIR = 'kokoro-multi-lang-v1_0';

/** Speech detector, speech recognition (Moonshine base, MIT), voice (Kokoro v1.0, Apache-2.0). */
const ASSETS: Asset[] = [
  { label: 'speech detector', check: 'silero_vad.onnx', url: `${GH}/asr-models/silero_vad.onnx`, kind: 'file', mb: 0.6 },
  { label: 'speech recognition', check: `${ASR_DIR}/tokens.txt`, url: `${GH}/asr-models/${ASR_DIR}.tar.bz2`, kind: 'tar.bz2', mb: 111 },
  { label: 'voice', check: `${TTS_DIR}/model.onnx`, url: `${GH}/tts-models/${TTS_DIR}.tar.bz2`, kind: 'tar.bz2', mb: 350 },
];

export function missing(): Asset[] {
  const dir = voiceDir();
  return ASSETS.filter((a) => !existsSync(join(dir, a.check)));
}

/** Downloads whatever is missing. `progress` gets 0..1 over all of it. */
export async function ensureModels(progress: (fraction: number, label: string) => void): Promise<void> {
  const dir = voiceDir();
  mkdirSync(dir, { recursive: true });
  const todo = missing();
  const total = todo.reduce((s, a) => s + a.mb, 0);
  let done = 0;
  for (const a of todo) {
    progress(done / total, a.label);
    const res = await fetch(a.url, { redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`download of ${a.label} failed: HTTP ${res.status}`);
    const size = Number(res.headers.get('content-length')) || a.mb * 1e6;
    let got = 0;
    const counted = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream).on('data', (chunk: Buffer) => {
      got += chunk.length;
      progress((done + (Math.min(got, size) / size) * a.mb) / total, a.label);
    });
    if (a.kind === 'file') {
      const tmp = join(dir, `${a.check}.part`);
      await pipeline(counted, createWriteStream(tmp));
      renameSync(tmp, join(dir, a.check));
    } else {
      const tar = spawn('tar', ['-xj', '-C', dir], { stdio: ['pipe', 'ignore', 'pipe'] });
      let err = '';
      tar.stderr.on('data', (d) => (err += d));
      const exited = new Promise<number>((r) => tar.on('close', (c) => r(c ?? 1)));
      await pipeline(counted, tar.stdin);
      if ((await exited) !== 0) throw new Error(`unpacking ${a.label} failed: ${err.slice(0, 200)}`);
    }
    if (!existsSync(join(dir, a.check))) throw new Error(`${a.label} is incomplete after download`);
    done += a.mb;
  }
  progress(1, 'ready');
}
