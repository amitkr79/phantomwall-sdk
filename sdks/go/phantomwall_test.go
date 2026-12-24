package phantomwall

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

type fixtureFile struct {
	ScoringCases []struct {
		Name   string `json:"name"`
		Signals []struct {
			Source     string  `json:"source"`
			Weight     float64 `json:"weight"`
			Confidence float64 `json:"confidence"`
			Score      float64 `json:"score"`
		} `json:"signals"`
		ExpectedScore  int    `json:"expectedScore"`
		ExpectedLevel  string `json:"expectedLevel"`
		ExpectedAction string `json:"expectedAction"`
	} `json:"scoringCases"`
	FingerprintCases []struct {
		Name             string            `json:"name"`
		UserAgent        string            `json:"userAgent"`
		Headers          map[string]string `json:"headers"`
		ExpectedBotName  *string           `json:"expectedBotName"`
		ExpectedCategory *string           `json:"expectedCategory"`
	} `json:"fingerprintCases"`
}

func TestConformanceFixtures(t *testing.T) {
	fixturePath := filepath.Join("..", "..", "tests", "conformance", "fixtures.json")
	raw, err := os.ReadFile(fixturePath)
	if err != nil {
		t.Fatalf("read fixtures: %v", err)
	}
	var fx fixtureFile
	if err := json.Unmarshal(raw, &fx); err != nil {
		t.Fatalf("parse fixtures: %v", err)
	}

	th := DefaultThresholds()
	for _, tc := range fx.ScoringCases {
		t.Run("scoring/"+tc.Name, func(t *testing.T) {
			sigs := make([]ThreatSignal, len(tc.Signals))
			for i, s := range tc.Signals {
				sigs[i] = ThreatSignal{
					Source:     s.Source,
					Weight:     s.Weight,
					Confidence: s.Confidence,
					Score:      s.Score,
					HasScore:   true,
				}
			}
			gotScore := ComputeThreatScore(sigs)
			gotLevel := ClassifyThreat(gotScore)
			gotAction := MakeDecision(gotScore, th, false, true, 0, sigs).Action
			if gotScore != tc.ExpectedScore || gotLevel != tc.ExpectedLevel || gotAction != tc.ExpectedAction {
				t.Fatalf("got (%d, %s, %s), want (%d, %s, %s)",
					gotScore, gotLevel, gotAction, tc.ExpectedScore, tc.ExpectedLevel, tc.ExpectedAction)
			}
		})
	}

	engine := New(DefaultConfig())
	defer engine.Close()
	dbPath := filepath.Join("..", "..", "packages", "core", "src", "data", "fingerprints.json")
	if err := engine.LoadFingerprints(dbPath); err != nil {
		t.Fatalf("load fingerprints: %v", err)
	}

	for _, tc := range fx.FingerprintCases {
		t.Run("fingerprint/"+tc.Name, func(t *testing.T) {
			entry, ok := engine.trie.Match(tc.UserAgent)
			if tc.ExpectedBotName == nil {
				if ok {
					t.Fatalf("expected no match for %q, got %q", tc.UserAgent, entry.Name)
				}
				return
			}
			if !ok || entry.Name != *tc.ExpectedBotName || entry.Category != *tc.ExpectedCategory {
				t.Fatalf("got (%v, %q, %q), want (%q, %q)",
					ok, entry.Name, entry.Category, *tc.ExpectedBotName, *tc.ExpectedCategory)
			}
		})
	}
}

func TestMiddlewareEndToEnd(t *testing.T) {
	cfg := DefaultConfig()
	cfg.EnableMetrics = true
	engine := New(cfg)
	defer engine.Close()
	_ = engine.LoadFingerprints(filepath.Join("..", "..", "packages", "core", "src", "data", "fingerprints.json"))

	handler := engine.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("OK"))
	}))

	// 1. GPTBot → 403
	reqBot := httptest.NewRequest(http.MethodGet, "/products", nil)
	reqBot.RemoteAddr = "198.51.100.10:1234"
	reqBot.Header.Set("User-Agent", "Mozilla/5.0 (compatible; GPTBot/1.0)")
	rrBot := httptest.NewRecorder()
	handler.ServeHTTP(rrBot, reqBot)
	if rrBot.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for GPTBot, got %d", rrBot.Code)
	}

	// 2. Normal Chrome → 200
	reqHuman := httptest.NewRequest(http.MethodGet, "/", nil)
	reqHuman.RemoteAddr = "198.51.100.20:1234"
	reqHuman.Header.Set("User-Agent", "Mozilla/5.0 Chrome/126.0.0.0 Safari/537.36")
	rrHuman := httptest.NewRecorder()
	handler.ServeHTTP(rrHuman, reqHuman)
	if rrHuman.Code != http.StatusOK {
		t.Fatalf("expected 200 for Chrome, got %d", rrHuman.Code)
	}

	// 3. WebSocket upgrade passthrough → 200
	reqWS := httptest.NewRequest(http.MethodGet, "/ws", nil)
	reqWS.Header.Set("Upgrade", "websocket")
	rrWS := httptest.NewRecorder()
	handler.ServeHTTP(rrWS, reqWS)
	if rrWS.Code != http.StatusOK {
		t.Fatalf("expected 200 for WebSocket, got %d", rrWS.Code)
	}

	// 4. Health & Prometheus metrics
	rrHealth := httptest.NewRecorder()
	handler.ServeHTTP(rrHealth, httptest.NewRequest(http.MethodGet, HealthEndpoint, nil))
	if rrHealth.Code != http.StatusOK || !strings.Contains(rrHealth.Body.String(), `"status":"ok"`) {
		t.Fatalf("unexpected health response: %d %s", rrHealth.Code, rrHealth.Body.String())
	}

	rrMetrics := httptest.NewRecorder()
	handler.ServeHTTP(rrMetrics, httptest.NewRequest(http.MethodGet, MetricsEndpoint, nil))
	if rrMetrics.Code != http.StatusOK || !strings.Contains(rrMetrics.Body.String(), "phantomwall_requests_total") {
		t.Fatalf("unexpected metrics response: %d %s", rrMetrics.Code, rrMetrics.Body.String())
	}

	// 5. HMAC constant-time verification
	sig := SignChallenge("secret", "payload")
	if !VerifyHMAC("secret", "payload", sig) || VerifyHMAC("secret", "tampered", sig) {
		t.Fatal("HMAC verification failed")
	}
}

func TestConcurrentSafety(t *testing.T) {
	engine := New(DefaultConfig())
	defer engine.Close()
	_ = engine.LoadFingerprints(filepath.Join("..", "..", "packages", "core", "src", "data", "fingerprints.json"))

	var wg sync.WaitGroup
	for i := 0; i < 32; i++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			h := http.Header{}
			if id%2 == 0 {
				h.Set("User-Agent", "GPTBot/1.0")
			} else {
				h.Set("User-Agent", "Mozilla/5.0 Chrome/126.0")
			}
			for j := 0; j < 20; j++ {
				engine.Evaluate("203.0.113.5", h)
			}
		}(i)
	}
	wg.Wait()
}
