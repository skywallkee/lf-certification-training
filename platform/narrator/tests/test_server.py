"""
Tests for the narrator HTTP service without the voice model: kokoro_onnx and soundfile are replaced by small fakes
before server.py is imported, so these run anywhere with Python 3.12 and no packages (python -m unittest).
"""

import http.client
import json
import socket
import sys
import threading
import types
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path


class FakeKokoro:
    calls = []
    fail = False

    def __init__(self, model, voices):
        pass

    def get_voices(self):
        return ["af_heart", "bf_emma"]

    def create(self, text, voice, speed, lang):
        FakeKokoro.calls.append({"text": text, "voice": voice, "speed": speed, "lang": lang})
        if FakeKokoro.fail:
            raise RuntimeError("synthesis broke")
        return [0.0] * 24000, 24000  # one second of silence


def fake_write(out, samples, rate, format):
    out.write(b"ID3fake-mp3")


sys.modules["kokoro_onnx"] = types.SimpleNamespace(Kokoro=FakeKokoro)
sys.modules["soundfile"] = types.SimpleNamespace(write=fake_write)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402

server.log.disabled = True


class NarratorHttpTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        cls.port = cls.httpd.server_address[1]
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def setUp(self):
        FakeKokoro.calls.clear()
        FakeKokoro.fail = False

    def request(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        data = json.dumps(body).encode() if isinstance(body, dict) else body
        conn.request(method, path, body=data, headers=headers or {})
        res = conn.getresponse()
        out = res.status, res.getheader("content-type"), res.read()
        conn.close()
        return out

    def test_health_and_voices(self):
        self.assertEqual(self.request("GET", "/health")[0], 200)
        status, _, body = self.request("GET", "/voices")
        self.assertEqual((status, json.loads(body)), (200, ["af_heart", "bf_emma"]))
        self.assertEqual(self.request("GET", "/nothing")[0], 404)
        self.assertEqual(self.request("POST", "/health", {})[0], 404)

    def test_speaks_a_sentence_as_mp3_with_the_voice_accent(self):
        status, ctype, body = self.request("POST", "/speak", {"text": "Pods run containers.", "voice": "bf_emma", "speed": 1.2})
        self.assertEqual((status, ctype, body), (200, "audio/mpeg", b"ID3fake-mp3"))
        self.assertEqual(FakeKokoro.calls, [{"text": "Pods run containers.", "voice": "bf_emma", "speed": 1.2, "lang": "en-gb"}])
        self.request("POST", "/speak", {"text": "Hi."})
        self.assertEqual(FakeKokoro.calls[-1]["lang"], "en-us")

    def test_rejects_bad_requests_without_synthesising(self):
        bad = [
            {"text": ""},
            {"text": "   "},
            {"text": "x" * (server.MAX_TEXT + 1)},
            {"text": "ok", "voice": "../../etc/passwd"},
            {"text": "ok", "speed": 5},
            {"text": "ok", "speed": 0.1},
            {"text": "ok", "speed": "fast"},
        ]
        for body in bad:
            with self.subTest(body=body):
                status, _, out = self.request("POST", "/speak", body)
                self.assertEqual(status, 400)
                self.assertIn("error", json.loads(out))
        self.assertEqual(self.request("POST", "/speak", b"{not json", {"content-type": "application/json"})[0], 400)
        self.assertEqual(FakeKokoro.calls, [])

    def test_refuses_large_and_negative_bodies(self):
        self.assertEqual(self.request("POST", "/speak", b"x" * 16_001)[0], 400)
        # A negative length would make the server read until the client hangs up, holding a thread.
        with socket.create_connection(("127.0.0.1", self.port), timeout=5) as s:
            s.sendall(b"POST /speak HTTP/1.1\r\nHost: x\r\nContent-Length: -1\r\n\r\n")
            self.assertIn(b" 400 ", s.recv(200))
        self.assertEqual(self.request("POST", "/speak", b"", {"content-length": "abc"})[0], 400)

    def test_a_synthesis_failure_answers_500_and_the_next_sentence_still_works(self):
        FakeKokoro.fail = True
        self.assertEqual(self.request("POST", "/speak", {"text": "Broken."})[0], 500)
        FakeKokoro.fail = False
        self.assertEqual(self.request("POST", "/speak", {"text": "Fine."})[0], 200)

    def test_lesson_header_is_cleaned_before_it_reaches_the_log(self):
        seen = []
        original = server.batches.start
        server.batches.start = lambda lesson, voice: seen.append(lesson)
        try:
            self.request("POST", "/speak", {"text": "Hi."}, {"x-lesson": "cka-pods INJECTED $(rm -rf /) \x1b[31m"})
        finally:
            server.batches.start = original
        self.assertEqual(seen, ["cka-podsINJECTEDrm-rf31m"])


class BatchesTest(unittest.TestCase):
    def test_one_summary_per_lesson_after_it_goes_quiet(self):
        now = [0.0]
        b = server.Batches(idle=15, clock=lambda: now[0])
        b.start("cka-pods", "af_heart")
        b.done("cka-pods", audio=3.0, work=1.0)
        b.start("cka-pods", "af_heart")
        b.done("cka-pods", audio=2.0, work=1.0, failed=True)
        now[0] = 10
        b.flush()
        self.assertIn("cka-pods", b.open)
        now[0] = 30
        b.flush()
        self.assertEqual(b.open, {})

    def test_done_for_an_unknown_lesson_is_ignored(self):
        b = server.Batches()
        b.done("never-started", 1.0, 1.0)
        self.assertEqual(b.open, {})

    def test_plural(self):
        self.assertEqual(server.plural(1, "sentence"), "1 sentence")
        self.assertEqual(server.plural(2, "sentence"), "2 sentences")


if __name__ == "__main__":
    unittest.main()
