// Downloads the native engines (whisper.cpp, llama.cpp, Piper) and the models
// into userData once. Download/unzip helpers adapted from MindScript (MIT,
// Copyright (c) 2026 lutfi0, https://github.com/lutfi0/MindScript).
import { app } from 'electron';
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  fileNameFromUrl,
  KOKORO_MODEL_URL,
  KOKORO_VOICES_URL,
  LLAMA_ZIP,
  ttsEngineFor,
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
  py: () => root('engines', 'tts-py'),
  kokoro: () => root('models', 'kokoro'),
  hf: () => root('models', 'hf'),
  tmp: () => root('tmp'),
  myVoice: () => root('voices', 'my-voice.wav'),
};

/** tts/server.py, outside app.asar so Python can read it. */
export function ttsScript(): string {
  return path.join(app.getAppPath().replace(/app\.asar$/, 'app.asar.unpacked'), 'tts', 'server.py');
}

export function pythonExe(): string {
  return path.join(paths.py(), 'Scripts', 'python.exe');
}

export const kokoroFiles = () => ({
  model: path.join(paths.kokoro(), fileNameFromUrl(KOKORO_MODEL_URL)),
  voices: path.join(paths.kokoro(), fileNameFromUrl(KOKORO_VOICES_URL)),
});

/** Keeps pip's downloads, temp files and Hugging Face caches on the data drive. */
export function pyEnv(): NodeJS.ProcessEnv {
  fs.mkdirSync(paths.tmp(), { recursive: true });
  return {
    ...process.env,
    TMP: paths.tmp(),
    TEMP: paths.tmp(),
    PIP_CACHE_DIR: root('cache', 'pip'),
    HF_HOME: paths.hf(),
    TORCH_HOME: root('cache', 'torch'),
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    PIP_DISABLE_PIP_VERSION_CHECK: '1',
  };
}

const marker = (name: string) => path.join(paths.py(), `.${name}-ok`);
const cloneMarker = (variant: string) => path.join(paths.hf(), `.chatterbox-${variant}-ok`);
const cloneVariant = (lang: string) => (lang === 'en' ? 'en' : 'multi');

/** The natural-voice engine the current settings need, if any. */
function naturalEngine(s: Settings): 'kokoro' | 'clone' | null {
  if (!s.speak.enabled) return null;
  const e = ttsEngineFor(s.speak.engine, s.speak.target);
  return e === 'piper' ? null : e;
}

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
  if (s.speak.enabled && ttsEngineFor(s.speak.engine, s.speak.target) === 'piper') {
    list.push({ id: 'piperEngine', label: 'Seslendirme motoru (Piper)', size: '~22 MB', ready: !!piperExe() });
    list.push({ id: 'voice', label: `Ses (${voiceFor(s.speak.target)?.name ?? 'bu dil için ses yok'})`, size: '~60 MB', ready: voiceReady(s.speak.target) });
  }
  const natural = naturalEngine(s);
  if (natural) {
    list.push({ id: 'ttsRuntime', label: 'Doğal ses altyapısı (Python ortamı)', size: '~150 MB', ready: fs.existsSync(marker('base')) });
  }
  if (natural === 'kokoro') {
    const k = kokoroFiles();
    list.push({ id: 'kokoroModel', label: 'Doğal ses modeli (Kokoro)', size: '~340 MB', ready: hasFile(k.model, 50 * 1024 * 1024) && hasFile(k.voices) });
  }
  if (natural === 'clone') {
    list.push({ id: 'cloneRuntime', label: 'Ses klonlama altyapısı (PyTorch + CUDA)', size: '~3,5 GB', ready: fs.existsSync(marker('clone')) });
    const v = cloneVariant(s.speak.target);
    list.push({ id: 'cloneModel', label: `Ses klonlama modeli (Chatterbox${v === 'en' ? '' : ' çok dilli'})`, size: '~3 GB', ready: fs.existsSync(cloneMarker(v)) });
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

/** Runs a command; rejects with the tail of its output when it fails. */
function run(exe: string, args: string[], onLine: (line: string) => void = () => undefined): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { env: pyEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const tail: string[] = [];
    const take = (buf: Buffer) => {
      for (const line of buf.toString('utf8').split(/\r?\n/)) {
        if (!line.trim()) continue;
        tail.push(line);
        if (tail.length > 30) tail.shift();
        onLine(line);
      }
    };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve(tail.join('\n')) : reject(new Error(`${path.basename(exe)} çıkış kodu ${code}: ${tail.slice(-4).join(' | ')}`)),
    );
  });
}

/** A Python 3.10–3.12 to build the voice environment from. */
function findPython(): { exe: string; args: string[] } | null {
  const candidates: Array<{ exe: string; args: string[] }> = [
    { exe: 'py', args: ['-3.11'] },
    { exe: 'py', args: ['-3.12'] },
    { exe: 'py', args: ['-3.10'] },
    { exe: 'python', args: [] },
  ];
  for (const c of candidates) {
    const r = spawnSync(c.exe, [...c.args, '-c', 'import sys;print(sys.version_info[0]*100+sys.version_info[1])'], { windowsHide: true, encoding: 'utf8' });
    const v = Number((r.stdout ?? '').trim());
    if (r.status === 0 && v >= 310 && v <= 312) return c;
  }
  return null;
}

