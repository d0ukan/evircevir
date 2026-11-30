import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Pipeline } = require('../dist/main/pipeline.js');

const RATE = 48000;
const tone = (ms) => Float32Array.from({ length: (RATE * ms) / 1000 }, (_, i) => 0.2 * Math.sin((2 * Math.PI * 220 * i) / RATE));
const silence = (ms) => new Float32Array((RATE * ms) / 1000);

const settings = {
  listen: { enabled: true, target: 'tr' },
  speak: { enabled: true, source: 'tr', target: 'en', micDeviceId: 'default', outputDevice: 'CABLE Input', monitor: false, showSubtitle: true },
  overlay: { fontSize: 26, showOriginal: true, lines: 2 },
  vad: { silenceMs: 600, maxSegmentMs: 9000, threshold: 0.008 },
  models: { whisperUrl: '', llmUrl: '' },
};

function rig(transcripts) {
  const calls = { whisper: [], llama: [] };
  const whisper = {
    async transcribe(audio, language) {
      calls.whisper.push(language);
      await new Promise((r) => setTimeout(r, 5));
      return transcripts.shift() ?? { text: '', lang: null };
    },
  };
  const llama = {
    async complete(prompt) {
      calls.llama.push(prompt);
      return `TR(${prompt.split('\n').pop()})`;
    },
  };
  const out = { subs: [], spoken: [], logs: [] };
  const p = new Pipeline(() => settings, whisper, llama, {
    subtitle: (l) => out.subs.push(l),
    speak: (t, lang) => out.spoken.push([t, lang]),
    log: (m) => out.logs.push(m),
    level: () => undefined,
  });
  const feed = (stream, parts) => {
    for (const part of parts) for (let i = 0; i < part.length; i += 4800) p.push(stream, RATE, part.subarray(i, i + 4800));
  };
  return { p, calls, out, feed };
}

const settle = () => new Promise((r) => setTimeout(r, 200));

test('listen: foreign speech is translated to Turkish and not spoken', async () => {
  const { calls, out, feed } = rig([
    { text: 'draft', lang: 'en' },
    { text: 'Good morning everyone.', lang: 'en' },
  ]);
  feed('listen', [tone(1500), silence(1000)]);
  await settle();
  const last = out.subs.at(-1);
  assert.equal(last.final, true);
  assert.equal(last.original, 'Good morning everyone.');
  assert.equal(last.translation, 'TR(Good morning everyone.)');
  assert.equal(calls.whisper.every((l) => l === null), true);
  assert.equal(out.spoken.length, 0);
});

test('listen: Turkish speech is shown as is, no translation call', async () => {
  const { calls, out, feed } = rig([{ text: 'Merhaba arkadaşlar.', lang: 'tr' }]);
  feed('listen', [tone(800), silence(1000)]);
  await settle();
  assert.equal(calls.llama.length, 0);
  assert.equal(out.subs.at(-1).translation, 'Merhaba arkadaşlar.');
});

test('speak: Turkish mic speech is translated and spoken in the target language', async () => {
  const { calls, out, feed } = rig([{ text: 'Yarın üçte buluşalım.', lang: 'tr' }]);
  feed('speak', [tone(800), silence(1000)]);
  await settle();
  assert.equal(calls.whisper[0], 'tr');
  assert.match(calls.llama[0], /into English/);
  assert.deepEqual(out.spoken, [['TR(Yarın üçte buluşalım.)', 'en']]);
});

test('hallucinated final removes the line and speaks nothing', async () => {
  const { out, feed } = rig([{ text: 'Altyazı M.K.', lang: 'tr' }]);
  feed('speak', [tone(800), silence(1000)]);
  await settle();
  assert.equal(out.spoken.length, 0);
  assert.equal(out.subs.at(-1).original, '');
});

test('lines keep their order even when two finals are queued', async () => {
  const { out, feed } = rig([
    { text: 'First line.', lang: 'en' },
    { text: 'Second line.', lang: 'en' },
  ]);
  feed('listen', [tone(800), silence(700), tone(800), silence(1000)]);
  await settle();
  const finals = out.subs.filter((s) => s.final && s.translation);
  assert.deepEqual(finals.map((s) => s.original), ['First line.', 'Second line.']);
});
