# Phantomwall Ruby SDK

Zero-dependency, pure standard-library Ruby SDK for Phantomwall anti-AI-scraping protection. Works with **Rack**, **Sinatra**, **Rails**, and **Hanami**, sharing the exact `fingerprints.json` database and scoring formula with the TypeScript, Go, and Python SDKs.

## Quick Start (Sinatra / Rack)

```ruby
require "sinatra"
require "phantomwall"

engine = Phantomwall::Engine.new(
  thresholds: { challenge_at: 40, degrade_at: 60, poison_at: 75, block_at: 90 }
)

use Phantomwall::RackMiddleware, engine: engine

get "/" do
  content_type :html
  "<h1>Protected by Phantomwall</h1>"
end
```

### Rails

Add to `config/application.rb`:

```ruby
config.middleware.use Phantomwall::RackMiddleware, engine: Phantomwall::Engine.new
```

## Running Tests

```bash
ruby sdks/ruby/test/conformance_test.rb
```

## Links

- Protocol Spec: [`docs/PROTOCOL_SPEC.md`](../../docs/PROTOCOL_SPEC.md)
- Example: [`examples/ruby/app.rb`](../../examples/ruby/app.rb)
- Docs: https://phantomwall-sdk.vercel.app/docs/sdks
