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
