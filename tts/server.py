"""Local voice server for Canlı Çeviri.

Two engines behind one small HTTP server on 127.0.0.1:
  kokoro - Kokoro-82M (ONNX, CPU): natural preset voices, very fast.
  clone  - Chatterbox (PyTorch, GPU): speaks in the voice of a short sample.
           English uses Chatterbox-Turbo (fastest); other languages the
           multilingual model.

Models load once and stay warm. Requests are served one at a time.

  GET  /health                -> 200 once the requested engines are loaded
  POST /tts  {engine, text, lang, voice, speed, ref}  -> audio/wav (16-bit)
  ref is the path of a WAV of the speaker, at least 5 seconds long.

`python server.py --download clone` only fetches the Chatterbox weights (used
by the app's setup step) and exits.
"""
import argparse
import io
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import soundfile as sf

# Kokoro's espeak language per target language; British voices use en-gb.
KOKORO_LANG = {"en": "en-us", "es": "es", "fr": "fr-fr", "it": "it", "pt": "pt-br", "zh": "cmn", "ja": "ja", "hi": "hi"}
# Chatterbox-Turbo is English only; these go to the multilingual model.
CLONE_MULTI = {"ar", "da", "de", "el", "es", "fi", "fr", "he", "hi", "it", "ja", "ko", "ms", "nl", "no", "pl", "pt", "ru", "sv", "sw", "tr", "zh"}


class Engines:
    def __init__(self, kokoro_model, kokoro_voices):
        self.kokoro_paths = (kokoro_model, kokoro_voices)
        self.kokoro = None
        self.clone_en = None
        self.clone_multi = None
        # (model, sample path, sample mtime) the cached voice conditioning is for
        self.cond_key = None
        self.lock = threading.Lock()
        self.device = None

    def _device(self):
        if self.device is None:
            import torch

            self.device = "cuda" if torch.cuda.is_available() else "cpu"
            log(f"clone device: {self.device}")
        return self.device

    def load_kokoro(self):
        if self.kokoro is None:
            from kokoro_onnx import Kokoro

            self.kokoro = Kokoro(*self.kokoro_paths)
        return self.kokoro

    def load_clone(self, lang):
        if lang in CLONE_MULTI:
            if self.clone_multi is None:
                from chatterbox.mtl_tts import ChatterboxMultilingualTTS

                self.clone_multi = ChatterboxMultilingualTTS.from_pretrained(device=self._device())
            return self.clone_multi
        if self.clone_en is None:
            from chatterbox.tts_turbo import ChatterboxTurboTTS

            self.clone_en = ChatterboxTurboTTS.from_pretrained(device=self._device())
        return self.clone_en

    def speak(self, req):
        text = " ".join(str(req.get("text", "")).split())
        if not text:
            raise ValueError("empty text")
        lang = str(req.get("lang", "en"))
        speed = float(req.get("speed", 1.0))
        with self.lock:
            if req.get("engine") == "clone":
                ref = req.get("ref")
                if not ref or not os.path.exists(ref):
                    raise ValueError("voice sample missing")
                model = self.load_clone(lang)
                # Analysing the sample is slow; do it once per model and sample.
                key = (id(model), ref, os.path.getmtime(ref))
                if self.cond_key != key:
                    model.prepare_conditionals(ref)
                    self.cond_key = key
                if model is self.clone_multi:
                    wav = model.generate(text, language_id=lang)
                else:
                    wav = model.generate(text)
                samples = wav.squeeze().detach().cpu().numpy()
                sr = model.sr
                if abs(speed - 1.0) > 0.02:
                    samples = stretch(samples, speed)
            else:
                voice = str(req.get("voice", "af_heart"))
                klang = "en-gb" if voice.startswith("b") else KOKORO_LANG.get(lang, "en-us")
                samples, sr = self.load_kokoro().create(text, voice=voice, speed=speed, lang=klang)
        buf = io.BytesIO()
        sf.write(buf, np.asarray(samples, dtype=np.float32), sr, format="WAV", subtype="PCM_16")
        return buf.getvalue()


def stretch(samples, speed):
    """Changes tempo without changing pitch (Chatterbox has no speed control)."""
    import librosa

    return librosa.effects.time_stretch(samples.astype(np.float32), rate=speed)


def log(msg):
    print(msg, flush=True)


def make_handler(engines, ready):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def _send(self, code, body, ctype):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == "/health":
                self._send(200 if ready.is_set() else 503, b"ok" if ready.is_set() else b"loading", "text/plain")
            else:
                self._send(404, b"", "text/plain")

        def do_POST(self):
            if self.path != "/tts":
                return self._send(404, b"", "text/plain")
            try:
                req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
                self._send(200, engines.speak(req), "audio/wav")
            except Exception as err:  # report every failure to the app
                self._send(500, str(err).encode("utf-8"), "text/plain; charset=utf-8")

    return Handler


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=17997)
    p.add_argument("--kokoro-model")
    p.add_argument("--kokoro-voices")
    p.add_argument("--preload", default="", help="comma list: kokoro, clone-en, clone-multi")
    p.add_argument("--ref", default="", help="voice sample to warm the clone engine up with")
    p.add_argument("--download", default="", help="fetch weights for an engine and exit")
    a = p.parse_args()

    engines = Engines(a.kokoro_model, a.kokoro_voices)
    if a.download:
        for item in a.download.split(","):
            if item == "clone-en":
                from chatterbox.tts_turbo import ChatterboxTurboTTS

                ChatterboxTurboTTS.from_pretrained(device="cpu")
            elif item == "clone-multi":
                from chatterbox.mtl_tts import ChatterboxMultilingualTTS

                ChatterboxMultilingualTTS.from_pretrained(device="cpu")
            log(f"downloaded {item}")
        return

    ready = threading.Event()
    server = ThreadingHTTPServer(("127.0.0.1", a.port), make_handler(engines, ready))

    def preload():
        try:
            for item in filter(None, a.preload.split(",")):
                if item == "kokoro":
                    engines.load_kokoro()
                    engines.speak({"engine": "kokoro", "text": "Hello.", "lang": "en"})
                elif item in ("clone-en", "clone-multi") and a.ref and os.path.exists(a.ref):
                    # The first generation compiles GPU kernels and analyses the
                    # sample (~15 s); do it now rather than on the first sentence.
                    lang = "en" if item == "clone-en" else "tr"
                    engines.speak({"engine": "clone", "text": "Hello there.", "lang": lang, "ref": a.ref})
                    import librosa  # noqa: F401  (speed control; slow first import)
                elif item == "clone-en":
                    engines.load_clone("en")
                elif item == "clone-multi":
                    engines.load_clone("tr")
                log(f"loaded {item}")
        except Exception as err:
            log(f"preload failed: {err}")
            os._exit(1)
        ready.set()

    threading.Thread(target=preload, daemon=True).start()
    log(f"listening on {a.port}")
    server.serve_forever()


if __name__ == "__main__":
    sys.exit(main())
