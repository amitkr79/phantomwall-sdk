// Example: Phantomwall with Go net/http
//
// Run: go run main.go

package main

import (
	"fmt"
	"log"
	"net/http"

	"github.com/amitkr79/phantomwall-sdk/sdks/go"
)

func main() {
	engine := phantomwall.New(phantomwall.Config{
		Mode:         "hybrid",
		EnablePoI:    true,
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
