package phantomwall

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

var knownBotJA4 = map[string]string{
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

var tlsHeaderNames = []string{
	"x-ja4-hash",
	"x-ja3-hash",
	"x-tls-fingerprint",
	"cf-ja3-hash",
	"x-forwarded-tls-fingerprint",
}

// Config configures the enterprise Go Phantomwall engine.
type Config struct {
	Mode            string
	Thresholds      Thresholds
	EnablePoison    bool
	EnablePoI       bool
	EnableMetrics   bool
	SessionTTL      time.Duration
	MaxSessions     int
	MaxSessionsIP   int
	RateLimitMax    int
	RateLimitWindow time.Duration
	AdminToken      string
	PoISecret       string
	AllowlistIPs    map[string]bool
	Logger          *slog.Logger
}

// DefaultConfig returns production-safe defaults matching the TypeScript SDK.
func DefaultConfig() Config {
	return Config{
		Mode:            "hybrid",
		Thresholds:      DefaultThresholds(),
		EnablePoI:       true,
		SessionTTL:      30 * time.Minute,
		MaxSessions:     10_000,
		MaxSessionsIP:   50,
		RateLimitMax:    120,
		RateLimitWindow: time.Minute,
		AllowlistIPs:    map[string]bool{},
		Logger:          slog.Default(),
	}
}

type sessionEntry struct {
	id        string
	ip        string
	score     int
	requests  int
	expiresAt time.Time
}

type rateEntry struct {
	count   int
	resetAt time.Time
}

type outcome struct {
	at  time.Time
	err bool
}

// Engine is a concurrency-safe, zero-dependency Phantomwall detection engine.
type Engine struct {
	cfg      Config
	trie     *PatternTrie
	started  time.Time
	mu       sync.RWMutex
	sessions map[string]*sessionEntry
	ipCounts map[string]int
	rates    map[string]*rateEntry
	outcomes []outcome
	openAt   *time.Time

	totalReqs   atomic.Int64
	totalErrors atomic.Int64
	actionReqs  sync.Map
	stopOnce    sync.Once
	stopCh      chan struct{}
}

// New creates a new Engine and starts bounded background TTL eviction.
func New(cfg Config) *Engine {
	if cfg.Thresholds.BlockAt == 0 {
		cfg.Thresholds = DefaultThresholds()
	}
	if cfg.SessionTTL <= 0 {
		cfg.SessionTTL = 30 * time.Minute
	}
	if cfg.MaxSessions <= 0 {
		cfg.MaxSessions = 10_000
	}
	if cfg.MaxSessionsIP <= 0 {
		cfg.MaxSessionsIP = 50
	}
	if cfg.RateLimitMax <= 0 {
		cfg.RateLimitMax = 120
	}
	if cfg.RateLimitWindow <= 0 {
		cfg.RateLimitWindow = time.Minute
	}
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}

	e := &Engine{
		cfg:      cfg,
		trie:     NewPatternTrie(),
		started:  time.Now(),
		sessions: make(map[string]*sessionEntry),
		ipCounts: make(map[string]int),
		rates:    make(map[string]*rateEntry),
		stopCh:   make(chan struct{}),
	}
	go e.cleanupLoop()
	return e
}

// Close stops background cleanup goroutines cleanly.
func (e *Engine) Close() {
	e.stopOnce.Do(func() { close(e.stopCh) })
}

// LoadFingerprints loads the shared fingerprints.json database atomically.
func (e *Engine) LoadFingerprints(path string) error {
	return e.trie.LoadFile(path)
}

// UpdateFingerprints replaces the active fingerprint DB at runtime without restart.
func (e *Engine) UpdateFingerprints(db FingerprintDatabase) {
	e.trie.LoadDatabase(db)
}

