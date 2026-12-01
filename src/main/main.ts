import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, screen, session } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { encodeWav16 } from '../core/audio';
import { CLONE_LANGS, KOKORO_LANGS, KOKORO_VOICES, kokoroVoiceFor, ttsEngineFor, VOICES } from '../core/catalog';
import { LANGUAGES } from '../core/languages';
import { AppStatus, DeviceInfo, EngineState, PcmChunk, PlayRequest, Settings, SetupProgress, StreamId, SubtitleLine } from '../shared/types';
import {
  assetStates,
  kokoroFiles,
  llamaExe,
  llmModelPath,
  missingSteps,
  paths,
  piperExe,
  pyEnv,
  pythonExe,
  ttsScript,
  voicePath,
  whisperExe,
  whisperModelPath,
} from './assets';
import { Pipeline } from './pipeline';
import { Llama, Piper, VoiceServer, Whisper } from './servers';
import { loadSettings, saveSettings } from './settings';

const MUTE_SHORTCUT = 'CommandOrControl+Shift+M';

// Keep everything (engines, models, settings, Chromium caches) next to the app
// instead of %APPDATA% on C:. Override with CC_DATA_DIR.
const DATA_DIR =
  process.env.CC_DATA_DIR ||
  (app.isPackaged ? path.join(path.dirname(process.execPath), 'data') : path.join(app.getAppPath(), 'data'));
app.setPath('userData', DATA_DIR);
app.setPath('sessionData', DATA_DIR);
app.setPath('crashDumps', path.join(DATA_DIR, 'crashes'));
// The hidden capture page plays the translated voice without any click on it.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let settings: Settings;
let control: BrowserWindow | null = null;
let overlay: BrowserWindow | null = null;
let capture: BrowserWindow | null = null;
let engine: EngineState = 'stopped';
let message = 'Hazır değil';
let setup: SetupProgress = { active: false, label: '', fraction: 0, error: null };
const logLines: string[] = [];
let speakPaused = false;

const whisper = new Whisper();
const llama = new Llama();
const voiceServer = new VoiceServer();
let piper: Piper;
let pipeline: Pipeline;

/** CC_AUTOSTART debug output, written synchronously so nothing is lost on quit. */
function debug(line: string): void {
  fs.appendFileSync(path.join(DATA_DIR, 'debug.log'), `${new Date().toISOString().slice(11, 19)} ${line}\n`);
}

function log(line: string): void {
  const stamp = new Date().toLocaleTimeString('tr-TR');
  logLines.push(`${stamp}  ${line}`);
  try {
    fs.appendFileSync(path.join(DATA_DIR, 'app.log'), `${new Date().toISOString()}  ${line}\n`);
  } catch {
    /* log file is best effort */
  }
  if (process.env.CC_AUTOSTART) debug(`[log] ${line}`);
  if (logLines.length > 200) logLines.shift();
  pushStatus();
}

function status(): AppStatus {
  return { engine, message, assets: assetStates(settings), setup, log: logLines.slice(-60) };
}

function pushStatus(): void {
  if (control && !control.isDestroyed()) control.webContents.send('status', status());
}

function setEngine(state: EngineState, text: string): void {
  engine = state;
  message = text;
  if (state === 'error') log(`Hata: ${text}`);
  pushStatus();
}

function page(name: string): string {
  return path.join(__dirname, '..', 'renderer', name, 'index.html');
}

function preload(name: string): string {
  return path.join(__dirname, '..', 'preload', `${name}.js`);
}

function createControl(): void {
  control = new BrowserWindow({
    width: 500,
    height: 860,
    minWidth: 440,
    minHeight: 520,
    title: 'Canlı Çeviri',
    backgroundColor: '#0b0d12',
    autoHideMenuBar: true,
    // No Windows title bar: the page draws its own, Windows keeps the
    // minimize / maximize / close buttons on top of it.
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0b0d12', symbolColor: '#8b93a3', height: 40 },
    webPreferences: { preload: preload('control'), contextIsolation: true, sandbox: true },
  });
  void control.loadFile(page('control'));
  control.on('closed', () => {
    control = null;
    app.quit();
  });
}

