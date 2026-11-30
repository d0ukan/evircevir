interface Line {
  stream: 'listen' | 'speak';
  id: number;
  original: string;
  translation: string;
  lang: string | null;
  final: boolean;
}

interface OverlayConfig {
  fontSize: number;
  showOriginal: boolean;
  lines: number;
}

const bridge = (window as unknown as { overlayApi: { on: (c: string, fn: (d: unknown) => void) => void } }).overlayApi;
const linesEl = document.getElementById('lines') as HTMLDivElement;
const badgesEl = document.getElementById('badges') as HTMLDivElement;

let config: OverlayConfig = { fontSize: 26, showOriginal: true, lines: 2 };
const lines: Array<Line & { at: number }> = [];
const speaking: Record<string, boolean> = {};
let paused = false;

const HIDE_AFTER_MS = 12_000;

function render(): void {
  const now = Date.now();
  const visible = lines.filter((l) => now - l.at < HIDE_AFTER_MS).slice(-config.lines);
  linesEl.replaceChildren(
    ...visible.map((l) => {
      const box = document.createElement('div');
      box.className = `line ${l.stream}${l.final && l.translation ? '' : ' draft'}${now - l.at > HIDE_AFTER_MS - 600 ? ' fading' : ''}`;
      const main = document.createElement('div');
      main.className = 'translation';
      if (l.stream === 'speak') {
        const who = document.createElement('span');
        who.className = 'who';
        who.textContent = 'SEN';
        main.append(who);
      }
      main.append(l.translation || l.original);
      box.append(main);
      if (config.showOriginal && l.translation && l.translation !== l.original) {
        const orig = document.createElement('div');
        orig.className = 'original';
        orig.textContent = l.original;
        box.append(orig);
      }
      return box;
    }),
  );
  const badges: HTMLElement[] = [];
  for (const [stream, on] of Object.entries(speaking)) {
    if (!on) continue;
    const b = document.createElement('span');
    b.className = 'badge live';
    b.textContent = stream === 'speak' ? '● Sen konuşuyorsun' : '● Dinleniyor';
    badges.push(b);
  }
  if (paused) {
    const b = document.createElement('span');
    b.className = 'badge paused';
    b.textContent = 'Mikrofon çevirisi duraklatıldı (Ctrl+Shift+M)';
    badges.push(b);
  }
  badgesEl.replaceChildren(...badges);
}

bridge.on('subtitle', (data) => {
  const line = data as Line;
  const i = lines.findIndex((l) => l.stream === line.stream && l.id === line.id);
  if (!line.original) {
    if (i >= 0) lines.splice(i, 1);
  } else if (i >= 0) {
    lines[i] = { ...line, at: Date.now() };
  } else {
    lines.push({ ...line, at: Date.now() });
    if (lines.length > 20) lines.shift();
  }
  render();
});

bridge.on('config', (data) => {
  config = data as OverlayConfig;
  document.documentElement.style.setProperty('--size', `${config.fontSize}px`);
  render();
});

bridge.on('clear', () => {
  lines.length = 0;
  for (const k of Object.keys(speaking)) speaking[k] = false;
  paused = false;
  render();
});

bridge.on('level', (data) => {
  const { stream, speaking: on } = data as { stream: string; speaking: boolean };
  speaking[stream] = on;
  render();
});

bridge.on('paused', (data) => {
  paused = data as boolean;
  render();
});

setInterval(render, 500);
export {};
