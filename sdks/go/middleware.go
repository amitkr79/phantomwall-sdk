package phantomwall

import (
	"crypto/hmac"
	"encoding/json"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const (
	SessionCookieName = "__phantomwall_sid"
	HealthEndpoint    = "/__phantomwall/health"
	MetricsEndpoint   = "/__phantomwall/metrics"
	VerifyEndpoint    = "/__phantomwall/verify"
)

// ClientIP extracts the client IP respecting X-Forwarded-For when present.
func ClientIP(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		return strings.TrimSpace(strings.Split(xff, ",")[0])
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// Middleware returns a production-ready net/http middleware with fail-open
// panic recovery, WebSocket/multipart passthrough, health, and metrics endpoints.
func (e *Engine) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				e.totalErrors.Add(1)
				e.recordOutcome(true)
				w.Header().Set("X-Phantomwall-Bypass", "detection_error")
				next.ServeHTTP(w, r)
			}
		}()

		// Health check endpoint
		if r.URL.Path == HealthEndpoint && r.Method == http.MethodGet {
			open := e.CircuitOpen()
			status := "ok"
			if open {
				status = "degraded"
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"status":             status,
				"uptime":             int(time.Since(e.started).Seconds()),
				"activeSessions":     e.ActiveSessions(),
				"circuitBreakerOpen": open,
				"version":            "0.1.0",
			})
			return
		}

		// Opt-in Prometheus metrics endpoint
		if r.URL.Path == MetricsEndpoint && r.Method == http.MethodGet && e.cfg.EnableMetrics {
			w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
			_, _ = w.Write([]byte(e.PrometheusMetrics()))
			return
		}

		// Skip WebSocket upgrades and multipart file uploads
		if strings.EqualFold(r.Header.Get("Upgrade"), "websocket") ||
			strings.Contains(strings.ToLower(r.Header.Get("Content-Type")), "multipart/form-data") {
			next.ServeHTTP(w, r)
			return
		}

		// Fail-open circuit breaker
		if e.CircuitOpen() {
			w.Header().Set("X-Phantomwall-Bypass", "circuit_breaker")
			next.ServeHTTP(w, r)
			return
		}

		ip := ClientIP(r)
		if !e.allowRate(ip) {
			w.Header().Set("Retry-After", "60")
			http.Error(w, "Too Many Requests", http.StatusTooManyRequests)
			return
		}

		// Bearer-auth guard for /__phantomwall/verify
		if r.URL.Path == VerifyEndpoint && r.Method == http.MethodPost {
			auth := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
			if e.cfg.AdminToken == "" || !hmac.Equal([]byte(e.cfg.AdminToken), []byte(auth)) {
				http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
				return
			}
		}

		assessment := e.Evaluate(ip, r.Header)
		e.recordOutcome(false)

		w.Header().Set("X-Phantomwall-Session", assessment.SessionID)
		w.Header().Set("X-Phantomwall-Score", strconv.Itoa(assessment.Score))
		w.Header().Set("X-Phantomwall-Action", assessment.Decision.Action)
		http.SetCookie(w, &http.Cookie{
			Name:     SessionCookieName,
			Value:    assessment.SessionID,
			Path:     "/",
			HttpOnly: true,
			SameSite: http.SameSiteStrictMode,
			MaxAge:   1800,
		})

		if assessment.Decision.Action == "block" {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}

		next.ServeHTTP(w, r)
	})
}

// GinContext is the minimal interface satisfied by *gin.Context (zero external dep).
type GinContext interface {
	Request() *http.Request
	Writer() http.ResponseWriter
	AbortWithStatus(code int)
	Next()
}

// EchoMiddlewareFunc wraps an Echo-style http.Handler middleware chain without importing Echo.
func (e *Engine) EchoMiddlewareFunc(next http.HandlerFunc) http.HandlerFunc {
	return e.Middleware(next).ServeHTTP
}

// GinAdapterFunc wraps an Engine for Gin routers via gin.WrapH / standard handler bridging.
func (e *Engine) GinAdapterFunc(next http.Handler) http.Handler {
	return e.Middleware(next)
}
