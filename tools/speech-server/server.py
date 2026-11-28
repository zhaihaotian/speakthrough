"""Local speech recognition server for Speakthrough (runs on this computer's GPU).

Serves faster-whisper (Whisper large-v3-turbo by default) on 127.0.0.1 only. The browser posts a
stretch of the candidate's audio as a 16-bit WAV and gets the text back. Audio is never written to
disk.

    POST /transcribe?lang=en|zh|auto&prompt=<vocabulary>   body: audio/wav   -> {"text", "language", "ms", "model"}
    GET  /health                                                             -> {"model", "device", "ready"}

Any page of the app may call it (the hosted site too): every reply, errors included, carries
Access-Control-Allow-Origin for the app's origins, and the CORS preflight (OPTIONS) is answered,
its Private Network Access question too. Chrome asks the user once per site before a page may
reach this loopback address.

Start it with tools/speech-server/setup.sh (creates the environment the first time, then run.sh).
"""
import io
import json
import os
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import numpy as np

MODEL = os.environ.get("ST_MODEL", "large-v3-turbo")
PORT = int(os.environ.get("ST_PORT", "8770"))
DEVICE = os.environ.get("ST_DEVICE", "cuda")
COMPUTE = os.environ.get("ST_COMPUTE", "float16" if DEVICE == "cuda" else "int8")
ORIGINS = {
    "https://speakthrough-ce8dc.web.app",
    "https://speakthrough-ce8dc.firebaseapp.com",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5175",
    "http://127.0.0.1:5176",
    "http://localhost:5173",
    "http://127.0.0.1:4173",  # npm run preview (the production build)
    "http://localhost:4173",
    "http://127.0.0.1:5199",  # the Playwright e2e server
}
MAX_BYTES = 64 * 1024 * 1024
LANGS = {"en", "zh", "auto"}

model = None
lock = threading.Lock()


def load_model() -> None:
    """Loads the model and builds the CUDA kernels with one warm-up call."""
    global model
    from faster_whisper import WhisperModel

    print(f"[speech] loading {MODEL} on {DEVICE} ({COMPUTE})", flush=True)
    t0 = time.time()
    model = WhisperModel(MODEL, device=DEVICE, compute_type=COMPUTE)
    list(model.transcribe(np.zeros(16000, dtype=np.float32), language="en")[0])
    print(f"[speech] ready in {time.time() - t0:.1f} s", flush=True)


def transcribe(audio: np.ndarray, lang: str, prompt: str | None) -> tuple[str, str]:
    """The text and the language Whisper heard or was told."""
    with lock:
        segments, info = model.transcribe(
            audio,
            language=None if lang == "auto" else lang,
            task="transcribe",
            beam_size=5,
            initial_prompt=prompt,
            condition_on_previous_text=False,
            without_timestamps=True,
            vad_filter=False,
            # Whisper's own silence signal: a window it rates as no speech, with words it is unsure
            # of, gives no text (so silence comes back as "", not as invented credits).
            no_speech_threshold=0.6,
            log_prob_threshold=-1.0,
        )
        text = " ".join(s.text.strip() for s in segments).strip()
    return text, info.language


def wav_to_float(data: bytes) -> np.ndarray:
    with wave.open(io.BytesIO(data)) as w:
        if w.getsampwidth() != 2:
            raise ValueError("expected 16-bit PCM WAV")
        rate, channels = w.getframerate(), w.getnchannels()
        pcm = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
    if channels > 1:
        pcm = pcm.reshape(-1, channels).mean(axis=1)
    if rate != 16000:
        n = int(round(len(pcm) * 16000 / rate))
        pcm = np.interp(np.linspace(0, len(pcm), n, endpoint=False), np.arange(len(pcm)), pcm).astype(np.float32)
    return pcm


class Handler(BaseHTTPRequestHandler):
    def _cors(self) -> None:
        # On every reply, errors included: without it a 4xx or 5xx reaches the page as a network error.
        origin = self.headers.get("Origin", "")
        if origin in ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Vary", "Origin")

    def _json(self, code: int, body: dict) -> None:
        raw = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self._cors()
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Max-Age", "7200")
        # Chrome versions before the Local Network Access prompt ask this in the preflight of a
        # public page's request to 127.0.0.1 (Private Network Access), and block it without the yes.
        if self.headers.get("Access-Control-Request-Private-Network", "").lower() == "true":
            self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        if urlparse(self.path).path == "/health":
            self._json(200, {"model": MODEL, "device": DEVICE, "compute": COMPUTE, "ready": model is not None})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        url = urlparse(self.path)
        if url.path != "/transcribe":
            self._json(404, {"error": "not found"})
            return
        n = int(self.headers.get("Content-Length", "0") or "0")
        if n <= 44 or n > MAX_BYTES:
            self._json(400, {"error": f"bad audio size {n}"})
            return
        q = parse_qs(url.query)
        lang = (q.get("lang", ["en"])[0] or "en").lower()
        if lang not in LANGS:
            self._json(400, {"error": f"bad lang {lang}"})
            return
        prompt = (q.get("prompt", [""])[0] or "").strip()[:600] or None
        body = self.rfile.read(n)
        try:
            audio = wav_to_float(body)
        except Exception as err:  # noqa: BLE001
            self._json(400, {"error": f"bad wav: {err}"})
            return
        start = time.time()
        try:
            text, language = transcribe(audio, lang, prompt)
        except Exception as err:  # noqa: BLE001
            self._json(500, {"error": f"transcription failed: {err}"})
            return
        ms = int((time.time() - start) * 1000)
        self._json(200, {"text": text, "language": language, "ms": ms, "model": MODEL,
                         "audioSec": round(len(audio) / 16000, 2)})

    def log_message(self, *args) -> None:  # keep the console to our own lines
        pass


def serve(port: int) -> ThreadingHTTPServer:
    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


if __name__ == "__main__":
    load_model()
    print(f"[speech] listening on http://127.0.0.1:{PORT}", flush=True)
    serve(PORT).serve_forever()
