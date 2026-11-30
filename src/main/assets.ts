// Downloads the native engines (whisper.cpp, llama.cpp, Piper) and the models
// into userData once. Download/unzip helpers adapted from MindScript (MIT,
// Copyright (c) 2026 lutfi0, https://github.com/lutfi0/MindScript).
import { app } from 'electron';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  fileNameFromUrl,
  LLAMA_ZIP,
  PIPER_ZIP,
  voiceFor,
  voiceUrls,
  WHISPER_ZIP,
} from '../core/catalog';
import { AssetState, Settings } from '../shared/types';

const CUDA_DLLS = ['cudart64_12.dll', 'cublas64_12.dll', 'cublasLt64_12.dll'];
const LLAMA_KEEP = /^(llama-server(-impl)?\.(exe|dll)|llama-common\.dll|llama\.dll|mtmd\.dll|ggml.*\.dll|libomp\.dll|LICENSE.*)$/i;

function root(...parts: string[]): string {
  return path.join(app.getPath('userData'), ...parts);
}

export const paths = {
  whisperDir: () => root('engines', 'whisper'),
  llamaDir: () => root('engines', 'llama'),
  piperDir: () => root('engines', 'piper'),
  models: () => root('models'),
  voices: () => root('voices'),
  tts: () => root('tts-out'),
};

export function whisperExe(): string | null {
  const exe = path.join(paths.whisperDir(), 'whisper-server.exe');
  return fs.existsSync(exe) && CUDA_DLLS.every((f) => fs.existsSync(path.join(paths.whisperDir(), f))) ? exe : null;
}

export function llamaExe(): string | null {
  const exe = path.join(paths.llamaDir(), 'llama-server.exe');
  return fs.existsSync(exe) && CUDA_DLLS.every((f) => fs.existsSync(path.join(paths.llamaDir(), f))) ? exe : null;
}

function findFile(dir: string, name: string): string | null {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === name) return p;
    if (entry.isDirectory()) {
      const found = findFile(p, name);
      if (found) return found;
    }
  }
  return null;
}

export function piperExe(): string | null {
  return findFile(paths.piperDir(), 'piper.exe');
}

export function whisperModelPath(s: Settings): string {
  return path.join(paths.models(), fileNameFromUrl(s.models.whisperUrl));
}

export function llmModelPath(s: Settings): string {
  return path.join(paths.models(), fileNameFromUrl(s.models.llmUrl));
}

export function voicePath(lang: string): string | null {
  const voice = voiceFor(lang);
  return voice ? path.join(paths.voices(), `${voice.name}.onnx`) : null;
}

function hasFile(p: string | null, minBytes = 1024 * 1024): boolean {
  return !!p && fs.existsSync(p) && fs.statSync(p).size >= minBytes;
}

function voiceReady(lang: string): boolean {
  const p = voicePath(lang);
  return hasFile(p) && hasFile(`${p}.json`, 100);
}

export function assetStates(s: Settings): AssetState[] {
  const list: AssetState[] = [
    { id: 'whisperEngine', label: 'Konuşma tanıma motoru (whisper.cpp)', size: '~690 MB', ready: !!whisperExe() },
    { id: 'llamaEngine', label: 'Çeviri motoru (llama.cpp)', size: '~280 MB', ready: !!llamaExe() },
    { id: 'whisperModel', label: `Konuşma modeli (${fileNameFromUrl(s.models.whisperUrl)})`, size: '~1,6 GB', ready: hasFile(whisperModelPath(s), 50 * 1024 * 1024) },
    { id: 'llmModel', label: `Çeviri modeli (${fileNameFromUrl(s.models.llmUrl)})`, size: '~7 GB', ready: hasFile(llmModelPath(s), 100 * 1024 * 1024) },
  ];
  if (s.speak.enabled) {
    list.push({ id: 'piperEngine', label: 'Seslendirme motoru (Piper)', size: '~22 MB', ready: !!piperExe() });
    list.push({ id: 'voice', label: `Ses (${voiceFor(s.speak.target)?.name ?? 'bu dil için ses yok'})`, size: '~60 MB', ready: voiceReady(s.speak.target) });
  }
  return list;
}

