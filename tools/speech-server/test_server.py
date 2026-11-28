"""CORS answers of the speech server, without the model: python3 -m unittest discover -s tools/speech-server"""
import http.client
import os
import sys
import threading
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import server  # noqa: E402

HOSTED = "https://speakthrough-ce8dc.web.app"


class CorsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        # Port 0: a free port, never the owner's running server on 8770.
        cls.httpd = server.serve(0)
        cls.port = cls.httpd.server_address[1]
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def request(self, method: str, path: str, headers: dict[str, str]) -> http.client.HTTPResponse:
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        self.addCleanup(conn.close)
        conn.request(method, path, headers=headers)
        res = conn.getresponse()
        res.read()
        return res

    def preflight(self, origin: str, **extra: str) -> http.client.HTTPResponse:
        return self.request("OPTIONS", "/transcribe", {
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
            **extra,
        })

    def test_preview_build_origins_are_allowed(self) -> None:
        for origin in ("http://127.0.0.1:4173", "http://localhost:4173"):
            res = self.preflight(origin)
            self.assertEqual(res.status, 204)
            self.assertEqual(res.getheader("Access-Control-Allow-Origin"), origin)

    def test_private_network_preflight_is_allowed(self) -> None:
        res = self.preflight(HOSTED, **{"Access-Control-Request-Private-Network": "true"})
        self.assertEqual(res.status, 204)
        self.assertEqual(res.getheader("Access-Control-Allow-Origin"), HOSTED)
        self.assertEqual(res.getheader("Access-Control-Allow-Private-Network"), "true")

    def test_plain_preflight_gets_no_private_network_answer(self) -> None:
        res = self.preflight(HOSTED)
        self.assertEqual(res.getheader("Access-Control-Allow-Origin"), HOSTED)
        self.assertIsNone(res.getheader("Access-Control-Allow-Private-Network"))

    def test_unknown_origin_gets_no_allow_origin(self) -> None:
        res = self.preflight("https://example.com", **{"Access-Control-Request-Private-Network": "true"})
        self.assertIsNone(res.getheader("Access-Control-Allow-Origin"))

    def test_error_reply_carries_allow_origin(self) -> None:
        res = self.request("GET", "/nothing", {"Origin": HOSTED})
        self.assertEqual(res.status, 404)
        self.assertEqual(res.getheader("Access-Control-Allow-Origin"), HOSTED)


if __name__ == "__main__":
    unittest.main()
