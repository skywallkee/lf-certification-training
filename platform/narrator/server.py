"""
The lesson video narrator: a small HTTP service that turns one sentence into speech with Kokoro (82M parameters,
Apache-2.0 weights) on the CPU, so lesson videos are narrated without any paid or online service.

    POST /speak   {"text": "...", "voice": "af_heart", "speed": 1.0}  ->  audio/mpeg
    GET  /health  ->  200 once the model is loaded
    GET  /voices  ->  the voice ids

The web app calls it once per sentence and caches the MP3 (platform/apps/web/src/server/narration.ts); this service
keeps nothing. One sentence is synthesised at a time, which keeps memory flat on a laptop.

Logs: the configuration at start, then one line when a lesson's narration starts and one when it ends (sentences,
seconds of audio, time taken, failures), plus warnings for rejected requests and errors. The web app names the lesson
in the x-lesson header. LOG_LEVEL=debug adds a line per sentence; LOG_LEVEL=warning keeps only problems.
"""

import io
import json
import logging
import os
import signal
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import soundfile as sf
from kokoro_onnx import Kokoro

MODEL = os.environ.get("NARRATOR_MODEL", "/models/kokoro-v1.0.int8.onnx")
VOICES = os.environ.get("NARRATOR_VOICES", "/models/voices-v1.0.bin")
PORT = int(os.environ.get("PORT", "8880"))
MAX_TEXT = 1500
# A lesson's narration counts as finished after this many seconds without a sentence for it.
IDLE_SECONDS = float(os.environ.get("NARRATOR_IDLE_SECONDS", "15"))
LOG_LEVEL = os.environ.get("LOG_LEVEL", "info").strip().upper() or "INFO"
if LOG_LEVEL == "WARN":
    LOG_LEVEL = "WARNING"
if LOG_LEVEL not in ("DEBUG", "INFO", "WARNING", "ERROR"):
    LOG_LEVEL = "INFO"


class Format(logging.Formatter):
    def format(self, record):
        level = "" if record.levelno == logging.INFO else f"{record.levelname.lower()}: "
        trace = f"\n{self.formatException(record.exc_info)}" if record.exc_info else ""
        return f"[narrator] {level}{record.getMessage()}{trace}"


handler = logging.StreamHandler()
handler.setFormatter(Format())
log = logging.getLogger("narrator")
log.addHandler(handler)
log.setLevel(LOG_LEVEL)
log.propagate = False


def plural(n: int, word: str) -> str:
    return f"{n} {word}" if n == 1 else f"{n} {word}s"


class Batches:
    """Groups sentences into one start line and one summary line per lesson, instead of a line per sentence."""

    def __init__(self, idle: float = IDLE_SECONDS, clock=time.monotonic):
        self.idle = idle
        self.clock = clock
        self.open = {}
        self.lock = threading.Lock()

    def start(self, lesson: str, voice: str):
        with self.lock:
            batch = self.open.get(lesson)
            if not batch:
                batch = self.open[lesson] = {"started": self.clock(), "sentences": 0, "audio": 0.0, "work": 0.0, "failed": 0}
                log.info("%s: narrating (voice %s)", lesson, voice)
            batch["last"] = self.clock()

    def done(self, lesson: str, audio: float, work: float, failed: bool = False):
        with self.lock:
            batch = self.open.get(lesson)
            if not batch:
                return
            batch["last"] = self.clock()
            if failed:
                batch["failed"] += 1
            else:
                batch["sentences"] += 1
                batch["audio"] += audio
                batch["work"] += work

    def flush(self, everything: bool = False):
        """Logs the summary of every lesson that has been quiet for `idle` seconds (or of all of them)."""
        with self.lock:
            now = self.clock()
            for lesson in [k for k, b in self.open.items() if everything or now - b["last"] >= self.idle]:
                b = self.open.pop(lesson)
                took = b["last"] - b["started"]
                speed = f", {b['audio'] / b['work']:.1f}x real time" if b["work"] > 0 else ""
                failed = f", {b['failed']} failed" if b["failed"] else ""
                log.log(
                    logging.WARNING if b["failed"] else logging.INFO,
                    "%s: narrated %s, %.0fs of audio in %.0fs%s%s",
                    lesson, plural(b["sentences"], "sentence"), b["audio"], took, speed, failed,
                )

    def watch(self):
        while True:
            time.sleep(1)
            self.flush()

