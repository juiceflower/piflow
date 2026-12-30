"""Piflow Local Web Server: 安全本地 HTTP + SSE 服务，托管 Piflow Studio 可视化工作台。"""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import hashlib
import json
import secrets
import socket
import sys
import threading
import webbrowser
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import uvicorn
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import FileResponse, HTMLResponse, JSONResponse, Response, StreamingResponse
from starlette.routing import Route

from piflow.coding.model_catalog import build_models_catalog, resolve_model_context_window
from piflow.coding.paths import AgentPaths
from piflow.coding.resource_scanner import scan_loaded_resources
from piflow.coding.rpc_server import RpcServer
from piflow.coding.session_ops import list_project_sessions
from piflow.coding.settings import (
    SettingsValidationError,
    export_settings_schema,
    inspect_settings,
    load_settings,
    save_raw_settings_layer,
    update_settings_field,
)
from piflow.llm.auth.manager import AuthManager

__all__ = [
    "create_web_app",
    "find_web_dist_dir",
    "run_web_server",
    "web_cli_main",
]

PIFLOW_VERSION = "0.1.0"
_LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})


def find_web_dist_dir() -> Path | None:
    """按开发态与打包态优先级定位 piflow-web/dist 静态产物目录。"""
    repo_root = Path(__file__).resolve().parent.parent.parent.parent
    candidates = [
        repo_root / "piflow-web" / "dist",
        Path(__file__).resolve().parent.parent / "piflow-web" / "dist",
        Path(__file__).resolve().parent / "piflow-web" / "dist",
        Path(sys.prefix) / "share" / "piflow" / "piflow-web" / "dist",
    ]
    for cand in candidates:
        if cand.is_dir() and (cand / "index.html").is_file():
            return cand.resolve()
    return None


def _file_fingerprint(path: Path) -> tuple[bool, int | None, str]:
    """计算配置文件的轻量级变更指纹（用于外部编辑热同步检测）。"""
    resolved = path.resolve()
    if not resolved.is_file():
        return (False, None, "")
    try:
        stat = resolved.stat()
        digest = hashlib.sha256(resolved.read_bytes()).hexdigest()
        return (True, stat.st_mtime_ns, digest)
    except OSError:
        return (False, None, "")


class _EventHub:
    """多客户端 SSE 事件广播中心。"""

    def __init__(self) -> None:
        self._subscribers: set[asyncio.Queue[dict[str, Any]]] = set()

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=256)
        self._subscribers.add(queue)
        return queue

    def unsubscribe(self, queue: asyncio.Queue[dict[str, Any]]) -> None:
        self._subscribers.discard(queue)

    def publish(self, event_name: str, data: dict[str, Any]) -> None:
        payload = {"event": event_name, "data": data}
        for queue in list(self._subscribers):
            if queue.full():
                with contextlib.suppress(asyncio.QueueEmpty):
                    queue.get_nowait()
            with contextlib.suppress(asyncio.QueueFull):
                queue.put_nowait(payload)


def _is_origin_allowed(origin: str | None, host_header: str | None, extra_origins: set[str]) -> bool:
    """严格校验浏览器 Origin，阻断恶意第三方网页跨站访问本地 Agent 服务。"""
    if not origin:
        return True
    if origin in extra_origins:
        return True

    parsed = urlparse(origin)
    if parsed.scheme not in ("http", "https"):
        return False
    hostname = (parsed.hostname or "").lower()
    if hostname not in _LOOPBACK_HOSTS:
        return False

    if host_header:
        host_parsed = urlparse(f"http://{host_header}")
        req_host = (host_parsed.hostname or "").lower()
        req_port = host_parsed.port
        origin_port = parsed.port
        if req_host in _LOOPBACK_HOSTS and origin_port == req_port:
            return True

    return False


def _extract_token(request: Request) -> str:
    header_token = request.headers.get("x-piflow-token", "").strip()
    if header_token:
        return header_token
    auth_header = request.headers.get("authorization", "").strip()
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    query_token = request.query_params.get("token", "").strip()
    return query_token


