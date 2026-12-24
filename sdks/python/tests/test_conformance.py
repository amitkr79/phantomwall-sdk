import json
import os
import sys
import unittest

SDK_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
REPO_ROOT = os.path.abspath(os.path.join(SDK_ROOT, "..", ".."))
sys.path.insert(0, SDK_ROOT)

from phantomwall.engine import (  # noqa: E402
    Phantomwall,
    PhantomwallConfig,
    ThreatSignal,
    classify_threat,
    compute_threat_score,
    make_decision,
    sign_challenge,
    verify_hmac,
)
from phantomwall.adapters import WSGIMiddleware  # noqa: E402


class TestPythonConformance(unittest.TestCase):
    def setUp(self) -> None:
        fx_path = os.path.join(REPO_ROOT, "tests", "conformance", "fixtures.json")
        with open(fx_path, "r", encoding="utf-8") as fh:
            self.fixtures = json.load(fh)
        self.engine = Phantomwall()
        self.engine.load_fingerprints(
            os.path.join(REPO_ROOT, "packages", "core", "src", "data", "fingerprints.json")
        )

    def test_scoring_conformance(self) -> None:
        cfg = PhantomwallConfig()
        for tc in self.fixtures["scoringCases"]:
            sigs = [
                ThreatSignal(s["source"], s["weight"], s["confidence"], score=s["score"])
                for s in tc["signals"]
            ]
            score = compute_threat_score(sigs)
            level = classify_threat(score)
            action = make_decision(score, cfg, 0, sigs).action
            self.assertEqual(score, tc["expectedScore"], tc["name"])
            self.assertEqual(level, tc["expectedLevel"], tc["name"])
            self.assertEqual(action, tc["expectedAction"], tc["name"])

    def test_fingerprint_conformance(self) -> None:
        for tc in self.fixtures["fingerprintCases"]:
            entry = self.engine.trie.match(tc["userAgent"])
            if tc["expectedBotName"] is None:
                self.assertIsNone(entry, tc["name"])
            else:
                self.assertIsNotNone(entry, tc["name"])
                self.assertEqual(entry["name"], tc["expectedBotName"], tc["name"])
                self.assertEqual(entry["category"], tc["expectedCategory"], tc["name"])

    def test_wsgi_middleware_and_hmac(self) -> None:
        def app(_env, start_response):
            start_response("200 OK", [("Content-Type", "text/plain")])
            return [b"hello"]

        mw = WSGIMiddleware(app, self.engine)
        captured = {}

        def start_resp(status, headers, _exc=None):
            captured["status"] = status
            captured["headers"] = dict(headers)

        body = list(mw({"PATH_INFO": "/", "REMOTE_ADDR": "198.51.100.1", "HTTP_USER_AGENT": "GPTBot/1.0"}, start_resp))
        self.assertTrue(captured["status"].startswith("403"))
        self.assertEqual(body, [b"Forbidden"])

        sig = sign_challenge("secret", "payload")
        self.assertTrue(verify_hmac("secret", "payload", sig))
        self.assertFalse(verify_hmac("secret", "tampered", sig))


if __name__ == "__main__":
    unittest.main()
