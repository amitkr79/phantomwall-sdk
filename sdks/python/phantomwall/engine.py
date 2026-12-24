from dataclasses import dataclass, field
import hashlib
import hmac
import json
import secrets
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

KNOWN_BOT_JA4: Dict[str, str] = {
    "a0e9f5d64349fb13": "puppeteer",
    "cd08e31494f9531f": "playwright",
    "9e10692f1b7f7822": "selenium",
    "e7d705a3286e19ea": "python-requests",
    "b32309a26951912b": "golang-net-http",
    "3b5074b1b5d032e5": "node-fetch",
    "48d6f7e82a93b1c0": "headless-chrome",
    "5c7e8f9a3b04c2d1": "curl",
    "6d8f9a0b4c15d3e2": "wget",
    "7e9a0b1c5d26e4f3": "scrapy",
}

TLS_HEADERS = (
    "x-ja4-hash",
    "x-ja3-hash",
    "x-tls-fingerprint",
    "cf-ja3-hash",
    "x-forwarded-tls-fingerprint",
)

CATEGORY_PRIORITY = (
    "ai_scraper",
    "headless_browser",
    "distributed_bot",
    "curl_like",
    "search_engine",
    "unknown",
    "human",
)


@dataclass
class ThreatSignal:
    source: str
    weight: float
    confidence: float
    score: Optional[float] = None
    value: Dict[str, Any] = field(default_factory=dict)
    timestamp: int = field(default_factory=lambda: int(time.time() * 1000))


@dataclass
class ThreatDecision:
    action: str
    reason: str
    confidence: float
    applied_rules: List[str]


@dataclass
class ThreatAssessment:
    session_id: str
    score: int
    level: str
    category: str
    signals: List[ThreatSignal]
    decision: ThreatDecision
    assessed_at: int


@dataclass
class PhantomwallConfig:
    challenge_at: int = 40
    degrade_at: int = 60
    poison_at: int = 75
    block_at: int = 90
    enable_poison: bool = False
    enable_poi: bool = True
    enable_metrics: bool = False
    session_ttl_sec: int = 1800
    max_sessions: int = 10_000
    max_sessions_per_ip: int = 50
    rate_limit_max: int = 120
    rate_limit_window_sec: int = 60
    admin_token: str = ""
    allowlist_ips: Tuple[str, ...] = ()


def compute_threat_score(signals: List[ThreatSignal]) -> int:
    if not signals:
        return 0
    weighted_sum = 0.0
    total_weight = 0.0
    for s in signals:
        eff = s.weight * s.confidence
        sig_score = s.score if s.score is not None else s.weight
        weighted_sum += sig_score * eff
        total_weight += eff
    if total_weight == 0:
        return 0
    base_score = (weighted_sum / total_weight) * 100.0
    mult = min(1.3, 1.0 + (len(signals) - 1) * 0.1)
    # Match JS Math.round (half away from zero for positive values)
    rounded = int(base_score * mult + 0.5)
    return max(0, min(100, rounded))


def classify_threat(score: int) -> str:
    if score >= 90:
        return "critical"
    if score >= 70:
        return "high"
    if score >= 45:
        return "medium"
    if score >= 20:
        return "low"
    return "none"


def make_decision(
    score: int,
    config: PhantomwallConfig,
    session_score: int,
    signals: List[ThreatSignal],
) -> ThreatDecision:
    if session_score == 0 and not signals:
        return ThreatDecision("allow", "No threat signals detected", 0.95, ["clean_session"])
    if score >= config.block_at:
        return ThreatDecision("block", f"Score {score} exceeds block threshold {config.block_at}", 0.9, ["threshold:block"])
    if score >= config.poison_at and config.enable_poison:
        return ThreatDecision("poison", f"Score {score} exceeds poison threshold", 0.85, ["threshold:poison"])
    if score >= config.degrade_at:
        return ThreatDecision("degrade", f"Score {score} exceeds degrade threshold", 0.8, ["threshold:degrade"])
    if score >= config.challenge_at and config.enable_poi:
        return ThreatDecision("challenge", f"Score {score} exceeds challenge threshold", 0.7, ["threshold:challenge"])
    if score >= 15:
        return ThreatDecision("monitor", "Low-level signals detected", 0.5, ["low_signal:monitor"])
    return ThreatDecision("allow", "Score below all thresholds", 0.5, ["below_thresholds"])


class _TrieNode:
    __slots__ = ("children", "entries")

    def __init__(self) -> None:
        self.children: Dict[str, _TrieNode] = {}
        self.entries: List[Dict[str, Any]] = []