def _schema_url_for_request(request: Request) -> str:
    base = str(request.base_url).rstrip("/")
    return f"{base}/api/schema/settings.json"


def _missing_frontend_html(token: str) -> str:
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Piflow Studio — Frontend Not Built</title>
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0f1117; color: #e6edf3; padding: 48px; max-width: 720px; margin: 0 auto; line-height: 1.6; }}
    code {{ background: #1e2430; padding: 2px 6px; border-radius: 4px; color: #7ee787; }}
    pre {{ background: #161b22; padding: 16px; border-radius: 8px; overflow-x: auto; border: 1px solid #30363d; }}
  </style>
</head>
<body>
  <h1>Piflow Local Server is Running</h1>
  <p>The backend API is live, but <code>piflow-web/dist</code> has not been built yet.</p>
  <pre>npm install
npm run build:web</pre>
  <p>API health check: <code>/api/health</code> · Session token active (<code>{len(token)} chars</code>).</p>
</body>
</html>
"""


def create_web_app(
    *,
    workspace: Path | str | None = None,
    paths: AgentPaths | None = None,
    token: str | None = None,
    allowed_origins: set[str] | None = None,
    static_dir: Path | None = None,
    llm: Any | None = None,
    watch_interval: float = 1.0,
) -> Starlette:
    """构建带本地安全隔离、RPC 代理、配置双模接口与 SSE 事件流的 Starlette 应用。"""
    resolved_workspace = Path(workspace or ".").resolve()
    active_paths = paths or AgentPaths()
    session_token = token or secrets.token_urlsafe(24)
    extra_origins = {o.rstrip("/") for o in (allowed_origins or set()) if o}
    resolved_static = static_dir.resolve() if static_dir is not None else find_web_dist_dir()

    hub = _EventHub()
    rpc_server = RpcServer(paths=active_paths, llm=llm, emit_to_stdout=False)
    state: dict[str, Any] = {
        "rpc_server": rpc_server,
        "token": session_token,
        "workspace": resolved_workspace,
        "paths": active_paths,
        "hub": hub,
        "init_result": {},
        "last_fingerprints": (
            _file_fingerprint(active_paths.settings_path),
            _file_fingerprint(active_paths.project_settings_path(resolved_workspace)),
        ),
    }

    def _on_rpc_notification(method: str, params: dict[str, Any]) -> None:
        hub.publish("rpc_event", {"method": method, "params": params})

    def _refresh_fingerprints() -> tuple[tuple[bool, int | None, str], tuple[bool, int | None, str]]:
        fps = (
            _file_fingerprint(active_paths.settings_path),
            _file_fingerprint(active_paths.project_settings_path(resolved_workspace)),
        )
        state["last_fingerprints"] = fps
        return fps

    async def _settings_watcher() -> None:
        while True:
            await asyncio.sleep(max(0.2, watch_interval))
            current_fps = (
                _file_fingerprint(active_paths.settings_path),
                _file_fingerprint(active_paths.project_settings_path(resolved_workspace)),
            )
            if current_fps != state["last_fingerprints"]:
                state["last_fingerprints"] = current_fps
                rpc_server.settings = load_settings(active_paths, cwd=resolved_workspace)
                snapshot = inspect_settings(active_paths, cwd=resolved_workspace)
                hub.publish(
                    "settings_changed",
                    {
                        "source": "external",
                        "settings": snapshot,
                    },
                )

    @contextlib.asynccontextmanager
    async def lifespan(_app: Starlette) -> AsyncIterator[None]:
        active_paths.ensure_directories()
        rpc_server.add_notification_listener(_on_rpc_notification)
        init_resp = await rpc_server.handle_request(
            {
                "jsonrpc": "2.0",
                "id": "web-init",
                "method": "initialize",
                "params": {"workspace": str(resolved_workspace)},
            }
        )
        state["init_result"] = init_resp.get("result", {})
        _refresh_fingerprints()
        watcher_task = asyncio.create_task(_settings_watcher())
        try:
            yield
        finally:
            watcher_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await watcher_task
            rpc_server.remove_notification_listener(_on_rpc_notification)
            await rpc_server.handle_request(
                {"jsonrpc": "2.0", "id": "web-shutdown", "method": "shutdown", "params": {}}
            )

    def _apply_cors_headers(request: Request, response: Response) -> Response:
        origin = request.headers.get("origin")
        if origin and origin.rstrip("/") in extra_origins:
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Vary"] = "Origin"
            response.headers["Access-Control-Allow-Headers"] = "Content-Type, X-Piflow-Token, Authorization"
            response.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS"
        return response

    def _guard_api(request: Request) -> JSONResponse | None:
        origin = request.headers.get("origin")
        host = request.headers.get("host")
        if not _is_origin_allowed(origin, host, extra_origins):
            return JSONResponse({"error": "Origin not allowed"}, status_code=403)
        provided = _extract_token(request)
        if not provided or not secrets.compare_digest(provided, session_token):
            return JSONResponse({"error": "Unauthorized: missing or invalid Piflow session token"}, status_code=401)
        return None

    async def _options_preflight(request: Request) -> Response:
        origin = request.headers.get("origin")
        if not _is_origin_allowed(origin, request.headers.get("host"), extra_origins):
            return JSONResponse({"error": "Origin not allowed"}, status_code=403)
        return _apply_cors_headers(request, Response(status_code=204))

    async def handle_health(request: Request) -> Response:
        return _apply_cors_headers(
            request,
            JSONResponse({"status": "ok", "version": PIFLOW_VERSION}),
        )

    async def handle_settings_schema(request: Request) -> Response:
        if request.method == "OPTIONS":
            return await _options_preflight(request)
        err = _guard_api(request)
        if err:
            return _apply_cors_headers(request, err)
        schema = export_settings_schema(schema_id=_schema_url_for_request(request))
        return _apply_cors_headers(
            request,
            JSONResponse(schema, media_type="application/schema+json"),
        )

    async def handle_bootstrap(request: Request) -> Response:
        if request.method == "OPTIONS":
            return await _options_preflight(request)
        err = _guard_api(request)
        if err:
            return _apply_cors_headers(request, err)

        schema_id = _schema_url_for_request(request)
        settings_snapshot = inspect_settings(active_paths, cwd=resolved_workspace, schema_id=schema_id)
        resources = scan_loaded_resources(resolved_workspace, active_paths)
        auth_mgr = rpc_server.auth_mgr or AuthManager(auth_path=active_paths.auth_path)
        configured_providers, all_models = build_models_catalog(
            paths=active_paths,
            auth_mgr=auth_mgr,
            workspace=resolved_workspace,
            scope="all",
        )
        sessions = list_project_sessions(active_paths, resolved_workspace)

        agent = rpc_server.agent
        current_model = rpc_server._get_current_model_name()
        current_provider = (
            getattr(getattr(agent.llm, "config", None), "provider", None) if agent and agent.llm else None
        ) or settings_snapshot["effective"].get("defaultProvider", "openai")
        ctx_window = resolve_model_context_window(current_model)
        session_obj = agent.session if agent else None

        runtime = {
            "model": current_model,
            "provider": current_provider,
            "hasLlm": bool(agent and agent.llm is not None),
            "thinkingLevel": getattr(agent, "thinking_level", "off") if agent else "off",
            "contextWindow": ctx_window,
            "usage": rpc_server.session_usage,
            "sessionId": session_obj.id if session_obj else "",
            "sessionName": (
                (session_obj.metadata.get("name") or session_obj.metadata.get("title") or session_obj.id)
                if session_obj
                else ""
            ),
            "sessionFile": str(session_obj.path) if (session_obj and session_obj.path) else "",
            "isPromptRunning": rpc_server.is_prompt_running,
            "debug": rpc_server.debug_mode,
        }

        return _apply_cors_headers(
            request,
            JSONResponse(
                {
                    "status": "ok",
                    "version": PIFLOW_VERSION,
                    "workspace": str(resolved_workspace),
                    "workspaceName": resolved_workspace.name or str(resolved_workspace),
                    "homeDir": str(active_paths.home),
                    "settings": settings_snapshot,
                    "runtime": runtime,
                    "resources": resources,
                    "models": {
                        "configuredProviders": sorted(list(configured_providers)),
                        "catalog": all_models,
                        "currentModel": current_model,
                    },
                    "sessions": sessions,
                }
            ),
        )

    async def handle_settings_get(request: Request) -> Response:
        if request.method == "OPTIONS":
            return await _options_preflight(request)
        err = _guard_api(request)
        if err:
            return _apply_cors_headers(request, err)
        snapshot = inspect_settings(
            active_paths,
            cwd=resolved_workspace,
            schema_id=_schema_url_for_request(request),
        )
        return _apply_cors_headers(request, JSONResponse({"status": "ok", "settings": snapshot}))

    async def handle_settings_field_put(request: Request) -> Response:
        if request.method == "OPTIONS":
            return await _options_preflight(request)
        err = _guard_api(request)
        if err:
            return _apply_cors_headers(request, err)
        try:
            body = await request.json()
        except Exception:
            return _apply_cors_headers(request, JSONResponse({"error": "Invalid JSON request body"}, status_code=400))

        if not isinstance(body, dict):
            return _apply_cors_headers(request, JSONResponse({"error": "Request body must be a JSON object"}, status_code=400))

        scope = body.get("scope", "global")
        field_path = body.get("path")
        unset = bool(body.get("unset", False))
        value = body.get("value")

        if not isinstance(field_path, str) or not field_path.strip():
            return _apply_cors_headers(request, JSONResponse({"error": "Missing 'path' parameter"}, status_code=400))

        try:
            snapshot = update_settings_field(
                active_paths,
                resolved_workspace,
                scope=scope,
                field_path=field_path,
                value=value,
                unset=unset,
                schema_id=_schema_url_for_request(request),
            )
        except SettingsValidationError as exc:
            return _apply_cors_headers(
                request,
                JSONResponse(
                    {
                        "error": str(exc),
                        "diagnostics": [d.to_dict() for d in exc.diagnostics],
                    },
                    status_code=422,
                ),
            )

        rpc_server.settings = load_settings(active_paths, cwd=resolved_workspace)
        _refresh_fingerprints()
        hub.publish("settings_changed", {"source": "ui", "scope": scope, "settings": snapshot})
        return _apply_cors_headers(request, JSONResponse({"status": "ok", "settings": snapshot}))

    async def handle_settings_raw_put(request: Request) -> Response:
        if request.method == "OPTIONS":
            return await _options_preflight(request)
        err = _guard_api(request)
        if err:
            return _apply_cors_headers(request, err)
        try:
            body = await request.json()
        except Exception:
            return _apply_cors_headers(request, JSONResponse({"error": "Invalid JSON request body"}, status_code=400))

        if not isinstance(body, dict):
            return _apply_cors_headers(request, JSONResponse({"error": "Request body must be a JSON object"}, status_code=400))

        scope = body.get("scope", "global")
        raw_text = body.get("rawText") if "rawText" in body else body.get("raw_text")
        if not isinstance(raw_text, str):
            return _apply_cors_headers(request, JSONResponse({"error": "Missing 'rawText' string"}, status_code=400))

        try:
            snapshot = save_raw_settings_layer(
                active_paths,
                resolved_workspace,
                scope=scope,
                raw_text=raw_text,
                schema_id=_schema_url_for_request(request),
            )
        except SettingsValidationError as exc:
            return _apply_cors_headers(
                request,
                JSONResponse(
                    {
                        "error": str(exc),
                        "diagnostics": [d.to_dict() for d in exc.diagnostics],
                    },
                    status_code=422,
                ),
            )

        rpc_server.settings = load_settings(active_paths, cwd=resolved_workspace)
        _refresh_fingerprints()
        hub.publish("settings_changed", {"source": "raw", "scope": scope, "settings": snapshot})
        return _apply_cors_headers(request, JSONResponse({"status": "ok", "settings": snapshot}))

    async def handle_rpc_post(request: Request) -> Response:
        if request.method == "OPTIONS":
            return await _options_preflight(request)
        err = _guard_api(request)
        if err:
            return _apply_cors_headers(request, err)

        try:
            body = await request.json()
        except Exception:
            return _apply_cors_headers(request, JSONResponse({"error": "Invalid JSON request body"}, status_code=400))

        if not isinstance(body, dict) or not isinstance(body.get("method"), str):
            return _apply_cors_headers(
                request,
                JSONResponse({"error": "JSON-RPC payload must include string 'method'"}, status_code=400),
            )

        method = body["method"]
        if method == "shutdown":
            return _apply_cors_headers(
                request,
                JSONResponse({"error": "Method 'shutdown' is disabled over HTTP"}, status_code=403),
            )

        rpc_req = {
            "jsonrpc": "2.0",
            "id": body.get("id", "http"),
            "method": method,
            "params": body.get("params") if isinstance(body.get("params"), dict) else {},
        }
        rpc_resp = await rpc_server.handle_request(rpc_req)

        if method in ("settings_set", "settings_reset_field", "settings_save_raw"):
            _refresh_fingerprints()
            snapshot = inspect_settings(
                active_paths,
                cwd=resolved_workspace,
                schema_id=_schema_url_for_request(request),
            )
            hub.publish("settings_changed", {"source": "rpc", "settings": snapshot})

        return _apply_cors_headers(request, JSONResponse(rpc_resp))

    async def handle_events_sse(request: Request) -> Response:
        if request.method == "OPTIONS":
            return await _options_preflight(request)
        err = _guard_api(request)
        if err:
            return _apply_cors_headers(request, err)

        queue = hub.subscribe()

        async def event_generator() -> AsyncIterator[str]:
            try:
                connected_payload = json.dumps(
                    {"status": "connected", "workspace": str(resolved_workspace)},
                    ensure_ascii=False,
                )
                yield f"event: connected\ndata: {connected_payload}\n\n"
                while True:
                    if await request.is_disconnected():
                        break
                    try:
                        item = await asyncio.wait_for(queue.get(), timeout=15.0)
                    except asyncio.TimeoutError:
                        yield ": keepalive\n\n"
                        continue
                    event_name = item["event"]
                    data_json = json.dumps(item["data"], ensure_ascii=False)
                    yield f"event: {event_name}\ndata: {data_json}\n\n"
            finally:
                hub.unsubscribe(queue)

        resp = StreamingResponse(
            event_generator(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )
        return _apply_cors_headers(request, resp)

    async def handle_spa(request: Request) -> Response:
        if resolved_static is None or not resolved_static.is_dir():
            return HTMLResponse(_missing_frontend_html(session_token), status_code=200)

        rel_path = request.path_params.get("full_path", "").lstrip("/")
        if rel_path:
            candidate = (resolved_static / rel_path).resolve()
            if candidate.is_relative_to(resolved_static) and candidate.is_file():
                return FileResponse(candidate)

        index_file = resolved_static / "index.html"
        if index_file.is_file():
            return FileResponse(index_file)
        return HTMLResponse(_missing_frontend_html(session_token), status_code=200)

    routes = [
        Route("/api/health", handle_health, methods=["GET", "OPTIONS"]),
        Route("/api/schema/settings.json", handle_settings_schema, methods=["GET", "OPTIONS"]),
        Route("/api/bootstrap", handle_bootstrap, methods=["GET", "OPTIONS"]),
        Route("/api/settings", handle_settings_get, methods=["GET", "OPTIONS"]),
        Route("/api/settings/field", handle_settings_field_put, methods=["PUT", "OPTIONS"]),
        Route("/api/settings/raw", handle_settings_raw_put, methods=["PUT", "OPTIONS"]),
        Route("/api/rpc", handle_rpc_post, methods=["POST", "OPTIONS"]),
        Route("/api/events", handle_events_sse, methods=["GET", "OPTIONS"]),
        Route("/", handle_spa, methods=["GET"]),
        Route("/{full_path:path}", handle_spa, methods=["GET"]),
    ]

    app = Starlette(routes=routes, lifespan=lifespan)
    app.state.piflow = state
    return app


def _resolve_port(host: str, requested_port: int) -> int:
    """若 requested_port == 0 或默认端口已被占用，自动探测可用本地端口。"""
    if requested_port > 0:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind((host, requested_port))
                return requested_port
            except OSError:
                pass
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((host, 0))
        return int(s.getsockname()[1])


def run_web_server(
    *,
    workspace: Path | str = ".",
    host: str = "127.0.0.1",
    port: int = 8765,
    open_browser: bool = True,
    token: str | None = None,
    dev_origin: str | None = None,
    paths: AgentPaths | None = None,
) -> int:
    """启动 Piflow Studio 本地服务并在浏览器打开工作台。"""
    if host not in _LOOPBACK_HOSTS:
        print(
            f"[Piflow UI] 安全警告: 已阻止绑定非本机地址 '{host}'。"
            "本地工作台暴露工具执行能力，仅允许绑定 127.0.0.1 / localhost。",
            file=sys.stderr,
        )
        return 1

    actual_port = _resolve_port(host, port)
    session_token = token or secrets.token_urlsafe(24)
    allowed = {dev_origin} if dev_origin else set()
    app = create_web_app(
        workspace=workspace,
        paths=paths,
        token=session_token,
        allowed_origins=allowed,
    )

    url = f"http://{host}:{actual_port}/?token={session_token}"
    resolved_ws = Path(workspace).resolve()
    print("\n=== Piflow Studio ===")
    print(f"  Workspace : {resolved_ws}")
    print(f"  URL       : {url}")
    if dev_origin:
        print(f"  Dev Origin: {dev_origin}")
    print("  Press Ctrl+C to stop.\n", flush=True)

    if open_browser:
        def _open_later() -> None:
            webbrowser.open(url)

        threading.Timer(0.8, _open_later).start()

    uvicorn.run(app, host=host, port=actual_port, log_level="warning")
    return 0


def web_cli_main(argv: list[str] | None = None) -> int:
    """解析 `piflow ui ...` 子命令参数并启动工作台服务。"""
    parser = argparse.ArgumentParser(
        prog="piflow ui",
        description="Launch Piflow Studio local visual workbench in your browser.",
    )
    parser.add_argument("-w", "--workspace", default=".", help="Workspace root directory (default: current directory)")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (loopback only, default: 127.0.0.1)")
    parser.add_argument("-p", "--port", type=int, default=8765, help="Port to bind (default: 8765, 0 for random)")
    parser.add_argument("--no-open", action="store_true", help="Do not automatically open the browser")
    parser.add_argument("--token", default=None, help="Explicit session token (default: random generated)")
    parser.add_argument(
        "--dev-origin",
        default=None,
        help="Optional allowed dev origin for Vite HMR (e.g. http://127.0.0.1:5173)",
    )
    args = parser.parse_args(argv)
    return run_web_server(
        workspace=args.workspace,
        host=args.host,
        port=args.port,
        open_browser=not args.no_open,
        token=args.token,
        dev_origin=args.dev_origin,
    )


if __name__ == "__main__":
    sys.exit(web_cli_main())
