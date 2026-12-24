# Example: Phantomwall with Sinatra (Rack middleware)
#
# Run: gem install sinatra phantomwall && ruby app.rb

require "sinatra"
require "phantomwall"

engine = Phantomwall::Engine.new(
  thresholds: { challenge_at: 40, degrade_at: 60, poison_at: 75, block_at: 90 }
)

use Phantomwall::RackMiddleware, engine: engine

get "/" do
  content_type :html
  "<h1>Protected by Phantomwall</h1>" \
  "<p>Sensitive pricing: $499.00/month</p>"
end

get "/api/products" do
  content_type :json
  '[{"id":1,"name":"Widget Pro","price":299.99}]'
end
