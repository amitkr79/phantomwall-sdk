# frozen_string_literal: true

require 'json'
require 'openssl'
require 'securerandom'

module Phantomwall
  DEFAULT_THRESHOLDS = { challenge_at: 40, degrade_at: 60, poison_at: 75, block_at: 90 }.freeze

  def self.compute_threat_score(signals)
    return 0 if signals.empty?

    weighted_sum = 0.0
    total_weight = 0.0
    signals.each do |s|
      eff = s[:weight] * s[:confidence]
      sig_score = s.key?(:score) ? s[:score] : s[:weight]
      weighted_sum += sig_score * eff
      total_weight += eff
    end
    return 0 if total_weight.zero?

    base = (weighted_sum / total_weight) * 100.0
    mult = [1.3, 1.0 + (signals.length - 1) * 0.1].min
    [100, (base * mult + 0.5).floor].min
  end

  def self.classify_threat(score)
    return 'critical' if score >= 90
    return 'high' if score >= 70
    return 'medium' if score >= 45
    return 'low' if score >= 20

    'none'
  end

  def self.make_decision(score, thresholds: DEFAULT_THRESHOLDS, enable_poison: false, enable_poi: true, signals: [])
    return { action: 'allow', reason: 'No threat signals detected' } if signals.empty? && score.zero?
    return { action: 'block', reason: "Score #{score} exceeds block threshold" } if score >= thresholds[:block_at]
    return { action: 'poison', reason: "Score #{score} exceeds poison threshold" } if score >= thresholds[:poison_at] && enable_poison
    return { action: 'degrade', reason: "Score #{score} exceeds degrade threshold" } if score >= thresholds[:degrade_at]
    return { action: 'challenge', reason: "Score #{score} exceeds challenge threshold" } if score >= thresholds[:challenge_at] && enable_poi
    return { action: 'monitor', reason: 'Low-level signals detected' } if score >= 15

    { action: 'allow', reason: 'Score below all thresholds' }
  end

  def self.verify_hmac(secret, payload, presented_hex)
    expected = OpenSSL::HMAC.hexdigest('SHA256', secret, payload)
    return false unless expected.bytesize == presented_hex.bytesize

    OpenSSL.fixed_length_secure_compare(expected, presented_hex)
  end

  class Engine
    def initialize(fingerprints_path: nil, thresholds: DEFAULT_THRESHOLDS)
      @thresholds = thresholds
      @mutex = Mutex.new
      @entries = []
      @sessions = {}
      load_fingerprints(fingerprints_path) if fingerprints_path
    end

    def load_fingerprints(path)
      data = JSON.parse(File.read(path, encoding: 'UTF-8'))
      @mutex.synchronize { @entries = data['entries'] || [] }
    end

    def match_user_agent(user_agent)
      return nil if user_agent.nil? || user_agent.empty?

      lower = user_agent.downcase
      best = nil
      @mutex.synchronize do
        @entries.each do |entry|
          patterns = entry.dig('patterns', 'userAgent') || []
          next unless patterns.any? { |p| lower.include?(p.downcase) }

          best = entry if best.nil? || entry['confidence'] > best['confidence']
        end
      end
      best
    end

    def evaluate(ip, headers)
      ua = headers['User-Agent'] || headers['user-agent'] || ''
      signals = []
      matched = match_user_agent(ua)
      if matched
        weight = matched['category'] == 'search_engine' ? 0.5 : 1.0
        signals << { source: "fingerprint:known_bot:#{matched['category']}", weight: weight, confidence: matched['confidence'], score: weight }
      end
      score = Phantomwall.compute_threat_score(signals)
      decision = Phantomwall.make_decision(score, thresholds: @thresholds, signals: signals)
      sid = @mutex.synchronize { @sessions["#{ip}:#{ua}"] ||= SecureRandom.hex(16) }
      { session_id: sid, score: score, level: Phantomwall.classify_threat(score), action: decision[:action], signals: signals }
    end
  end

  # Rack middleware compatible with Rails, Sinatra, and Hanami.
  class RackMiddleware
    def initialize(app, engine:)
      @app = app
      @engine = engine
    end

    def call(env)
      return [200, { 'content-type' => 'application/json' }, ['{"status":"ok","version":"0.1.0"}']] if env['PATH_INFO'] == '/__phantomwall/health'
      return @app.call(env) if env['HTTP_UPGRADE']&.downcase == 'websocket'

      ip = (env['HTTP_X_FORWARDED_FOR'] || '').split(',').first&.strip
      ip = env['REMOTE_ADDR'] || '0.0.0.0' if ip.nil? || ip.empty?
      result = @engine.evaluate(ip, { 'user-agent' => env['HTTP_USER_AGENT'] })

      if result[:action] == 'block'
        return [403, { 'content-type' => 'text/plain', 'x-phantomwall-score' => result[:score].to_s }, ['Forbidden']]
      end

      status, headers, body = @app.call(env)
      headers['x-phantomwall-session'] = result[:session_id]
      headers['x-phantomwall-score'] = result[:score].to_s
      headers['x-phantomwall-action'] = result[:action]
      [status, headers, body]
    end
  end
end
