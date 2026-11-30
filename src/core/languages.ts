export interface Language {
  code: string;
  name: string;
  english: string;
}

export const LANGUAGES: Language[] = [
  { code: 'tr', name: 'Türkçe', english: 'Turkish' },
  { code: 'en', name: 'English', english: 'English' },
  { code: 'de', name: 'Deutsch', english: 'German' },
  { code: 'fr', name: 'Français', english: 'French' },
  { code: 'es', name: 'Español', english: 'Spanish' },
  { code: 'it', name: 'Italiano', english: 'Italian' },
  { code: 'pt', name: 'Português', english: 'Portuguese' },
  { code: 'ru', name: 'Русский', english: 'Russian' },
  { code: 'uk', name: 'Українська', english: 'Ukrainian' },
  { code: 'pl', name: 'Polski', english: 'Polish' },
  { code: 'nl', name: 'Nederlands', english: 'Dutch' },
  { code: 'ar', name: 'العربية', english: 'Arabic' },
  { code: 'fa', name: 'فارسی', english: 'Persian' },
  { code: 'az', name: 'Azərbaycanca', english: 'Azerbaijani' },
  { code: 'zh', name: '中文', english: 'Chinese' },
  { code: 'ja', name: '日本語', english: 'Japanese' },
  { code: 'ko', name: '한국어', english: 'Korean' },
  { code: 'hi', name: 'हिन्दी', english: 'Hindi' },
];

export function normalizeLang(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  if (!v || v === 'auto') return null;
  const byCode = LANGUAGES.find((l) => l.code === v || v.startsWith(`${l.code}-`) || v.startsWith(`${l.code}_`));
  if (byCode) return byCode.code;
  const byName = LANGUAGES.find((l) => l.english.toLowerCase() === v);
  if (byName) return byName.code;
  return /^[a-z]{2,3}$/.test(v) ? v : null;
}

export function englishName(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.english ?? code;
}

export function displayName(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.name ?? code;
}
