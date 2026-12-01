interface Language { code: string; name: string }
type TtsEngine = 'piper' | 'kokoro' | 'clone';
interface Meta {
  languages: Language[];
  voiceLangs: Record<TtsEngine, string[]>;
  kokoroVoices: { id: string; lang: string; label: string }[];
}
interface Settings {
  listen: { enabled: boolean; target: string };
  speak: { enabled: boolean; source: string; target: string; micDeviceId: string; outputDevice: string; monitor: boolean; showSubtitle: boolean; engine: TtsEngine; kokoroVoice: string; speed: number };
  overlay: { fontSize: number; showOriginal: boolean; lines: number };
  vad: { silenceMs: number; maxSegmentMs: number; threshold: number };
  models: { whisperUrl: string; llmUrl: string };
}
interface Status {
  engine: 'stopped' | 'starting' | 'running' | 'error';
  message: string;
  assets: { id: string; label: string; size: string; ready: boolean }[];
  setup: { active: boolean; label: string; fraction: number; error: string | null };
  log: string[];
}
interface Api {
  meta(): Promise<Meta>;
  getSettings(): Promise<Settings>;
  setSettings(patch: unknown): Promise<Settings>;
  getStatus(): Promise<Status>;
  runSetup(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  devices(): Promise<{ inputs: { id: string; label: string }[]; outputs: { id: string; label: string }[] }>;
  testVoice(): Promise<string>;
  recordVoice(seconds: number): Promise<string>;
  voiceInfo(): Promise<{ exists: boolean; seconds: number }>;
  playMyVoice(): Promise<void>;
  onStatus(fn: (s: Status) => void): void;
}

const api = (window as unknown as { api: Api }).api;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let settings: Settings;
let meta: Meta;
let engine: Status['engine'] = 'stopped';
const RECORD_SECONDS = 12;

function fill(select: HTMLSelectElement, items: { value: string; label: string }[], value: string): void {
  select.replaceChildren(
    ...items.map((i) => {
      const o = document.createElement('option');
      o.value = i.value;
      o.textContent = i.label;
      return o;
    }),
  );
  if (!items.some((i) => i.value === value) && value) {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = `${value} (bulunamadı)`;
    select.append(o);
  }
  select.value = value;
}

function syncCards(): void {
  $('listenCard').classList.toggle('on', settings.listen.enabled);
  $('speakCard').classList.toggle('on', settings.speak.enabled);
}

async function save(patch: unknown): Promise<void> {
  settings = await api.setSettings(patch);
  syncCards();
}

function bindCheck(id: string, get: () => boolean, patch: (v: boolean) => unknown): void {
  const el = $<HTMLInputElement>(id);
  el.checked = get();
  el.onchange = () => void save(patch(el.checked));
}

function bindSelect(id: string, patch: (v: string) => unknown): void {
  const el = $<HTMLSelectElement>(id);
  el.onchange = () => void save(patch(el.value));
}

function bindInput(id: string, get: () => string | number, patch: (v: string) => unknown): void {
  const el = $<HTMLInputElement>(id);
  el.value = String(get());
  el.onchange = () => void save(patch(el.value));
}

/** Shows the controls of the chosen voice engine and the voices for the target language. */
function syncVoice(): void {
  const e = settings.speak.engine;
  const target = settings.speak.target;
  $<HTMLSelectElement>('ttsEngine').value = e;
  const voices = meta.kokoroVoices.filter((v) => v.lang === target);
  $('kokoroRow').hidden = e !== 'kokoro' || voices.length === 0;
  if (voices.length > 0) {
    const current = voices.some((v) => v.id === settings.speak.kokoroVoice) ? settings.speak.kokoroVoice : voices[0].id;
    fill($('kokoroVoice'), voices.map((v) => ({ value: v.id, label: v.label })), current);
  }
  $('cloneRow').hidden = e !== 'clone';
  const supported = meta.voiceLangs[e].includes(target);
  const note = $('engineNote');
  note.hidden = supported || e === 'piper';
  note.textContent = supported ? '' : 'Bu ses motoru seçtiğin hedef dili konuşamıyor; bu dilde basit ses (Piper) kullanılacak.';
}

async function showVoiceInfo(): Promise<void> {
  const info = await api.voiceInfo();
  $('voiceState').textContent = info.exists ? `Kayıt hazır (${info.seconds} sn) ✓` : 'Henüz kayıt yok';
  $<HTMLButtonElement>('playMyVoice').disabled = !info.exists;
}

async function loadDevices(): Promise<void> {
  const d = await api.devices();
  fill($('micDevice'), [{ value: 'default', label: 'Windows varsayılanı' }, ...d.inputs.filter((i) => i.id !== 'default').map((i) => ({ value: i.id, label: i.label }))], settings.speak.micDeviceId);
  const outs = d.outputs.filter((o) => o.id !== 'default').map((o) => ({ value: o.label, label: o.label }));
  const current = outs.find((o) => o.label.toLowerCase().includes(settings.speak.outputDevice.toLowerCase()))?.value ?? settings.speak.outputDevice;
  fill($('outputDevice'), outs, current);
}

function renderStatus(s: Status): void {
  engine = s.engine;
  $('message').textContent = s.message;
  $('message').className = s.engine === 'error' ? 'error' : '';
  $('statusDot').className = `dot ${s.engine}`;
  const toggle = $<HTMLButtonElement>('toggle');
  $('toggleLabel').textContent = s.engine === 'running' ? 'Durdur' : s.engine === 'starting' ? 'Yükleniyor' : 'Başlat';
  toggle.disabled = s.engine === 'starting' || s.setup.active;
  toggle.classList.toggle('running', s.engine === 'running');
  toggle.classList.toggle('starting', s.engine === 'starting');

  $('assets').replaceChildren(
    ...s.assets.map((a) => {
      const li = document.createElement('li');
      const mark = document.createElement('span');
      mark.className = `mark ${a.ready ? 'ok' : 'bad'}`;
      mark.textContent = a.ready ? '✓' : '✗';
      const label = document.createElement('span');
      label.textContent = a.label;
      const size = document.createElement('span');
      size.className = 'size';
      size.textContent = a.size;
      li.append(mark, label, size);
      return li;
    }),
  );
  const missing = s.assets.some((a) => !a.ready);
  // The setup card only matters while something is missing, downloading or failed.
  $('setupCard').hidden = !missing && !s.setup.active && !s.setup.error;
  const setupBtn = $<HTMLButtonElement>('setup');
  setupBtn.disabled = s.setup.active || !missing;
  setupBtn.textContent = s.setup.active ? 'İndiriliyor…' : missing ? 'Eksik dosyaları indir' : 'Her şey hazır';
  $('bar').style.width = `${Math.round((s.setup.active ? s.setup.fraction : missing ? 0 : 1) * 100)}%`;
  $('setupLabel').textContent = s.setup.error ? `Hata: ${s.setup.error}` : s.setup.active ? `${s.setup.label} — %${Math.round(s.setup.fraction * 100)}` : '';
  $('setupLabel').className = s.setup.error ? 'bad small' : 'muted small';

  const log = $('log');
  const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 4;
  log.textContent = s.log.join('\n');
  if (atBottom) log.scrollTop = log.scrollHeight;
}

async function init(): Promise<void> {
  meta = await api.meta();
  settings = await api.getSettings();
  const all = meta.languages.map((l) => ({ value: l.code, label: l.name }));
  const anyVoice = new Set(Object.values(meta.voiceLangs).flat());
  const voiced = meta.languages.filter((l) => anyVoice.has(l.code)).map((l) => ({ value: l.code, label: l.name }));

  fill($('listenTarget'), all, settings.listen.target);
  fill($('speakSource'), all, settings.speak.source);
  fill($('speakTarget'), voiced, settings.speak.target);
  bindCheck('listenEnabled', () => settings.listen.enabled, (v) => ({ listen: { enabled: v } }));
  bindSelect('listenTarget', (v) => ({ listen: { target: v } }));
  bindCheck('speakEnabled', () => settings.speak.enabled, (v) => ({ speak: { enabled: v } }));
  bindSelect('speakSource', (v) => ({ speak: { source: v } }));
  $<HTMLSelectElement>('speakTarget').onchange = async () => {
    await save({ speak: { target: $<HTMLSelectElement>('speakTarget').value } });
    syncVoice();
  };
  $<HTMLSelectElement>('ttsEngine').onchange = async () => {
    await save({ speak: { engine: $<HTMLSelectElement>('ttsEngine').value } });
    syncVoice();
  };
  bindSelect('kokoroVoice', (v) => ({ speak: { kokoroVoice: v } }));
  const speed = $<HTMLInputElement>('speed');
  speed.value = String(settings.speak.speed);
  $('speedVal').textContent = `${settings.speak.speed.toFixed(2)}x`;
  speed.oninput = () => ($('speedVal').textContent = `${Number(speed.value).toFixed(2)}x`);
  speed.onchange = () => void save({ speak: { speed: Number(speed.value) } });
  $('recordVoice').onclick = async () => {
    const btn = $<HTMLButtonElement>('recordVoice');
    btn.disabled = true;
    btn.classList.add('recording');
    let left = RECORD_SECONDS;
    btn.textContent = `Kaydediliyor… ${left}`;
    const timer = setInterval(() => (btn.textContent = `Kaydediliyor… ${Math.max(0, --left)}`), 1000);
    const r = await api.recordVoice(RECORD_SECONDS);
    clearInterval(timer);
    btn.disabled = false;
    btn.classList.remove('recording');
    btn.textContent = 'Yeniden kaydet';
    if (r === 'ok') await showVoiceInfo();
    else $('voiceState').textContent = r;
  };
  $('playMyVoice').onclick = () => void api.playMyVoice();
  bindSelect('micDevice', (v) => ({ speak: { micDeviceId: v } }));
  bindSelect('outputDevice', (v) => ({ speak: { outputDevice: v } }));
  bindCheck('monitor', () => settings.speak.monitor, (v) => ({ speak: { monitor: v } }));
  bindCheck('showSubtitle', () => settings.speak.showSubtitle, (v) => ({ speak: { showSubtitle: v } }));
  bindCheck('showOriginal', () => settings.overlay.showOriginal, (v) => ({ overlay: { showOriginal: v } }));
  bindInput('lines', () => settings.overlay.lines, (v) => ({ overlay: { lines: Number(v) } }));
  bindInput('whisperUrl', () => settings.models.whisperUrl, (v) => ({ models: { whisperUrl: v.trim() } }));
  bindInput('llmUrl', () => settings.models.llmUrl, (v) => ({ models: { llmUrl: v.trim() } }));
  bindInput('silenceMs', () => settings.vad.silenceMs, (v) => ({ vad: { silenceMs: Number(v) } }));
  bindInput('threshold', () => settings.vad.threshold, (v) => ({ vad: { threshold: Number(v) } }));

  const font = $<HTMLInputElement>('fontSize');
  font.value = String(settings.overlay.fontSize);
  $('fontSizeVal').textContent = `${font.value}px`;
  font.oninput = () => {
    $('fontSizeVal').textContent = `${font.value}px`;
    void save({ overlay: { fontSize: Number(font.value) } });
  };

  $('toggle').onclick = () => void (engine === 'running' ? api.stop() : api.start());
  $('setup').onclick = () => void api.runSetup();
  $('testVoice').onclick = async () => {
    $('testResult').textContent = settings.speak.engine === 'piper' ? 'Hazırlanıyor…' : 'Hazırlanıyor… (ilk seferde model yüklenir, biraz sürebilir)';
    const r = await api.testVoice();
    $('testResult').textContent = r === 'ok' ? 'Çalındı (hem kabloya hem hoparlöre)' : r;
  };

  $('copyLog').onclick = async (e) => {
    e.preventDefault();
    await navigator.clipboard.writeText($('log').textContent ?? '');
    $('copyLog').textContent = 'Kopyalandı';
    setTimeout(() => ($('copyLog').textContent = 'Kopyala'), 1500);
  };

  syncCards();
  syncVoice();
  await showVoiceInfo();
  if ((await api.voiceInfo()).exists) $('recordVoice').textContent = 'Yeniden kaydet';
  api.onStatus(renderStatus);
  renderStatus(await api.getStatus());
  await loadDevices();
}

void init();
export {};