# Pronunciation fixes ("etcd" -> "et-see-dee") are applied by the web app before it calls /speak, from the one
# lexicon in platform/packages/curriculum/src/pronunciation.ts, so captions, this narrator and the browser's fallback
# voice all agree. This service speaks the text it is given.

load_started = time.monotonic()
try:
    kokoro = Kokoro(MODEL, VOICES)
except Exception:
    log.exception("could not load the voice model %s", MODEL)
    raise
known_voices = set(kokoro.get_voices())
load_seconds = time.monotonic() - load_started
lock = threading.Lock()
batches = Batches()


class Handler(BaseHTTPRequestHandler):
    server_version = "lfct-narrator"

    def log_message(self, fmt, *args):  # no line per request: see the module docstring for what is logged
        pass

    def lesson(self) -> str:
        """The lesson this sentence belongs to (x-lesson, set by the web app), for the log only."""
        name = "".join(c for c in self.headers.get("x-lesson", "")[:80] if c.isalnum() or c in "-_.")
        return name or "other requests"

    def send(self, status: int, body: bytes, content_type: str = "application/json"):
        self.send_response(status)
        self.send_header("content-type", content_type)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            return self.send(200, b'{"ok":true}')
        if self.path == "/voices":
            return self.send(200, json.dumps(sorted(known_voices)).encode())
        self.send(404, b'{"error":"not found"}')

    def do_POST(self):
        if self.path != "/speak":
            return self.send(404, b'{"error":"not found"}')
        try:
            length = int(self.headers.get("content-length", "0"))
            if length > 16_000:
                raise ValueError("request too large")
            if length < 0:
                # read(-1) would wait for the caller to hang up, holding this thread.
                raise ValueError("bad content-length")
            req = json.loads(self.rfile.read(length) or b"{}")
            text = str(req.get("text", "")).strip()
            voice = str(req.get("voice", "af_heart"))
            speed = float(req.get("speed", 1.0))
            if not text or len(text) > MAX_TEXT:
                raise ValueError(f"text must be 1 to {MAX_TEXT} characters")
            if voice not in known_voices:
                raise ValueError(f"unknown voice {voice}")
            if not 0.5 <= speed <= 2.0:
                raise ValueError("speed must be between 0.5 and 2")
        except (ValueError, json.JSONDecodeError) as err:
            log.warning("%s: rejected a request: %s", self.lesson(), err)
            return self.send(400, json.dumps({"error": str(err)}).encode())
        lesson = self.lesson()
        lang = "en-gb" if voice.startswith("b") else "en-us"
        batches.start(lesson, voice)
        try:
            with lock:
                started = time.monotonic()
                samples, rate = kokoro.create(text, voice=voice, speed=speed, lang=lang)
                out = io.BytesIO()
                sf.write(out, samples, rate, format="MP3")
                work = time.monotonic() - started
        except Exception:
            batches.done(lesson, 0, 0, failed=True)
            log.exception("%s: could not narrate: %s", lesson, text[:80])
            return self.send(500, b'{"error":"synthesis failed"}')
        audio = len(samples) / rate
        batches.done(lesson, audio, work)
        log.debug("%s: %s %.1fs of audio in %.1fs: %s", lesson, voice, audio, work, text[:60])
        try:
            self.send(200, out.getvalue(), "audio/mpeg")
        except OSError:
            log.debug("%s: the caller went away before the audio was sent", lesson)


if __name__ == "__main__":
    log.info("model %s loaded in %.1fs, %s", os.path.basename(MODEL), load_seconds, plural(len(known_voices), "voice"))
    log.info("listening on :%d (log level %s; LOG_LEVEL=debug logs every sentence)", PORT, LOG_LEVEL.lower())
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    threading.Thread(target=batches.watch, daemon=True).start()
    # Stop cleanly on `docker compose stop`, so a lesson in progress still gets its summary line.
    signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=server.shutdown).start())
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    batches.flush(everything=True)
    log.info("stopped")