export async function downloadFile(url: string, dest: string, onProgress: (frac: number) => void): Promise<void> {
  const STALL_MS = 60_000;
  const controller = new AbortController();
  let lastActivity = Date.now();
  const watchdog = setInterval(() => {
    if (Date.now() - lastActivity > STALL_MS) controller.abort();
  }, 5_000);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  const out = fs.createWriteStream(part);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} — ${url}`);
    const total = Number(res.headers.get('content-length')) || 0;
    let received = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      lastActivity = Date.now();
      received += value.byteLength;
      if (!out.write(Buffer.from(value))) await new Promise<void>((r) => out.once('drain', () => r()));
      if (total > 0) onProgress(received / total);
    }
    await new Promise<void>((resolve, reject) => {
      out.end(resolve);
      out.on('error', reject);
    });
    if (received === 0) throw new Error(`boş yanıt — ${url}`);
    fs.renameSync(part, dest);
  } finally {
    clearInterval(watchdog);
    if (!out.closed) out.destroy();
    fs.rmSync(part, { force: true });
  }
}

/** Unpacks a zip with Windows' bundled bsdtar (optionally only some members). */
function unzip(zip: string, dest: string, members: string[] = []): Promise<void> {
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  fs.mkdirSync(dest, { recursive: true });
  return new Promise((resolve, reject) => {
    const child = spawn(tar, ['-xf', zip, '-C', dest, ...members], { windowsHide: true, stdio: 'ignore' });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`tar çıkış kodu ${code}`))));
  });
}

async function installZip(
  url: string,
  dest: string,
  onProgress: (f: number) => void,
  pick: (extracted: string, staged: string) => void,
): Promise<void> {
  const tmp = `${dest}.tmp`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  try {
    const zip = path.join(tmp, 'pkg.zip');
    await downloadFile(url, zip, onProgress);
    const extracted = path.join(tmp, 'x');
    await unzip(zip, extracted);
    fs.rmSync(zip, { force: true });
    const staged = path.join(tmp, 'staged');
    fs.mkdirSync(staged, { recursive: true });
    pick(extracted, staged);
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(staged, dest);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function moveAll(fromDir: string, toDir: string, keep: (name: string) => boolean = () => true): void {
  for (const name of fs.readdirSync(fromDir)) {
    if (keep(name)) fs.renameSync(path.join(fromDir, name), path.join(toDir, name));
  }
}

export interface Step {
  label: string;
  run: (onProgress: (f: number) => void) => Promise<void>;
}

/** The download steps still missing for the current settings. */
export function missingSteps(s: Settings): Step[] {
  const steps: Step[] = [];
  const done = new Set(assetStates(s).filter((a) => a.ready).map((a) => a.id));
  if (!done.has('whisperEngine')) {
    steps.push({
      label: 'Konuşma tanıma motoru indiriliyor',
      run: (p) =>
        installZip(WHISPER_ZIP, paths.whisperDir(), p, (x, staged) => {
          const exe = findFile(x, 'whisper-server.exe');
          if (!exe) throw new Error('whisper-server.exe arşivde bulunamadı');
          moveAll(path.dirname(exe), staged, (n) => /\.(exe|dll)$/i.test(n) || /^license/i.test(n));
        }),
    });
  }
  if (!done.has('llamaEngine')) {
    steps.push({
      label: 'Çeviri motoru indiriliyor',
      run: async (p) => {
        await installZip(LLAMA_ZIP, paths.llamaDir(), p, (x, staged) => {
          const exe = findFile(x, 'llama-server.exe');
          if (!exe) throw new Error('llama-server.exe arşivde bulunamadı');
          moveAll(path.dirname(exe), staged, (n) => LLAMA_KEEP.test(n));
        });
        // The CUDA runtime DLLs are the same ones whisper.cpp ships; reuse them
        // instead of downloading another ~390 MB.
        for (const f of CUDA_DLLS) {
          const src = path.join(paths.whisperDir(), f);
          const dst = path.join(paths.llamaDir(), f);
          if (!fs.existsSync(src)) throw new Error(`${f} bulunamadı (önce konuşma motoru kurulmalı)`);
          try {
            fs.linkSync(src, dst);
          } catch {
            fs.copyFileSync(src, dst);
          }
        }
      },
    });
  }
  if (!done.has('whisperModel')) {
    steps.push({ label: 'Konuşma modeli indiriliyor', run: (p) => downloadFile(s.models.whisperUrl, whisperModelPath(s), p) });
  }
  if (!done.has('llmModel')) {
    steps.push({ label: 'Çeviri modeli indiriliyor (büyük dosya)', run: (p) => downloadFile(s.models.llmUrl, llmModelPath(s), p) });
  }
  if (s.speak.enabled && !done.has('piperEngine')) {
    steps.push({
      label: 'Seslendirme motoru indiriliyor',
      run: (p) => installZip(PIPER_ZIP, paths.piperDir(), p, (x, staged) => moveAll(x, staged)),
    });
  }
  if (s.speak.enabled && !done.has('voice')) {
    const voice = voiceFor(s.speak.target);
    const dest = voicePath(s.speak.target);
    if (voice && dest) {
      const urls = voiceUrls(voice);
      steps.push({
        label: `Ses indiriliyor (${voice.name})`,
        run: async (p) => {
          await downloadFile(urls.json, `${dest}.json`, () => undefined);
          await downloadFile(urls.onnx, dest, p);
        },
      });
    }
  }
  return steps;
}
