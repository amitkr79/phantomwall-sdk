package phantomwall

import (
	"fmt"
	"math"
	"strings"
)

// ThreatSignal mirrors @phantomwall/core ThreatSignal for exact cross-language parity.
type ThreatSignal struct {
	Source     string         `json:"source"`
	Weight     float64        `json:"weight"`
	Confidence float64        `json:"confidence"`
	Score      float64        `json:"score"`
	HasScore   bool           `json:"hasScore,omitempty"`
	Value      map[string]any `json:"value,omitempty"`
	Timestamp  int64          `json:"timestamp"`
}

// ThreatDecision represents the engine's chosen response action.
type ThreatDecision struct {
	Action       string   `json:"action"`
	Reason       string   `json:"reason"`
	Confidence   float64  `json:"confidence"`
	AppliedRules []string `json:"appliedRules"`
}

// ThreatAssessment is the complete evaluation result for one request.
type ThreatAssessment struct {
	SessionID  string         `json:"sessionId"`
	Score      int            `json:"score"`
	Level      string         `json:"level"`
	Category   string         `json:"category"`
	Signals    []ThreatSignal `json:"signals"`
	Decision   ThreatDecision `json:"decision"`
	AssessedAt int64          `json:"assessedAt"`
}

// Thresholds defines configurable decision score thresholds (0..100).
type Thresholds struct {
	ChallengeAt int
	DegradeAt   int
	PoisonAt    int
	BlockAt     int
}

// DefaultThresholds returns the exact SDK default thresholds (40/60/75/90).
func DefaultThresholds() Thresholds {
	return Thresholds{ChallengeAt: 40, DegradeAt: 60, PoisonAt: 75, BlockAt: 90}
}

func extractSignalScore(s ThreatSignal) float64 {
	if s.HasScore {
		return s.Score
	}
	if s.Value != nil {
		for _, k := range []string{"patternScore", "score", "anomalyScore"} {
			if v, ok := s.Value[k].(float64); ok {
				return v
			}
		}
	}
	return s.Weight
}

// ComputeThreatScore matches packages/core/src/scoring/scorer.ts identically.
func ComputeThreatScore(signals []ThreatSignal) int {
	if len(signals) == 0 {
		return 0
	}
	var weightedSum, totalWeight float64
	for _, s := range signals {
		eff := s.Weight * s.Confidence
		weightedSum += extractSignalScore(s) * eff
		totalWeight += eff
	}
	if totalWeight == 0 {
		return 0
	}
	baseScore := (weightedSum / totalWeight) * 100.0
	mult := math.Min(1.3, 1.0+float64(len(signals)-1)*0.1)
	score := int(math.Round(baseScore * mult))
	if score > 100 {
		return 100
	}
	if score < 0 {
		return 0
	}
	return score
}

// ClassifyThreat maps a numeric score to a ThreatLevel string.
func ClassifyThreat(score int) string {
	switch {
	case score >= 90:
		return "critical"
	case score >= 70:
		return "high"
	case score >= 45:
		return "medium"
	case score >= 20:
		return "low"
	default:
		return "none"
	}
}

var categoryPriority = []string{
	"ai_scraper",
	"headless_browser",
	"distributed_bot",
	"curl_like",
	"search_engine",
	"unknown",
	"human",
}

// ClassifyCategory determines the dominant bot category from emitted signals.
func ClassifyCategory(signals []ThreatSignal, score int) string {
	if score < 10 && len(signals) == 0 {
		return "human"
	}
	counts := make(map[string]float64)
	for _, s := range signals {
		if s.Value != nil {
			if cat, ok := s.Value["category"].(string); ok && cat != "" {
				counts[cat] += s.Confidence
				continue
			}
		}
		if s.Source == "tls:known_bot" {
			counts["headless_browser"] += s.Confidence
		} else if strings.Contains(s.Source, "ai_scraper") {
			counts["ai_scraper"] += s.Confidence
		}
	}
	if len(counts) == 0 {
		if score >= 40 {
			return "unknown"
		}
		return "human"
	}
	bestCat := "unknown"
	bestVal := -1.0
	for _, cat := range categoryPriority {
		if v, ok := counts[cat]; ok && v > bestVal {
			bestVal = v
			bestCat = cat
		}
	}
	return bestCat
}

// MakeDecision matches packages/core/src/scoring/scorer.ts makeDecision().
func MakeDecision(score int, th Thresholds, enablePoison, enablePoI bool, sessionScore int, signals []ThreatSignal) ThreatDecision {
	if sessionScore == 0 && len(signals) == 0 {
		return ThreatDecision{
			Action:       "allow",
			Reason:       "No threat signals detected",
			Confidence:   0.95,
			AppliedRules: []string{"clean_session"},
		}
	}
	var action, reason string
	var rules []string
	switch {
	case score >= th.BlockAt:
		action = "block"
		reason = fmt.Sprintf("Score %d exceeds block threshold %d", score, th.BlockAt)
		rules = append(rules, "threshold:block")
	case score >= th.PoisonAt && enablePoison:
		action = "poison"
		reason = fmt.Sprintf("Score %d exceeds poison threshold — serving adversarial content", score)
		rules = append(rules, "threshold:poison")
	case score >= th.DegradeAt:
		action = "degrade"
		reason = fmt.Sprintf("Score %d exceeds degrade threshold — switching to protected rendering", score)
		rules = append(rules, "threshold:degrade")
	case score >= th.ChallengeAt && enablePoI:
		action = "challenge"
		reason = fmt.Sprintf("Score %d exceeds challenge threshold — requiring proof of interaction", score)
		rules = append(rules, "threshold:challenge")
	case score >= 15:
		action = "monitor"
		reason = "Low-level signals detected, monitoring session"
		rules = append(rules, "low_signal:monitor")
	default:
		action = "allow"
		reason = "Score below all thresholds"
		rules = append(rules, "below_thresholds")
	}

	conf := math.Min(0.99, float64(len(signals))*0.15+0.3)
	return ThreatDecision{
		Action:       action,
		Reason:       reason,
		Confidence:   conf,
		AppliedRules: rules,
	}
}