func (e *Engine) cleanupLoop() {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-e.stopCh:
			return
		case now := <-ticker.C:
			e.mu.Lock()
			for k, s := range e.sessions {
				if now.After(s.expiresAt) {
					delete(e.sessions, k)
					e.ipCounts[s.ip]--
					if e.ipCounts[s.ip] <= 0 {
						delete(e.ipCounts, s.ip)
					}
				}
			}
			for k, r := range e.rates {
				if now.After(r.resetAt) {
					delete(e.rates, k)
				}
			}
			e.mu.Unlock()
		}
	}
}

func (e *Engine) allowRate(ip string) bool {
	now := time.Now()
	e.mu.Lock()
	defer e.mu.Unlock()
	entry, ok := e.rates[ip]
	if !ok || now.After(entry.resetAt) {
		e.rates[ip] = &rateEntry{count: 1, resetAt: now.Add(e.cfg.RateLimitWindow)}
		return true
	}
	if entry.count >= e.cfg.RateLimitMax {
		return false
	}
	entry.count++
	return true
}

func (e *Engine) getOrCreateSession(ip, ua string) (*sessionEntry, bool) {
	key := ip + ":" + ua
	now := time.Now()

	e.mu.Lock()
	defer e.mu.Unlock()
	if s, ok := e.sessions[key]; ok && now.Before(s.expiresAt) {
		s.requests++
		s.expiresAt = now.Add(e.cfg.SessionTTL)
		return s, true
	}
	if e.ipCounts[ip] >= e.cfg.MaxSessionsIP || len(e.sessions) >= e.cfg.MaxSessions {
		return &sessionEntry{id: randomHex(8), ip: ip, expiresAt: now.Add(e.cfg.SessionTTL)}, false
	}
	s := &sessionEntry{
		id:        randomHex(16),
		ip:        ip,
		requests:  1,
		expiresAt: now.Add(e.cfg.SessionTTL),
	}
	e.sessions[key] = s
	e.ipCounts[ip]++
	return s, true
}

// Evaluate analyzes an incoming HTTP request and returns a ThreatAssessment.
func (e *Engine) Evaluate(ip string, headers http.Header) ThreatAssessment {
	e.totalReqs.Add(1)
	ua := headers.Get("User-Agent")
	sess, _ := e.getOrCreateSession(ip, ua)

	if e.cfg.AllowlistIPs[ip] {
		return ThreatAssessment{
			SessionID:  sess.id,
			Score:      0,
			Level:      "none",
			Category:   "human",
			Decision:   ThreatDecision{Action: "allow", Reason: "Allowlisted", Confidence: 1, AppliedRules: []string{"allowlist"}},
			AssessedAt: time.Now().UnixMilli(),
		}
	}

	var signals []ThreatSignal
	nowMs := time.Now().UnixMilli()

	// 1. Fingerprint trie check
	if entry, ok := e.trie.Match(ua); ok {
		conf := entry.Confidence
		for hdr, expected := range entry.Patterns.Headers {
			actual := strings.ToLower(headers.Get(hdr))
			if actual != "" && !strings.Contains(actual, strings.ToLower(expected)) {
				conf *= 0.8
				break
			}
		}
		weight := 1.0
		if entry.Category == "search_engine" {
			weight = 0.5
		}
		signals = append(signals, ThreatSignal{
			Source:     "fingerprint:known_bot:" + entry.Category,
			Weight:     weight,
			Confidence: conf,
			Score:      weight,
			HasScore:   true,
			Value:      map[string]any{"botId": entry.ID, "botName": entry.Name, "category": entry.Category},
			Timestamp:  nowMs,
		})
	}

	// 2. TLS JA4 header check
	for _, h := range tlsHeaderNames {
		fp := strings.TrimSpace(headers.Get(h))
		if fp == "" {
			continue
		}
		if botName, ok := knownBotJA4[strings.ToLower(fp)]; ok {
			signals = append(signals, ThreatSignal{
				Source:     "tls:known_bot",
				Weight:     0.9,
				Confidence: 0.95,
				Score:      0.9,
				HasScore:   true,
				Value:      map[string]any{"fingerprint": fp, "identifiedAs": botName},
				Timestamp:  nowMs,
			})
		}
		break
	}

	score := ComputeThreatScore(signals)
	level := ClassifyThreat(score)
	cat := ClassifyCategory(signals, score)
	e.mu.Lock()
	prevScore := sess.score
	sess.score = score
	e.mu.Unlock()

	decision := MakeDecision(score, e.cfg.Thresholds, e.cfg.EnablePoison, e.cfg.EnablePoI, prevScore, signals)

	if val, ok := e.actionReqs.Load(decision.Action); ok {
		val.(*atomic.Int64).Add(1)
	} else {
		c := &atomic.Int64{}
		c.Store(1)
		e.actionReqs.Store(decision.Action, c)
	}

	return ThreatAssessment{
		SessionID:  sess.id,
		Score:      score,
		Level:      level,
		Category:   cat,
		Signals:    signals,
		Decision:   decision,
		AssessedAt: nowMs,
	}
}

