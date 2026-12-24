package phantomwall

import (
	"encoding/json"
	"os"
	"strings"
	"sync"
)

// FingerprintDatabase matches packages/core/src/data/fingerprints.json.
type FingerprintDatabase struct {
	Version   string             `json:"version"`
	UpdatedAt string             `json:"updatedAt"`
	Entries   []FingerprintEntry `json:"entries"`
}

// FingerprintEntry describes a single bot/crawler/client signature.
type FingerprintEntry struct {
	ID         string              `json:"id"`
	Name       string              `json:"name"`
	Category   string              `json:"category"`
	Patterns   FingerprintPatterns `json:"patterns"`
	Confidence float64             `json:"confidence"`
	Source     string              `json:"source"`
}

// FingerprintPatterns holds user-agent substrings and expected header substrings.
type FingerprintPatterns struct {
	UserAgent []string          `json:"userAgent"`
	Headers   map[string]string `json:"headers"`
}

type trieNode struct {
	children map[rune]*trieNode
	entries  []FingerprintEntry
}

// PatternTrie performs fast case-insensitive substring matching across all signatures.
type PatternTrie struct {
	mu   sync.RWMutex
	root *trieNode
}

// NewPatternTrie creates an empty thread-safe PatternTrie.
func NewPatternTrie() *PatternTrie {
	return &PatternTrie{root: &trieNode{children: make(map[rune]*trieNode)}}
}

// LoadDatabase replaces the trie contents atomically from a FingerprintDatabase.
func (t *PatternTrie) LoadDatabase(db FingerprintDatabase) {
	newRoot := &trieNode{children: make(map[rune]*trieNode)}
	for _, entry := range db.Entries {
		for _, pat := range entry.Patterns.UserAgent {
			if pat == "" {
				continue
			}
			node := newRoot
			for _, r := range strings.ToLower(pat) {
				child, ok := node.children[r]
				if !ok {
					child = &trieNode{children: make(map[rune]*trieNode)}
					node.children[r] = child
				}
				node = child
			}
			node.entries = append(node.entries, entry)
		}
	}
	t.mu.Lock()
	t.root = newRoot
	t.mu.Unlock()
}

// LoadFile parses a shared fingerprints.json file and loads it into the trie.
func (t *PatternTrie) LoadFile(path string) error {
	raw, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	var db FingerprintDatabase
	if err := json.Unmarshal(raw, &db); err != nil {
		return err
	}
	t.LoadDatabase(db)
	return nil
}

// Match returns the highest-confidence matching fingerprint entry for a User-Agent, if any.
func (t *PatternTrie) Match(userAgent string) (FingerprintEntry, bool) {
	if userAgent == "" {
		return FingerprintEntry{}, false
	}
	lower := []rune(strings.ToLower(userAgent))

	t.mu.RLock()
	root := t.root
	t.mu.RUnlock()

	var best FingerprintEntry
	found := false

	for i := 0; i < len(lower); i++ {
		node := root
		for j := i; j < len(lower); j++ {
			next, ok := node.children[lower[j]]
			if !ok {
				break
			}
			node = next
			for _, entry := range node.entries {
				if !found || entry.Confidence > best.Confidence {
					best = entry
					found = true
				}
			}
		}
	}

	return best, found
}
