// Download locations of the native engines and models. Engines come from
// their official GitHub releases; models from Hugging Face.

export const HF = 'https://huggingface.co';

export const WHISPER_BUILD = 'b5454';
export const WHISPER_ZIP = `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_BUILD}/whisper-bin-win-cuda-12.4.0-x64.zip`;

export const LLAMA_BUILD = 'b12034';
export const LLAMA_ZIP = `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_BUILD}/llama-${LLAMA_BUILD}-bin-win-cuda-12.4-x64.zip`;

export const PIPER_ZIP = 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip';

export const DEFAULT_WHISPER_URL = `${HF}/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin`;
export const DEFAULT_LLM_URL = `${HF}/unsloth/gemma-3-12b-it-GGUF/resolve/main/gemma-3-12b-it-Q4_K_M.gguf`;

export interface Voice {
  lang: string;
  /** e.g. en_US-lessac-medium */
  name: string;
}

// One Piper voice per language the translated voice can speak.
export const VOICES: Voice[] = [
  { lang: 'en', name: 'en_US-lessac-medium' },
  { lang: 'tr', name: 'tr_TR-dfki-medium' },
  { lang: 'de', name: 'de_DE-thorsten-medium' },
  { lang: 'fr', name: 'fr_FR-siwis-medium' },
  { lang: 'es', name: 'es_ES-davefx-medium' },
  { lang: 'it', name: 'it_IT-riccardo-x_low' },
  { lang: 'pt', name: 'pt_BR-faber-medium' },
  { lang: 'ru', name: 'ru_RU-irina-medium' },
  { lang: 'uk', name: 'uk_UA-ukrainian_tts-medium' },
  { lang: 'pl', name: 'pl_PL-darkman-medium' },
  { lang: 'zh', name: 'zh_CN-huayan-medium' },
  { lang: 'ar', name: 'ar_JO-kareem-medium' },
];

export function voiceFor(lang: string): Voice | null {
  return VOICES.find((v) => v.lang === lang) ?? null;
}

/** rhasspy/piper-voices layout: <lang>/<locale>/<speaker>/<quality>/<name>.onnx */
export function voiceUrls(voice: Voice): { onnx: string; json: string } {
  const [locale, speaker, quality] = voice.name.split('-');
  const family = locale.split('_')[0];
  const base = `${HF}/rhasspy/piper-voices/resolve/main/${family}/${locale}/${speaker}/${quality}/${voice.name}`;
  return { onnx: `${base}.onnx`, json: `${base}.onnx.json` };
}

export function fileNameFromUrl(url: string): string {
  const clean = url.split('?')[0].split('#')[0];
  const name = decodeURIComponent(clean.slice(clean.lastIndexOf('/') + 1));
  return name.replace(/[^\w.\-]/g, '_') || 'model.bin';
}

// --- natural voices ----------------------------------------------------------

export type TtsEngine = 'piper' | 'kokoro' | 'clone';

const KOKORO_BASE = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0';
export const KOKORO_MODEL_URL = `${KOKORO_BASE}/kokoro-v1.0.onnx`;
export const KOKORO_VOICES_URL = `${KOKORO_BASE}/voices-v1.0.bin`;

export interface KokoroVoice {
  id: string;
  lang: string;
  label: string;
}

// Kokoro-82M v1.0 voices worth offering (the best-rated ones per language).
export const KOKORO_VOICES: KokoroVoice[] = [
  { id: 'af_heart', lang: 'en', label: 'Heart — kadın, sıcak (ABD)' },
  { id: 'af_bella', lang: 'en', label: 'Bella — kadın, enerjik (ABD)' },
  { id: 'af_nicole', lang: 'en', label: 'Nicole — kadın, yumuşak (ABD)' },
  { id: 'af_sarah', lang: 'en', label: 'Sarah — kadın (ABD)' },
  { id: 'af_aoede', lang: 'en', label: 'Aoede — kadın (ABD)' },
  { id: 'am_michael', lang: 'en', label: 'Michael — erkek (ABD)' },
  { id: 'am_fenrir', lang: 'en', label: 'Fenrir — erkek, kalın (ABD)' },
  { id: 'am_puck', lang: 'en', label: 'Puck — erkek, canlı (ABD)' },
  { id: 'am_echo', lang: 'en', label: 'Echo — erkek (ABD)' },
  { id: 'bf_emma', lang: 'en', label: 'Emma — kadın (İngiliz)' },
  { id: 'bf_isabella', lang: 'en', label: 'Isabella — kadın (İngiliz)' },
  { id: 'bm_george', lang: 'en', label: 'George — erkek (İngiliz)' },
  { id: 'bm_fable', lang: 'en', label: 'Fable — erkek (İngiliz)' },
  { id: 'ef_dora', lang: 'es', label: 'Dora — kadın' },
  { id: 'em_alex', lang: 'es', label: 'Alex — erkek' },
  { id: 'ff_siwis', lang: 'fr', label: 'Siwis — kadın' },
  { id: 'if_sara', lang: 'it', label: 'Sara — kadın' },
  { id: 'im_nicola', lang: 'it', label: 'Nicola — erkek' },
  { id: 'pf_dora', lang: 'pt', label: 'Dora — kadın (Brezilya)' },
  { id: 'pm_alex', lang: 'pt', label: 'Alex — erkek (Brezilya)' },
  { id: 'zf_xiaoxiao', lang: 'zh', label: 'Xiaoxiao — kadın' },
  { id: 'zm_yunxi', lang: 'zh', label: 'Yunxi — erkek' },
];

export const KOKORO_LANGS = [...new Set(KOKORO_VOICES.map((v) => v.lang))];

/** Chatterbox: English model, plus the multilingual one for these. */
export const CLONE_LANGS = ['en', 'ar', 'da', 'de', 'el', 'es', 'fi', 'fr', 'he', 'hi', 'it', 'ja', 'ko', 'ms', 'nl', 'no', 'pl', 'pt', 'ru', 'sv', 'sw', 'tr', 'zh'];

/** The engine that actually speaks `lang`: the chosen one, or Piper when it can't. */
export function ttsEngineFor(chosen: TtsEngine, lang: string): TtsEngine {
  if (chosen === 'kokoro' && KOKORO_LANGS.includes(lang)) return 'kokoro';
  if (chosen === 'clone' && CLONE_LANGS.includes(lang)) return 'clone';
  return 'piper';
}

/** A voice for `lang`, keeping `preferred` when it fits. */
export function kokoroVoiceFor(lang: string, preferred: string): string | null {
  const fits = KOKORO_VOICES.filter((v) => v.lang === lang);
  return (fits.find((v) => v.id === preferred) ?? fits[0])?.id ?? null;
}
