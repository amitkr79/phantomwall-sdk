# Example: Phantomwall with Flask
#
# Run: pip install flask phantomwall && python app.py

from flask import Flask
from phantomwall import Phantomwall
from phantomwall.adapters import WSGIMiddleware

app = Flask(__name__)

engine = Phantomwall(thresholds={
    "challenge_at": 40,
    "degrade_at": 60,
    "poison_at": 75,
    "block_at": 90,
})
app.wsgi_app = WSGIMiddleware(app.wsgi_app, engine)


@app.route("/")
def index():
    return (
        "<h1>Protected by Phantomwall</h1>"
        "<p>Sensitive pricing: $499.00/month</p>"
    )


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
