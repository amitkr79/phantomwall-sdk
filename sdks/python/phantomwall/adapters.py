from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple
from .engine import Phantomwall


class WSGIMiddleware:
    """Framework-agnostic WSGI middleware (works with Flask, Bottle, Pyramid)."""

    def __init__(self, app: Callable[..., Any], engine: Phantomwall) -> None:
        self.app = app
        self.engine = engine

    def __call__(self, environ: Dict[str, Any], start_response: Callable[..., Any]) -> Iterable[bytes]:
        path = environ.get("PATH_INFO", "/")
        headers = {
            k[5:].replace("_", "-").lower(): v
            for k, v in environ.items()
            if k.startswith("HTTP_")
        }
        ip = headers.get("x-forwarded-for", "").split(",")[0].strip() or environ.get("REMOTE_ADDR", "0.0.0.0")

        if path == "/__phantomwall/health":
            body = b'{"status":"ok","version":"0.1.0"}'
            start_response("200 OK", [("Content-Type", "application/json"), ("Content-Length", str(len(body)))])
            return [body]

        if headers.get("upgrade", "").lower() == "websocket":
            return self.app(environ, start_response)

        assessment = self.engine.evaluate(ip, headers)
        extra_headers = [
            ("X-Phantomwall-Session", assessment.session_id),
            ("X-Phantomwall-Score", str(assessment.score)),
            ("X-Phantomwall-Action", assessment.decision.action),
        ]

        if assessment.decision.action == "block":
            body = b"Forbidden"
            start_response("403 Forbidden", [("Content-Type", "text/plain"), *extra_headers])
            return [body]

        def _wrapped_start(status: str, resp_headers: List[Tuple[str, str]], exc_info: Any = None) -> Any:
            return start_response(status, [*resp_headers, *extra_headers], exc_info)

        return self.app(environ, _wrapped_start)


class DjangoMiddleware:
    """Django middleware compatible with MIDDLEWARE setting."""

    def __init__(self, get_response: Callable[..., Any], engine: Optional[Phantomwall] = None) -> None:
        self.get_response = get_response
        self.engine = engine or Phantomwall()

    def __call__(self, request: Any) -> Any:
        headers = {k: v for k, v in request.headers.items()}
        ip = headers.get("X-Forwarded-For", "").split(",")[0].strip() or request.META.get("REMOTE_ADDR", "0.0.0.0")
        assessment = self.engine.evaluate(ip, headers)
        if assessment.decision.action == "block":
            from django.http import HttpResponse  # type: ignore

            return HttpResponse("Forbidden", status=403)
        response = self.get_response(request)
        response["X-Phantomwall-Score"] = str(assessment.score)
        response["X-Phantomwall-Action"] = assessment.decision.action
        return response


class ASGIMiddleware:
    """ASGI middleware (works with FastAPI, Starlette, Quart)."""

    def __init__(self, app: Callable[..., Any], engine: Phantomwall) -> None:
        self.app = app
        self.engine = engine

    async def __call__(self, scope: Dict[str, Any], receive: Callable[..., Any], send: Callable[..., Any]) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        headers = {k.decode("latin1").lower(): v.decode("latin1") for k, v in scope.get("headers", [])}
        client = scope.get("client")
        ip = headers.get("x-forwarded-for", "").split(",")[0].strip() or (client[0] if client else "0.0.0.0")
        assessment = self.engine.evaluate(ip, headers)

        if assessment.decision.action == "block":
            await send({
                "type": "http.response.start",
                "status": 403,
                "headers": [
                    (b"content-type", b"text/plain"),
                    (b"x-phantomwall-score", str(assessment.score).encode()),
                    (b"x-phantomwall-action", b"block"),
                ],
            })
            await send({"type": "http.response.body", "body": b"Forbidden"})
            return

        async def _send(message: Dict[str, Any]) -> None:
            if message.get("type") == "http.response.start":
                hdrs = list(message.get("headers", []))
                hdrs.append((b"x-phantomwall-score", str(assessment.score).encode()))
                hdrs.append((b"x-phantomwall-action", assessment.decision.action.encode()))
                message = {**message, "headers": hdrs}
            await send(message)

        await self.app(scope, receive, _send)
