# Phantomwall Python SDK

Zero-dependency, pure standard-library Python SDK for Phantomwall anti-AI-scraping protection. Includes drop-in middleware for **FastAPI (ASGI)**, **Flask / Bottle / Pyramid (WSGI)**, and **Django**, sharing the exact `fingerprints.json` database and scoring formula with the TypeScript, Go, and Ruby SDKs.

## Quick Start

### FastAPI (ASGI)

```python
from fastapi import FastAPI
from phantomwall import Phantomwall
from phantomwall.adapters import ASGIMiddleware

app = FastAPI(title="Phantomwall + FastAPI")

engine = Phantomwall(thresholds={
    "challenge_at": 40,
    "degrade_at": 60,
    "poison_at": 75,
    "block_at": 90,
})
app.add_middleware(ASGIMiddleware, engine=engine)


@app.get("/")
async def index():
    return {"message": "Protected by Phantomwall"}
```

### Flask (WSGI)

```python
from flask import Flask
from phantomwall import Phantomwall
from phantomwall.adapters import WSGIMiddleware

app = Flask(__name__)
engine = Phantomwall()
app.wsgi_app = WSGIMiddleware(app.wsgi_app, engine=engine)
```

### Django

Add `phantomwall.adapters.DjangoMiddleware` to your `MIDDLEWARE` list in `settings.py`.

## Running Tests

```bash
python -m unittest discover -s sdks/python/tests -v
```

## Links

- Protocol Spec: [`docs/PROTOCOL_SPEC.md`](../../docs/PROTOCOL_SPEC.md)
- Examples: [`examples/fastapi/app.py`](../../examples/fastapi/app.py), [`examples/flask/app.py`](../../examples/flask/app.py), [`examples/django/app.py`](../../examples/django/app.py)
- Docs: https://phantomwall-sdk.vercel.app/docs/sdks
