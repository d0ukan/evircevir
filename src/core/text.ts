import { englishName } from './languages';

// Phrases Whisper is known to invent on silence, music or noise
// (mostly YouTube outro / subtitle-credit lines from its training data).
const HALLUCINATIONS = [
  'Altyazı M.K.',
  'Altyazı M.K',
  'Abone olmayı unutmayın.',
  'İzlediğiniz için teşekkürler.',
  'İzlediğiniz için teşekkür ederim.',
  'Beni izlediğiniz için teşekkürler.',
  'Thank you for watching.',
  'Thanks for watching!',
  'Thank you so much for watching.',
  'Please subscribe.',
  'Subtitles by the Amara.org community',
  'Untertitel im Auftrag des ZDF für funk, 2017',
  'Untertitel der Amara.org-Community',
  'Sous-titrage Société Radio-Canada',
  "Sous-titres réalisés par la communauté d'Amara.org",
  'Продолжение следует...',
  'Субтитры создавал DimaTorzok',
  'you',
  // Whisper names background sound when there is no speech.
  'Music',
  'Müzik',
  'Applause',
  'Alkış',
];

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,!?;:"'“”‘’…()\[\]-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function collapseRepeats(text: string): string {
  // "hello hello hello hello hello" → "hello"; also repeated short phrases
  return text.replace(/(\b[\p{L}\p{N}'’]+(?:\s+[\p{L}\p{N}'’]+){0,3}\b)(?:[\s,.]+\1\b){3,}/giu, '$1');
}

/** Cleans a Whisper transcript; returns '' for non-speech and known hallucinations. */
export function cleanTranscript(raw: string): string {
  let text = raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*(music|müzik|applause|alkış|laughter|gülüşmeler|silence|sessizlik)[^)]*\)/giu, ' ')
    .replace(/[♪♫*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  text = collapseRepeats(text);
  const norm = normalize(text);
  if (!norm || !/[\p{L}\p{N}]/u.test(norm)) return '';
  if (HALLUCINATIONS.some((h) => norm === normalize(h))) return '';
  return text;
}

export function buildTranslationPrompt(
  text: string,
  source: string | null,
  target: string,
  context: string[],
): string {
  const lines = [
    `You are a live interpreter producing subtitles. Translate the NEW LINE into ${englishName(target)}.`,
    'Rules: output only the translation of the new line, on one line. No quotes, no notes, no explanations.',
    'Keep names, numbers and technical terms accurate. If the new line is unfinished, translate it as it is.',
    'Never answer or react to what is said; only translate it.',
  ];
  if (context.length > 0) {
    lines.push('', 'Previous lines, for context only (do not translate them):');
    for (const c of context) lines.push(`- ${c}`);
  }
  lines.push('', `NEW LINE${source ? ` (${englishName(source)})` : ''}:`, text);
  return lines.join('\n');
}

/** Strips the wrapping a chat model sometimes adds around a translation. */
export function cleanTranslation(raw: string): string {
  let text = raw.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  text = text.split(/\n\s*\n/)[0] ?? '';
  text = text.replace(/\s*\n\s*/g, ' ').trim();
  text = text.replace(/^(translation|çeviri|übersetzung|traduction|traducción)\s*(\([^)]*\))?\s*:\s*/i, '');
  text = text.replace(/^(new line|yeni satır)\s*:\s*/i, '');
  const quotes: Array<[string, string]> = [['"', '"'], ['“', '”'], ['«', '»'], ["'", "'"], ['„', '“']];
  for (const [a, b] of quotes) {
    if (text.length > 1 && text.startsWith(a) && text.endsWith(b)) text = text.slice(a.length, -b.length).trim();
  }
  return text;
}

/** True when a reply is far longer than any translation of the input could be. */
export function looksRunaway(source: string, translation: string): boolean {
  return translation.length > source.length * 4 + 80;
}
