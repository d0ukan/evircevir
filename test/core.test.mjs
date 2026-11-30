import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Downsampler, encodeWav16 } = require('../dist/core/audio.js');
const { Segmenter } = require('../dist/core/segmenter.js');
const { cleanTranscript, cleanTranslation, buildTranslationPrompt, looksRunaway } = require('../dist/core/text.js');
const { normalizeLang } = require('../dist/core/languages.js');
const { voiceUrls, fileNameFromUrl } = require('../dist/core/catalog.js');

const RATE = 16000;
const tone = (ms, amp = 0.2) => Float32Array.from({ length: (RATE * ms) / 1000 }, (_, i) => amp * Math.sin((2 * Math.PI * 220 * i) / RATE));
const silence = (ms) => new Float32Array((RATE * ms) / 1000);
const feed = (seg, parts, step = 1600) => {
  const out = [];
  for (const p of parts) for (let i = 0; i < p.length; i += step) out.push(...seg.push(p.subarray(i, i + step)));
  return out;
};

test('wav header', () => {
  const wav = encodeWav16(new Float32Array([0, 1, -1]));
  assert.equal(wav.length, 44 + 6);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  const view = new DataView(wav.buffer);
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getInt16(46, true), 32767);
  assert.equal(view.getInt16(48, true), -32768);
});

test('downsampler keeps duration across chunk boundaries', () => {
  for (const rate of [48000, 44100]) {
    const d = new Downsampler(rate);
    let total = 0;
    for (let i = 0; i < 100; i++) total += d.push(new Float32Array(rate / 100)).length;
    assert.ok(Math.abs(total - 16000) <= 1, `${rate}: ${total}`);
  }
});

test('segmenter: one utterance → drafts then one final', () => {
  const seg = new Segmenter();
  const events = feed(seg, [silence(500), tone(2500), silence(1000)]);
  const finals = events.filter((e) => e.kind === 'final');
  const drafts = events.filter((e) => e.kind === 'draft');
  assert.equal(finals.length, 1);
  assert.ok(drafts.length >= 1);
  const sec = finals[0].audio.length / RATE;
  assert.ok(sec > 2.5 && sec < 3.2, `final length ${sec}`);
  assert.ok(drafts.every((d) => d.id === finals[0].id));
});

test('segmenter: two utterances get two ids', () => {
  const seg = new Segmenter();
  const finals = feed(seg, [tone(800), silence(900), tone(800), silence(900)]).filter((e) => e.kind === 'final');
  assert.equal(finals.length, 2);
  assert.notEqual(finals[0].id, finals[1].id);
});

test('segmenter: silence and short clicks emit nothing', () => {
  const seg = new Segmenter();
  assert.equal(feed(seg, [silence(3000), tone(60), silence(2000)]).length, 0);
});

test('segmenter: long speech is cut at maxSegmentMs', () => {
  const seg = new Segmenter({ maxSegmentMs: 4000 });
  const finals = feed(seg, [tone(10000), silence(1000)]).filter((e) => e.kind === 'final');
  assert.equal(finals.length, 3);
});

test('segmenter: muted input is treated as silence', () => {
  const seg = new Segmenter();
  seg.muted = true;
  assert.equal(feed(seg, [tone(2000), silence(1000)]).length, 0);
});

test('transcript cleanup drops hallucinations and noise tags', () => {
  assert.equal(cleanTranscript('Altyazı M.K.'), '');
  assert.equal(cleanTranscript(' Thank you for watching! '), '');
  assert.equal(cleanTranscript('[BLANK_AUDIO]'), '');
  assert.equal(cleanTranscript('(müzik) ♪'), '');
  assert.equal(cleanTranscript('İzlediğiniz için teşekkürler.'), '');
  assert.equal(cleanTranscript('Merhaba, nasılsın?'), 'Merhaba, nasılsın?');
  assert.equal(cleanTranscript('hello hello hello hello hello'), 'hello');
});

test('translation cleanup', () => {
  assert.equal(cleanTranslation('"Merhaba dünya"'), 'Merhaba dünya');
  assert.equal(cleanTranslation('Translation: Hello\n\nNote: informal tone'), 'Hello');
  assert.equal(cleanTranslation('Çeviri: Selam'), 'Selam');
  assert.ok(looksRunaway('Hi', 'x'.repeat(200)));
  assert.ok(!looksRunaway('Good morning everyone', 'Herkese günaydın'));
});

test('prompt mentions target language and context', () => {
  const p = buildTranslationPrompt('How are you?', 'en', 'tr', ['Hello.']);
  assert.match(p, /into Turkish/);
  assert.match(p, /- Hello\./);
  assert.match(p, /NEW LINE \(English\):\nHow are you\?$/);
});

test('language normalization', () => {
  assert.equal(normalizeLang('english'), 'en');
  assert.equal(normalizeLang('tr'), 'tr');
  assert.equal(normalizeLang('en-US'), 'en');
  assert.equal(normalizeLang('auto'), null);
  assert.equal(normalizeLang(''), null);
});

test('piper voice urls', () => {
  const u = voiceUrls({ lang: 'en', name: 'en_US-lessac-medium' });
  assert.equal(u.onnx, 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx');
  assert.equal(fileNameFromUrl('https://x/y/gemma-3-12b-it-Q4_K_M.gguf?download=true'), 'gemma-3-12b-it-Q4_K_M.gguf');
});