function pip(args: string[], onLine?: (line: string) => void): Promise<string> {
  return run(pythonExe(), ['-m', 'pip', 'install', '--progress-bar', 'off', ...args], onLine);
}

/** Moves the progress bar along as pip reports each package it fetches. */
function pipProgress(p: (f: number) => void, expected: number, from = 0, to = 1): (line: string) => void {
  let seen = 0;
  return (line) => {
    if (/^(Collecting|Downloading|Installing)/.test(line.trim())) {
      seen++;
      p(from + (to - from) * Math.min(0.98, seen / expected));
    }
  };
}

function naturalSteps(s: Settings, done: Set<string>): Step[] {
  const steps: Step[] = [];
  const natural = naturalEngine(s);
  if (natural && !done.has('ttsRuntime')) {
    steps.push({
      label: 'Doğal ses altyapısı kuruluyor',
      run: async (p) => {
        if (!fs.existsSync(pythonExe())) {
          const py = findPython();
          if (!py) throw new Error("Python 3.10–3.12 bulunamadı. python.org'dan Python 3.11 kurup tekrar dene");
          await run(py.exe, [...py.args, '-m', 'venv', paths.py()]);
        }
        p(0.1);
        await pip(['--upgrade', 'pip'], pipProgress(p, 3, 0.1, 0.2));
        // kokoro-onnx 0.4.9 reads the v1.0 voices; it pins numpy 2 only on
        // paper, and Chatterbox needs numpy 1, so its dependencies are listed here.
        await pip(['--no-deps', 'kokoro-onnx==0.4.9'], pipProgress(p, 2, 0.2, 0.3));
        await pip(['phonemizer-fork>=3.3.2', 'espeakng-loader', 'colorlog', 'onnxruntime', 'soundfile', 'numpy<2'], pipProgress(p, 25, 0.3, 1));
        fs.writeFileSync(marker('base'), new Date().toISOString());
      },
    });
  }
  if (natural === 'kokoro' && !done.has('kokoroModel')) {
    const k = kokoroFiles();
    steps.push({
      label: 'Doğal ses modeli indiriliyor (Kokoro)',
      run: async (p) => {
        await downloadFile(KOKORO_VOICES_URL, k.voices, (f) => p(f * 0.08));
        await downloadFile(KOKORO_MODEL_URL, k.model, (f) => p(0.08 + f * 0.92));
      },
    });
  }
  if (natural === 'clone' && !done.has('cloneRuntime')) {
    steps.push({
      label: 'Ses klonlama altyapısı kuruluyor (büyük, birkaç dakika)',
      run: async (p) => {
        await pip(['chatterbox-tts==0.1.7', 'numpy<2'], pipProgress(p, 120, 0, 0.6));
        // PyPI only has the CPU build of PyTorch for Windows; swap in the CUDA
        // one at the exact versions chatterbox pinned.
        const out = await run(pythonExe(), ['-c', 'import torch,torchaudio;print(torch.__version__.split("+")[0], torchaudio.__version__.split("+")[0], torch.cuda.is_available())']);
        const [torch, torchaudio, cuda] = (out.split('\n').pop() ?? '').trim().split(/\s+/);
        if (cuda !== 'True') {
          await pip(
            [`torch==${torch}`, `torchaudio==${torchaudio}`, '--index-url', 'https://download.pytorch.org/whl/cu126', '--force-reinstall', '--no-deps'],
            pipProgress(p, 4, 0.6, 1),
          );
        }
        fs.writeFileSync(marker('clone'), new Date().toISOString());
      },
    });
  }
  if (natural === 'clone' && !done.has('cloneModel')) {
    const v = cloneVariant(s.speak.target);
    steps.push({
      label: 'Ses klonlama modeli indiriliyor (Chatterbox)',
      run: async (p) => {
        p(0.05);
        let lines = 0;
        await run(pythonExe(), [ttsScript(), '--download', `clone-${v}`], () => p(Math.min(0.95, 0.05 + ++lines * 0.02)));
        fs.mkdirSync(paths.hf(), { recursive: true });
        fs.writeFileSync(cloneMarker(v), new Date().toISOString());
      },
    });
  }
  return steps;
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
  const usesPiper = s.speak.enabled && ttsEngineFor(s.speak.engine, s.speak.target) === 'piper';
  if (usesPiper && !done.has('piperEngine')) {
    steps.push({
      label: 'Seslendirme motoru indiriliyor',
      run: (p) => installZip(PIPER_ZIP, paths.piperDir(), p, (x, staged) => moveAll(x, staged)),
    });
  }
  if (usesPiper && !done.has('voice')) {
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
  return [...steps, ...naturalSteps(s, done)];
}