class PatternTrie:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._root = _TrieNode()

    def load_database(self, db: Dict[str, Any]) -> None:
        root = _TrieNode()
        for entry in db.get("entries", []):
            for pat in entry.get("patterns", {}).get("userAgent", []):
                if not pat:
                    continue
                node = root
                for ch in pat.lower():
                    node = node.children.setdefault(ch, _TrieNode())
                node.entries.append(entry)
        with self._lock:
            self._root = root

    def load_file(self, path: str) -> None:
        with open(path, "r", encoding="utf-8") as fh:
            self.load_database(json.load(fh))

    def match(self, user_agent: str) -> Optional[Dict[str, Any]]:
        if not user_agent:
            return None
        lower = user_agent.lower()
        with self._lock:
            root = self._root
        best: Optional[Dict[str, Any]] = None
        for i in range(len(lower)):
            node = root
            for j in range(i, len(lower)):
                nxt = node.children.get(lower[j])
                if nxt is None:
                    break
                node = nxt
                for entry in node.entries:
                    if best is None or entry["confidence"] > best["confidence"]:
                        best = entry
        return best


def sign_challenge(secret: str, payload: str) -> str:
    return hmac.new(secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()


def verify_hmac(secret: str, payload: str, presented_hex: str) -> bool:
    expected = sign_challenge(secret, payload)
    return hmac.compare_digest(expected, presented_hex)


class Phantomwall:
    def __init__(self, config: Optional[PhantomwallConfig] = None) -> None:
        self.config = config or PhantomwallConfig()
        self.trie = PatternTrie()
        self._lock = threading.RLock()
        self._sessions: Dict[str, Dict[str, Any]] = {}
        self._rates: Dict[str, Tuple[int, float]] = {}
        self.total_requests = 0

    def load_fingerprints(self, path: str) -> None:
        self.trie.load_file(path)

    def _allow_rate(self, ip: str) -> bool:
        now = time.monotonic()
        with self._lock:
            entry = self._rates.get(ip)
            if entry is None or now >= entry[1]:
                self._rates[ip] = (1, now + self.config.rate_limit_window_sec)
                return True
            if entry[0] >= self.config.rate_limit_max:
                return False
            self._rates[ip] = (entry[0] + 1, entry[1])
            return True

    def evaluate(self, ip: str, headers: Dict[str, str]) -> ThreatAssessment:
        norm = {k.lower(): v for k, v in headers.items()}
        ua = norm.get("user-agent", "")
        key = f"{ip}:{ua}"
        now = time.time()

        with self._lock:
            self.total_requests += 1
            sess = self._sessions.get(key)
            if sess is None or now >= sess["expires_at"]:
                if len(self._sessions) >= self.config.max_sessions:
                    oldest = next(iter(self._sessions))
                    del self._sessions[oldest]
                sess = {
                    "id": secrets.token_hex(16),
                    "score": 0,
                    "expires_at": now + self.config.session_ttl_sec,
                }
                self._sessions[key] = sess
            else:
                sess["expires_at"] = now + self.config.session_ttl_sec
            prev_score = sess["score"]
            sess_id = sess["id"]

        if ip in self.config.allowlist_ips:
            return ThreatAssessment(
                sess_id, 0, "none", "human", [],
                ThreatDecision("allow", "Allowlisted", 1.0, ["allowlist"]),
                int(now * 1000),
            )

        signals: List[ThreatSignal] = []
        matched = self.trie.match(ua)
        if matched is not None:
            conf = float(matched["confidence"])
            for hdr, expected in matched.get("patterns", {}).get("headers", {}).items():
                actual = norm.get(hdr.lower(), "").lower()
                if actual and expected.lower() not in actual:
                    conf *= 0.8
                    break
            cat = matched["category"]
            weight = 0.5 if cat == "search_engine" else 1.0
            signals.append(
                ThreatSignal(
                    source=f"fingerprint:known_bot:{cat}",
                    weight=weight,
                    confidence=conf,
                    score=weight,
                    value={"botName": matched["name"], "category": cat},
                )
            )

        for hdr in TLS_HEADERS:
            fp = norm.get(hdr, "").strip().lower()
            if not fp:
                continue
            if fp in KNOWN_BOT_JA4:
                signals.append(
                    ThreatSignal(
                        source="tls:known_bot",
                        weight=0.9,
                        confidence=0.95,
                        score=0.9,
                        value={"fingerprint": fp, "identifiedAs": KNOWN_BOT_JA4[fp]},
                    )
                )
            break

        score = compute_threat_score(signals)
        level = classify_threat(score)
        decision = make_decision(score, self.config, prev_score, signals)
        category = signals[0].value.get("category", "unknown") if signals else ("unknown" if score >= 40 else "human")

        with self._lock:
            sess["score"] = score

        return ThreatAssessment(sess_id, score, level, category, signals, decision, int(now * 1000))
