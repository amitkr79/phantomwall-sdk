# Phantomwall Go SDK

Zero-dependency, pure standard-library Go SDK (`github.com/phantomwall/sdk-go`) for Phantomwall anti-AI-scraping protection. Shares the exact `fingerprints.json` database, scoring formula, and HMAC protocol with the TypeScript, Python, and Ruby SDKs.

## Install

```bash
go get github.com/phantomwall/sdk-go
```

*(Requires Go 1.22+)*

## Quick Start (`net/http`)

```go
package main

import (
	"fmt"
	"log"
	"net/http"

	phantomwall "github.com/phantomwall/sdk-go"
)

func main() {
	engine := phantomwall.New(phantomwall.Config{
		Mode:         "hybrid",
		EnablePoI:    true,
		EnableMetrics: true,
		AllowlistIPs: map[string]bool{"127.0.0.1": true},
	})
	defer engine.Close()

	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		fmt.Fprint(w, `<h1>Protected by Phantomwall</h1><p>Price: $299.99</p>`)
	})
	mux.HandleFunc("/api/products", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `[{"id":1,"name":"Widget Pro","price":299.99}]`)
	})

	handler := engine.Middleware(mux)
	log.Println("Server running on http://localhost:8080")
	log.Fatal(http.ListenAndServe(":8080", handler))
}
```

## Configuration Options

Use `phantomwall.DefaultConfig()` or set fields directly on `phantomwall.Config`:

| Field | Purpose |
| --- | --- |
| `Mode` | `"hybrid"`, `"normal"`, `"canvas"`, or `"fragmented"` |
| `Thresholds` | Threat score cutoffs (`challenge`, `degrade`, `poison`, `block`) |
| `EnablePoison` | Enable poisoning action at poison threshold |
| `EnablePoI` | Enable Proof-of-Interaction challenge action |
| `EnableMetrics` | Expose Prometheus `/__phantomwall/metrics` endpoint |
| `SessionTTL` / `MaxSessions` / `MaxSessionsIP` | Bounded session lifecycle & per-IP limits |
| `RateLimitMax` / `RateLimitWindow` | Sliding-window rate limit |
| `AdminToken` | Bearer token for `/__phantomwall/verify` |
| `PoISecret` | HMAC-SHA256 signing secret |
| `AllowlistIPs` | IPs exempted from detection |

## Running Tests

```bash
cd sdks/go
go vet ./...
go test -race -v ./...
```

## Links

- Protocol Spec: [`docs/PROTOCOL_SPEC.md`](../../docs/PROTOCOL_SPEC.md)
- Example App: [`examples/go/main.go`](../../examples/go/main.go)
- Docs: https://phantomwall-sdk.vercel.app/docs/sdks
