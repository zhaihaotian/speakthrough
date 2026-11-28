# Speech server (the Whisper engine)

Speakthrough hears the candidate with one speech engine per interview, chosen in Setup: Gemini Nano
in Chrome, or Whisper large-v3-turbo on your own NVIDIA GPU. This folder is the Whisper engine: a
small HTTP server on `http://127.0.0.1:8770` that takes a WAV clip and answers with its text.

## Start it

```bash
tools/speech-server/setup.sh
```

The first run creates a Python environment in `~/.cache/speakthrough-speech/.venv` (it needs
[uv](https://docs.astral.sh/uv/)) with faster-whisper and the CUDA libraries, downloads the model
and builds the GPU kernels. Later runs start in a few seconds. It is ready when it prints
`[speech] listening on http://127.0.0.1:8770`. Leave it running while you practice.

Settings (environment variables): `ST_PORT` (default 8770), `ST_MODEL` (default `large-v3-turbo`),
`ST_DEVICE` (`cuda`, or `cpu` for a slow test without a GPU), `ST_VENV` (the environment folder).

## Using it from the app

In Setup, pick **Whisper** and press **Connect**. The card turns ready once `GET /health` answers
with `device: cuda`; it checks again every few seconds while the card is selected.

On the hosted site (`https://speakthrough-ce8dc.web.app` or `.firebaseapp.com`) Chrome asks once
per site whether the page may connect to apps on this computer. In Chrome 145 and later the prompt
reads "Access other apps and services on this device" and the site setting is called "Apps on
device"; in Chrome 142 to 144 it reads "Look for and connect to any device on your local network"
("Local network access"). Choose **Allow**. If you blocked it, open the site settings from the icon
left of the address bar, set that permission to Allow, and reload. A page served from this
computer (the dev server) is not asked.

## API

| Request | Answer |
|---|---|
| `GET /health` | `{"model", "device", "compute", "ready"}` |
| `POST /transcribe?lang=en\|zh\|auto&prompt=<words>`, body `audio/wav` (16-bit PCM) | `{"text", "language", "ms", "model", "audioSec"}` |

The app sends `lang=en` for a turn and `lang=auto` for the Chinese help hold. Every reply, errors
included, carries `Access-Control-Allow-Origin` for the app's origins (the two hosted origins, the
dev servers on `127.0.0.1:5173`, `:5175`, `:5176`, `localhost:5173`, `npm run preview` on
`127.0.0.1:4173` and `localhost:4173`, and the e2e server on `127.0.0.1:5199`), and `OPTIONS` answers
the CORS preflight, including Chrome's Private Network Access question
(`Access-Control-Allow-Private-Network: true`). The server listens on `127.0.0.1` only. Its tests:
`python3 -m unittest discover -s tools/speech-server`.
