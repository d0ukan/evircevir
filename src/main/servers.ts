// Native engine processes. whisper-server, llama-server and the Python voice
// server stay warm on local ports; Piper runs as one long-lived process fed a
// line of text at a time.
// Server lifecycle adapted from MindScript (MIT, Copyright (c) 2026 lutfi0).
import { ChildProcess, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { encodeWav16 } from '../core/audio';
import { normalizeLang } from '../core/languages';

function background(child: ChildProcess): void {
  if (!child.pid) return;
  try {
    os.setPriority(child.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL);
  } catch {
    /* exited already */
  }
}

class ServerProcess {
  private child: ChildProcess | null = null;
  private logLines: string[] = [];

  constructor(
    private readonly name: string,
    readonly port: number,
    private readonly healthTimeoutMs: number,
  ) {}

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  get running(): boolean {
    return !!this.child;
  }

  async start(exe: string, args: string[], env?: NodeJS.ProcessEnv): Promise<void> {
    this.stop();
    const child = spawn(exe, args, { cwd: path.dirname(exe), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    background(child);
    this.child = child;
    this.logLines = [];
    const onData = (buf: Buffer) => {
      for (const line of buf.toString('utf8').split(/\r?\n/)) {
        if (!line.trim()) continue;
        this.logLines.push(line);
        if (this.logLines.length > 200) this.logLines.shift();
      }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('exit', () => {
      if (this.child === child) this.child = null;
    });
    try {
      await this.waitHealthy();
    } catch (err) {
      const tail = this.logLines.slice(-8).join(' | ');
      this.stop();
      throw new Error(`${this.name} başlatılamadı: ${(err as Error).message}${tail ? ` — ${tail}` : ''}`);
    }
  }

  private async waitHealthy(): Promise<void> {
    const deadline = Date.now() + this.healthTimeoutMs;
    for (;;) {
      if (!this.child) throw new Error('süreç kapandı');
      try {
        const res = await fetch(`${this.url}/health`, { signal: AbortSignal.timeout(2000) });
        if (res.ok) return;
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) throw new Error('zaman aşımı');
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  stop(): void {
    const child = this.child;
    this.child = null;
    if (child && !child.killed) {
      try {
        child.kill();
      } catch {
        /* gone */
      }
    }
  }
}

export interface Transcript {
  text: string;
  lang: string | null;
}

export class Whisper {
  private readonly proc = new ServerProcess('whisper-server', 17995, 90_000);

  start(exe: string, model: string): Promise<void> {
    if (!fs.existsSync(model)) throw new Error(`model dosyası yok: ${model}`);
    return this.proc.start(exe, ['-m', model, '--host', '127.0.0.1', '--port', String(this.proc.port), '-t', '4']);
  }

  stop(): void {
    this.proc.stop();
  }

  /** language: an ISO code, or null to let Whisper detect it. */
  async transcribe(audio: Float32Array, language: string | null): Promise<Transcript> {
    const form = new FormData();
    form.append('file', new Blob([encodeWav16(audio) as BlobPart], { type: 'audio/wav' }), 'audio.wav');
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0.0');
    form.append('language', language ?? 'auto');
    const res = await fetch(`${this.proc.url}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`whisper HTTP ${res.status}`);
    const body = (await res.json()) as { text?: string; language?: string; detected_language?: string; error?: string };
    if (body.error) throw new Error(`whisper: ${body.error}`);
    return {
      text: (body.text ?? '').trim(),
      lang: normalizeLang(body.detected_language ?? body.language) ?? language,
    };
  }
}

export class Llama {
  private readonly proc = new ServerProcess('llama-server', 17996, 180_000);

  start(exe: string, model: string): Promise<void> {
    if (!fs.existsSync(model)) throw new Error(`model dosyası yok: ${model}`);
    return this.proc.start(exe, [
      '-m', model,
      '--host', '127.0.0.1',
      '--port', String(this.proc.port),
      '-ngl', '999',
      '-c', '8192',
      '-np', '2',
      '-t', '4',
      '-fa', 'on',
      '--no-webui',
    ]);
  }

  stop(): void {
    this.proc.stop();
  }

  async complete(prompt: string): Promise<string> {
    const res = await fetch(`${this.proc.url}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.1,
        max_tokens: 300,
        stream: false,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`llama HTTP ${res.status}`);
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return body.choices?.[0]?.message?.content ?? '';
  }
}

/**
 * Piper text-to-speech. With --output_dir it reads one line of text per
 * utterance from stdin and prints the path of the WAV it wrote.
 */
export class Piper {
  private child: ChildProcess | null = null;
  private voice: string | null = null;
  private waiting: Array<(file: string | null) => void> = [];
  private buffer = '';
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly outDir: string) {}

  private ensure(exe: string, voice: string, speed: number): ChildProcess {
    const key = `${voice}|${speed}`;
    if (this.child && this.voice === key) return this.child;
    this.stop();
    fs.rmSync(this.outDir, { recursive: true, force: true });
    fs.mkdirSync(this.outDir, { recursive: true });
    // Piper's length scale is the inverse of speed.
    const scale = (1 / Math.min(1.5, Math.max(0.5, speed))).toFixed(2);
    const child = spawn(exe, ['--model', voice, '--output_dir', this.outDir, '--sentence_silence', '0.1', '--length_scale', scale], {
      cwd: path.dirname(exe),
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stdout?.on('data', (buf: Buffer) => {
      this.buffer += buf.toString('utf8');
      let nl: number;
      while ((nl = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        if (line.toLowerCase().endsWith('.wav')) this.waiting.shift()?.(line);
      }
    });
    child.stderr?.on('data', () => undefined);
    child.on('exit', () => {
      if (this.child === child) {
        this.child = null;
        for (const w of this.waiting.splice(0)) w(null);
      }
    });
    this.child = child;
    this.voice = key;
    return child;
  }

  /** Synthesizes one utterance; resolves to WAV bytes. Calls run one at a time. */
  speak(exe: string, voice: string, text: string, speed = 1): Promise<Uint8Array> {
    const run = async (): Promise<Uint8Array> => {
      const child = this.ensure(exe, voice, speed);
      const file = await new Promise<string | null>((resolve) => {
        const timer = setTimeout(() => {
          const i = this.waiting.indexOf(done);
          if (i >= 0) this.waiting.splice(i, 1);
          resolve(null);
        }, 20_000);
        const done = (f: string | null) => {
          clearTimeout(timer);
          resolve(f);
        };
        this.waiting.push(done);
        child.stdin?.write(`${text.replace(/\s+/g, ' ').trim()}\n`);
      });
      if (!file) throw new Error('Piper ses üretemedi');
      const full = path.isAbsolute(file) ? file : path.join(this.outDir, file);
      const wav = new Uint8Array(fs.readFileSync(full));
      fs.rmSync(full, { force: true });
      return wav;
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  stop(): void {
    const child = this.child;
    this.child = null;
    this.voice = null;
    for (const w of this.waiting.splice(0)) w(null);
    if (child && !child.killed) {
      try {
        child.stdin?.end();
        child.kill();
      } catch {
        /* gone */
      }
    }
  }
}

export interface VoiceRequest {
  engine: 'kokoro' | 'clone';
  text: string;
  lang: string;
  voice: string;
  speed: number;
  /** clone: the WAV sample of the voice to speak in */
  ref: string;
}

/** Local Python server (tts/server.py) for the natural and the cloned voices. */
export class VoiceServer {
  // The first start of the clone engine moves ~3 GB of weights onto the GPU.
  private readonly proc = new ServerProcess('ses sunucusu', 17997, 300_000);
  private key = '';
  private starting: Promise<void> | null = null;
  private chain: Promise<unknown> = Promise.resolve();

  get running(): boolean {
    return this.proc.running;
  }

  /** Starts the server with `preload` warmed up; no-op when already running that way. */
  async ensure(
    python: string,
    script: string,
    kokoro: { model: string; voices: string },
    preload: string,
    ref: string,
    env: NodeJS.ProcessEnv,
  ): Promise<void> {
    const key = `${python}|${preload}`;
    // A start already under way (or done) for the same setup: wait for that one.
    if (this.proc.running && this.key === key && this.starting) return this.starting;
    this.key = key;
    const starting = this.proc.start(
      python,
      [script, '--port', String(this.proc.port), '--kokoro-model', kokoro.model, '--kokoro-voices', kokoro.voices, '--preload', preload, '--ref', ref],
      env,
    );
    this.starting = starting;
    try {
      await starting;
    } catch (err) {
      if (this.starting === starting) this.starting = null;
      throw err;
    }
  }

  /** One utterance as WAV bytes; calls run in order. */
  speak(req: VoiceRequest): Promise<Uint8Array> {
    const run = async (): Promise<Uint8Array> => {
      const res = await fetch(`${this.proc.url}/tts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(req),
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new Error(`ses sunucusu: ${(await res.text()).slice(0, 200)}`);
      return new Uint8Array(await res.arrayBuffer());
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  stop(): void {
    this.key = '';
    this.starting = null;
    this.proc.stop();
  }
}
