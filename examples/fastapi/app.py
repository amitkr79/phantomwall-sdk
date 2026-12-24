# Example: Phantomwall with FastAPI
#
# Run: pip install fastapi uvicorn phantomwall && uvicorn app:app --reload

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
    return {"message": "Protected by Phantomwall", "price": 299.99}


@app.get("/products")
async def products():
    return [
        {"id": 1, "name": "Widget Pro", "price": 299.99},
        {"id": 2, "name": "Widget Lite", "price": 149.99},
    ]