function overlayBounds(): Electron.Rectangle {
  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.round(Math.min(1400, area.width * 0.8));
  const height = 260;
  return { x: area.x + Math.round((area.width - width) / 2), y: area.y + area.height - height - 24, width, height };
}

function createOverlay(): void {
  overlay = new BrowserWindow({
    ...overlayBounds(),
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    webPreferences: { preload: preload('overlay'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setIgnoreMouseEvents(true);
  overlay.webContents.on('did-finish-load', () => sendOverlayConfig());
  void overlay.loadFile(page('overlay'));
}

function sendOverlayConfig(): void {
  overlay?.webContents.send('config', settings.overlay);
}

function createCapture(): void {
  capture = new BrowserWindow({
    width: 300,
    height: 200,
    show: false,
    webPreferences: { preload: preload('capture'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  void capture.loadFile(page('capture'));
}

function setupPermissions(): void {
  // display-capture: getDisplayMedia (system audio through Windows loopback).
  const allowed = new Set(['media', 'display-capture', 'speaker-selection', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    if (!allowed.has(permission)) log(`İzin reddedildi: ${permission}`);
    callback(allowed.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
  // System audio: the capture page asks for a display stream; answer with the
  // primary screen plus Windows loopback audio (the video track is dropped).
  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      desktopCapturer
        .getSources({ types: ['screen'] })
        .then((sources) => callback({ video: sources[0], audio: 'loopback' }))
        .catch(() => callback({}));
    },
    { useSystemPicker: false },
  );
}

async function runSetup(): Promise<void> {
  if (setup.active) return;
  const steps = missingSteps(settings);
  setup = { active: true, label: '', fraction: 0, error: null };
  try {
    for (const [i, step] of steps.entries()) {
      setup = { ...setup, label: `${i + 1}/${steps.length} — ${step.label}`, fraction: 0 };
      log(step.label);
      pushStatus();
      let last = 0;
      await step.run((f) => {
        if (f - last < 0.005 && f < 1) return;
        last = f;
        setup = { ...setup, fraction: f };
        pushStatus();
      });
    }
    setup = { active: false, label: 'Tüm dosyalar hazır', fraction: 1, error: null };
    log('Kurulum tamamlandı');
  } catch (err) {
    const msg = (err as Error).message;
    setup = { active: false, label: 'İndirme başarısız', fraction: 0, error: msg };
    log(`İndirme hatası: ${msg}`);
  }
  pushStatus();
}

async function startEngine(): Promise<void> {
  if (engine === 'starting' || engine === 'running') return;
  if (!settings.listen.enabled && !settings.speak.enabled) {
    setEngine('error', 'Sistem sesi veya mikrofon çevirisinden en az birini aç');
    return;
  }
  if (missingSteps(settings).length > 0) {
    setEngine('error', 'Önce eksik dosyaları indir');
    return;
  }
  const ttsEngine = ttsEngineFor(settings.speak.engine, settings.speak.target);
  if (settings.speak.enabled && ttsEngine === 'piper' && !voicePath(settings.speak.target)) {
    setEngine('error', 'Seçtiğin hedef dil için ses yok; başka bir dil ya da ses motoru seç');
    return;
  }
  if (settings.speak.enabled && ttsEngine === 'clone' && !fs.existsSync(paths.myVoice())) {
    setEngine('error', 'Kendi sesin için önce "Sesimi kaydet" ile ses örneği kaydet');
    return;
  }
  try {
    setEngine('starting', 'Motorlar ekran kartına yükleniyor…');
    await Promise.all([
      whisper.start(whisperExe()!, whisperModelPath(settings)),
      llama.start(llamaExe()!, llmModelPath(settings)),
      settings.speak.enabled ? ensureVoiceServer(settings.speak.target) : undefined,
    ]);
    overlay?.showInactive();
    sendOverlayConfig();
    const opts = { listen: settings.listen.enabled, speak: settings.speak.enabled, micDeviceId: settings.speak.micDeviceId };
    // userGesture=true: getDisplayMedia needs a user activation.
    const result = (await capture!.webContents.executeJavaScript(`window.__capture.start(${JSON.stringify(opts)})`, true)) as string;
    if (result !== 'ok') throw new Error(result);
    speakPaused = false;
    setEngine('running', 'Dinliyor');
    log('Başladı');
  } catch (err) {
    await stopEngine();
    setEngine('error', (err as Error).message);
  }
}

async function stopEngine(): Promise<void> {
  try {
    await capture?.webContents.executeJavaScript('window.__capture.stop()');
  } catch {
    /* page gone */
  }
  pipeline.stop();
  piper.stop();
  voiceServer.stop();
  overlay?.webContents.send('clear');
  overlay?.hide();
  setEngine('stopped', 'Durduruldu');
}

/** The voice server's warm-up for `lang`, or null when Piper speaks it. */
function preloadFor(lang: string): string | null {
  const e = ttsEngineFor(settings.speak.engine, lang);
  if (e === 'kokoro') return 'kokoro';
  if (e === 'clone') return lang === 'en' ? 'clone-en' : 'clone-multi';
  return null;
}

async function ensureVoiceServer(lang: string): Promise<void> {
  const preload = preloadFor(lang);
  if (!preload) return;
  if (!voiceServer.running) log(preload === 'kokoro' ? 'Doğal ses yükleniyor' : 'Ses klonlama modeli ekran kartına yükleniyor');
  await voiceServer.ensure(pythonExe(), ttsScript(), kokoroFiles(), preload, paths.myVoice(), pyEnv());
}

/** One utterance in the chosen voice engine, as WAV bytes. */
async function synth(text: string, lang: string): Promise<Uint8Array> {
  const e = ttsEngineFor(settings.speak.engine, lang);
  const speed = settings.speak.speed;
  if (e === 'piper') {
    const exe = piperExe();
    const voice = voicePath(lang);
    if (!exe || !voice) throw new Error('Önce seslendirme dosyalarını indir');
    return piper.speak(exe, voice, text, speed);
  }
  if (e === 'clone' && !fs.existsSync(paths.myVoice())) throw new Error('Önce "Sesimi kaydet" ile ses örneği kaydet');
  await ensureVoiceServer(lang);
  const voice = kokoroVoiceFor(lang, settings.speak.kokoroVoice) ?? '';
  return voiceServer.speak({ engine: e, text, lang, voice, speed, ref: paths.myVoice() });
}

function speak(text: string, lang: string): void {
  if (speakPaused) return;
  const started = Date.now();
  synth(text, lang)
    .then((wav) => {
      if (process.env.CC_AUTOSTART) debug(`[tts] ${settings.speak.engine} ${Date.now() - started} ms: ${text}`);
      const req: PlayRequest = { wav, outputDevice: settings.speak.outputDevice, monitor: settings.speak.monitor };
      capture?.webContents.send('play', req);
    })
    .catch((err: Error) => log(`Seslendirme hatası: ${err.message}`));
}

function wireIpc(): void {
  ipcMain.handle('settings:get', () => settings);
  ipcMain.handle('meta:get', () => ({
    languages: LANGUAGES,
    voiceLangs: { piper: VOICES.map((v) => v.lang), kokoro: KOKORO_LANGS, clone: CLONE_LANGS },
    kokoroVoices: KOKORO_VOICES,
    shortcut: 'Ctrl+Shift+M',
  }));
  ipcMain.handle('settings:set', (_e, patch: unknown) => {
    settings = saveSettings(settings, patch);
    sendOverlayConfig();
    pushStatus();
    return settings;
  });
  ipcMain.handle('status:get', () => status());
  ipcMain.handle('setup:run', () => runSetup());
  ipcMain.handle('engine:start', () => startEngine());
  ipcMain.handle('engine:stop', () => stopEngine());
  ipcMain.handle('devices:get', async (): Promise<DeviceInfo> => {
    try {
      return (await capture!.webContents.executeJavaScript('window.__capture.devices()', true)) as DeviceInfo;
    } catch {
      return { inputs: [], outputs: [] };
    }
  });
  ipcMain.handle('speak:test', async () => {
    try {
      const sample: Record<string, string> = {
        en: 'Hello, this is a test of the translated voice.',
        tr: 'Merhaba, bu çevrilmiş sesin bir denemesidir.',
        de: 'Hallo, das ist ein Test der übersetzten Stimme.',
      };
      const wav = await synth(sample[settings.speak.target] ?? sample.en, settings.speak.target);
      capture?.webContents.send('play', { wav, outputDevice: settings.speak.outputDevice, monitor: true } satisfies PlayRequest);
      return 'ok';
    } catch (err) {
      return (err as Error).message;
    }
  });

  let pendingSample: ((s: { rate: number; data: Float32Array }) => void) | null = null;
  ipcMain.on('voice:sample', (_e, s: { rate: number; data: Float32Array }) => {
    pendingSample?.(s);
    pendingSample = null;
  });
  ipcMain.handle('voice:record', async (_e, seconds: number) => {
    const got = new Promise<{ rate: number; data: Float32Array }>((resolve) => (pendingSample = resolve));
    const opts = { micDeviceId: settings.speak.micDeviceId, seconds: Math.min(30, Math.max(6, Number(seconds) || 12)) };
    const r = (await capture!.webContents.executeJavaScript(`window.__capture.record(${JSON.stringify(opts)})`, true)) as string;
    if (r !== 'ok') return r;
    const s = await got;
    let peak = 0;
    for (const v of s.data) peak = Math.max(peak, Math.abs(v));
    if (peak < 0.02) return 'Ses neredeyse hiç gelmedi; doğru mikrofon seçili mi?';
    // Bring quiet recordings up to a steady level (at most 10x).
    const gain = Math.min(10, 0.9 / peak);
    const data = s.data.map((v) => v * gain);
    fs.mkdirSync(path.dirname(paths.myVoice()), { recursive: true });
    fs.writeFileSync(paths.myVoice(), encodeWav16(data, s.rate));
    log(`Ses örneğin kaydedildi (${(data.length / s.rate).toFixed(1)} sn)`);
    return 'ok';
  });
  ipcMain.handle('voice:info', () => {
    const f = paths.myVoice();
    if (!fs.existsSync(f)) return { exists: false, seconds: 0 };
    const buf = fs.readFileSync(f);
    return { exists: true, seconds: Math.round((buf.length - 44) / 2 / buf.readUInt32LE(24)) };
  });
  ipcMain.handle('voice:play', () => {
    const f = paths.myVoice();
    if (!fs.existsSync(f)) return;
    // Only on your own speakers: an empty device name never matches the cable.
    capture?.webContents.send('play', { wav: new Uint8Array(fs.readFileSync(f)), outputDevice: '', monitor: true } satisfies PlayRequest);
  });

  let peak = 0;
  let peakAt = Date.now();
  ipcMain.on('pcm', (_e, chunk: PcmChunk) => {
    if (process.env.CC_AUTOSTART) {
      for (const v of chunk.data) peak = Math.max(peak, Math.abs(v));
      if (Date.now() - peakAt > 2000) {
        debug(`[pcm] ${chunk.stream} rate=${chunk.rate} peak=${peak.toFixed(3)}`);
        peak = 0;
        peakAt = Date.now();
      }
    }
    if (engine === 'running' && !(chunk.stream === 'speak' && speakPaused)) pipeline.push(chunk.stream, chunk.rate, chunk.data);
  });
  ipcMain.on('capture:log', (_e, line: string) => log(line));
  ipcMain.on('play:state', (_e, playing: boolean) => {
    if (process.env.CC_AUTOSTART) debug(`[play] ${playing ? 'başladı' : 'bitti'}`);
    // When the voice is also played on your own speakers, the mic and the
    // system-audio capture would hear it and translate it again.
    const echo = playing && settings.speak.monitor;
    pipeline.streams.speak.muted = echo;
    pipeline.streams.listen.muted = echo;
  });
}

function registerShortcut(): void {
  globalShortcut.register(MUTE_SHORTCUT, () => {
    if (engine !== 'running' || !settings.speak.enabled) return;
    speakPaused = !speakPaused;
    overlay?.webContents.send('paused', speakPaused);
    log(speakPaused ? 'Mikrofon çevirisi duraklatıldı' : 'Mikrofon çevirisi devam ediyor');
  });
}

/** CC_SMOKE=<png path>: print renderer console output, screenshot the control window, quit. */
function smoke(out: string): void {
  app.on('web-contents-created', () => undefined);
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.on('console-message', (e) => console.log(`[renderer] ${e.level}: ${e.message}`));
  }
  setTimeout(() => {
    overlay?.showInactive();
    overlay?.webContents.send('subtitle', { stream: 'listen', id: 1, original: 'Good morning everyone, let us start the meeting.', translation: 'Herkese günaydın, toplantıya başlayalım.', lang: 'en', final: true });
    overlay?.webContents.send('subtitle', { stream: 'speak', id: 1, original: 'Yarın üçte buluşalım.', translation: "Let's meet tomorrow at three.", lang: 'tr', final: true });
    overlay?.webContents.send('level', { stream: 'listen', speaking: true });
  }, 3000);
  setTimeout(async () => {
    const fs = require('node:fs') as typeof import('node:fs');
    const image = await control?.webContents.capturePage();
    if (image) fs.writeFileSync(out, image.toPNG());
    const sub = await overlay?.webContents.capturePage();
    if (sub) fs.writeFileSync(out.replace(/\.png$/, '-overlay.png'), sub.toPNG());
    app.exit(0);
  }, 5000);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (control) {
      if (control.isMinimized()) control.restore();
      control.focus();
    }
  });

  app.whenReady().then(() => {
    settings = loadSettings();
    piper = new Piper(paths.tts());
    pipeline = new Pipeline(() => settings, whisper, llama, {
      subtitle: (line: SubtitleLine) => {
        if (process.env.CC_AUTOSTART && line.final && line.translation) debug(`[sub] ${line.lang}: ${line.original} => ${line.translation}`);
        overlay?.webContents.send('subtitle', line);
      },
      speak,
      log,
      level: (stream: StreamId, speaking: boolean) => overlay?.webContents.send('level', { stream, speaking }),
    });
    setupPermissions();
    wireIpc();
    createCapture();
    createOverlay();
    createControl();
    registerShortcut();
    if (process.env.CC_SMOKE) smoke(process.env.CC_SMOKE);
    // CC_AUTOSTART=<seconds>: press Start by itself, print the log, quit after that many seconds.
    if (process.env.CC_AUTOSTART) {
      setTimeout(() => void runSetup().then(() => startEngine()), 2000);
      // Exercise the voice path too: synthesize one line and play it like the pipeline would.
      if (settings.speak.enabled) setTimeout(() => speak('This is a test of the translated voice.', settings.speak.target), 15000);
      setTimeout(() => app.quit(), Number(process.env.CC_AUTOSTART) * 1000);
    }
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    whisper.stop();
    llama.stop();
    piper?.stop();
    voiceServer.stop();
  });
}
