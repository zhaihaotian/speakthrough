"""Local speech recognition server for Speakthrough (dev tool, runs on this computer's GPU).

Serves faster-whisper (Whisper large-v3-turbo by default) on 127.0.0.1 only. The browser posts one
turn's audio as a 16-bit mono WAV and gets the text back. Audio never leaves this computer and is
never written to disk.

    POST /transcribe?lang=en|zh|auto&prompt=<vocabulary>   body: audio/wav   -> {"text", "language", "ms", "model"}
    GET  /health                                                             -> {"model", "device", "ready"}

Run with tools/speech-server/run.sh (sets the CUDA library path for the pip-installed cuDNN/cuBLAS).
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
from faster_whisper import WhisperModel

MODEL = os.environ.get("ST_MODEL", "large-v3-turbo")
PORT = int(os.environ.get("ST_PORT", "8770"))
DEVICE = os.environ.get("ST_DEVICE", "cuda")
COMPUTE = os.environ.get("ST_COMPUTE", "float16" if DEVICE == "cuda" else "int8")
ORIGINS = {
    "http://127.0.0.1:5173", "http://localhost:5173",
    "http://127.0.0.1:5175", "http://localhost:5175",
}
MAX_BYTES = 16000 * 2 * 120  # two minutes of 16 kHz 16-bit audio

print(f"[speech] loading {MODEL} on {DEVICE} ({COMPUTE})", flush=True)
t0 = time.time()
model = WhisperModel(MODEL, device=DEVICE, compute_type=COMPUTE)
lock = threading.Lock()
# Warm-up: the first call builds the CUDA kernels.
list(model.transcribe(np.zeros(16000, dtype=np.float32), language="en")[0])
print(f"[speech] ready in {time.time() - t0:.1f} s on http://127.0.0.1:{PORT}", flush=True)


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
        origin = self.headers.get("Origin", "")
        if origin in ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Headers", "content-type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        # Chrome's Private Network Access preflight for a public page calling localhost.
        self.send_header("Access-Control-Allow-Private-Network", "true")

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
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        if urlparse(self.path).path == "/health":
            self._json(200, {"model": MODEL, "device": DEVICE, "compute": COMPUTE, "ready": True})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        url = urlparse(self.path)
        if url.path != "/transcribe":
            self._json(404, {"error": "not found"})
            return
        n = int(self.headers.get("Content-Length", "0"))
        if n <= 44 or n > MAX_BYTES:
            self._json(400, {"error": f"bad audio size {n}"})
            return
        q = parse_qs(url.query)
        lang = (q.get("lang", ["en"])[0] or "en").lower()
        prompt = (q.get("prompt", [""])[0] or "").strip()[:600] or None
        try:
            audio = wav_to_float(self.rfile.read(n))
        except Exception as err:  # noqa: BLE001
            self._json(400, {"error": f"bad wav: {err}"})
            return
        start = time.time()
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
            )
            text = " ".join(s.text.strip() for s in segments).strip()
        ms = int((time.time() - start) * 1000)
        self._json(200, {"text": text, "language": info.language, "ms": ms, "model": MODEL,
                         "audioSec": round(len(audio) / 16000, 2)})

    def log_message(self, *args) -> None:  # keep the console to our own lines
        pass


ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
