# frozen_string_literal: true

require 'json'
require 'minitest/autorun'
require_relative '../lib/phantomwall'

class PhantomwallConformanceTest < Minitest::Test
  def setup
    repo_root = File.expand_path('../../..', __dir__)
    @fixtures = JSON.parse(File.read(File.join(repo_root, 'tests/conformance/fixtures.json')))
    @engine = Phantomwall::Engine.new(
      fingerprints_path: File.join(repo_root, 'packages/core/src/data/fingerprints.json')
    )
  end

  def test_scoring_conformance
    @fixtures['scoringCases'].each do |tc|
      sigs = tc['signals'].map { |s| { source: s['source'], weight: s['weight'], confidence: s['confidence'], score: s['score'] } }
      score = Phantomwall.compute_threat_score(sigs)
      assert_equal tc['expectedScore'], score, tc['name']
      assert_equal tc['expectedLevel'], Phantomwall.classify_threat(score), tc['name']
      assert_equal tc['expectedAction'], Phantomwall.make_decision(score, signals: sigs)[:action], tc['name']
    end
  end

  def test_fingerprint_conformance
    @fixtures['fingerprintCases'].each do |tc|
      entry = @engine.match_user_agent(tc['userAgent'])
      if tc['expectedBotName'].nil?
        assert_nil entry, tc['name']
      else
        refute_nil entry, tc['name']
        assert_equal tc['expectedBotName'], entry['name'], tc['name']
        assert_equal tc['expectedCategory'], entry['category'], tc['name']
      end
    end
  end
end
