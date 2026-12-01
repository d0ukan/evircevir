import { app } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { DEFAULT_LLM_URL, DEFAULT_WHISPER_URL } from '../core/catalog';
import { Settings } from '../shared/types';

export const DEFAULT_SETTINGS: Settings = {
  listen: { enabled: true, target: 'tr' },
  speak: {
    enabled: false,
    source: 'tr',
    target: 'en',
    micDeviceId: 'default',
    outputDevice: 'CABLE Input',
    monitor: false,
    showSubtitle: true,
    engine: 'piper',
    kokoroVoice: 'af_heart',
    speed: 1,
  },
  overlay: { fontSize: 26, showOriginal: true, lines: 2 },
  vad: { silenceMs: 600, maxSegmentMs: 9000, threshold: 0.008 },
  models: { whisperUrl: DEFAULT_WHISPER_URL, llmUrl: DEFAULT_LLM_URL },
};

function file(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

type Plain = Record<string, unknown>;

function merge<T>(base: T, patch: unknown): T {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return base;
  const out: Plain = { ...(base as Plain) };
  for (const [key, value] of Object.entries(patch as Plain)) {
    if (!(key in out)) continue;
    const current = out[key];
    if (current && typeof current === 'object' && !Array.isArray(current)) out[key] = merge(current, value);
    else if (typeof value === typeof current) out[key] = value;
  }
  return out as T;
}

export function loadSettings(): Settings {
  try {
    return merge(DEFAULT_SETTINGS, JSON.parse(fs.readFileSync(file(), 'utf8')));
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(current: Settings, patch: unknown): Settings {
  const next = merge(current, patch);
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(next, null, 2));
  return next;
}