// CircuitOpen reports whether the fail-open circuit breaker is currently open.
func (e *Engine) CircuitOpen() bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.openAt == nil {
		return false
	}
	if time.Since(*e.openAt) >= 30*time.Second {
		e.openAt = nil
		e.outcomes = nil
		return false
	}
	return true
}

func (e *Engine) recordOutcome(isErr bool) {
	now := time.Now()
	e.mu.Lock()
	defer e.mu.Unlock()
	e.outcomes = append(e.outcomes, outcome{at: now, err: isErr})
	cutoff := now.Add(-60 * time.Second)
	drop := 0
	for drop < len(e.outcomes) && e.outcomes[drop].at.Before(cutoff) {
		drop++
	}
	if drop > 0 {
		e.outcomes = e.outcomes[drop:]
	}
	if e.openAt == nil && len(e.outcomes) >= 20 {
		errs := 0
		for _, o := range e.outcomes {
			if o.err {
				errs++
			}
		}
		if float64(errs)/float64(len(e.outcomes)) >= 0.05 {
			t := now
			e.openAt = &t
		}
	}
}

// ActiveSessions returns the count of active tracked sessions.
func (e *Engine) ActiveSessions() int {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return len(e.sessions)
}

// SignChallenge produces an HMAC-SHA256 signature matching PROTOCOL_SPEC.md.
func SignChallenge(secret, payload string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(payload))
	return hex.EncodeToString(mac.Sum(nil))
}

// VerifyHMAC compares two hex HMAC signatures in constant time.
func VerifyHMAC(secret, payload, presentedHex string) bool {
	expected := SignChallenge(secret, payload)
	return hmac.Equal([]byte(expected), []byte(presentedHex))
}

func randomHex(nBytes int) string {
	b := make([]byte, nBytes)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// PrometheusMetrics renders Prometheus 0.0.4 text format matching the TS SDK.
func (e *Engine) PrometheusMetrics() string {
	var sb strings.Builder
	openVal := 0
	if e.CircuitOpen() {
		openVal = 1
	}
	fmt.Fprintf(&sb, "# HELP phantomwall_requests_total Total requests evaluated by Phantomwall.\n")
	fmt.Fprintf(&sb, "# TYPE phantomwall_requests_total counter\n")
	fmt.Fprintf(&sb, "phantomwall_requests_total %d\n", e.totalReqs.Load())
	fmt.Fprintf(&sb, "phantomwall_errors_total %d\n", e.totalErrors.Load())
	fmt.Fprintf(&sb, "phantomwall_active_sessions %d\n", e.ActiveSessions())
	fmt.Fprintf(&sb, "phantomwall_circuit_breaker_open %d\n", openVal)
	e.actionReqs.Range(func(k, v any) bool {
		fmt.Fprintf(&sb, "phantomwall_action_total{action=%q} %d\n", k.(string), v.(*atomic.Int64).Load())
		return true
	})
	return sb.String()
}
