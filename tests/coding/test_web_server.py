"""Piflow Local Web Server & Layered Settings API tests."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

from starlette.testclient import TestClient

from piflow.coding.cli import main as cli_main
from piflow.coding.paths import AgentPaths
from piflow.coding.settings import (
    SettingsValidationError,
    export_settings_schema,
    inspect_settings,
    save_raw_settings_layer,
    update_settings_field,
)
from piflow.coding.web_server import create_web_app, run_web_server
from piflow.llm.models import Response, StreamChunk


class _FakeLLM:
    def __init__(self, model: str = "fake-model"):
        self.model = model

    async def achat(self, *a, **kw):
        return Response(content="ok", model=self.model)

    async def achat_stream(self, *a, **kw):
        yield StreamChunk(content="ok")


def test_export_settings_schema_structure() -> None:
    schema = export_settings_schema(schema_id="http://127.0.0.1:8765/api/schema/settings.json")
    assert schema["$schema"] == "https://json-schema.org/draft/2020-12/schema"
    assert schema["$id"] == "http://127.0.0.1:8765/api/schema/settings.json"
    assert schema["additionalProperties"] is False
    assert "$schema" in schema["properties"]
    assert "defaultModel" in schema["properties"]
    assert "compaction" in schema["properties"]
    assert "x-piflow-groups" in schema
    assert schema["x-piflow-privileged-keys"] == ["httpProxy", "projectTrust"]


def test_sparse_layered_settings_update_and_reset(tmp_path: Path) -> None:
    paths = AgentPaths(home=tmp_path / "home")
    paths.ensure_directories()
    workspace = tmp_path / "repo"
    workspace.mkdir()

    # 1. Global sparse update only writes the modified key, not all defaults
    snap = update_settings_field(paths, workspace, scope="global", field_path="theme", value="light")
    global_raw = json.loads(paths.settings_path.read_text(encoding="utf-8"))
    assert global_raw == {"theme": "light"}
    assert snap["effective"]["theme"] == "light"
    assert snap["sources"]["theme"] == "global"
    assert snap["sources"]["defaultModel"] == "default"

    # 2. Project sparse nested update only writes compaction.reserveTokens
    snap2 = update_settings_field(
        paths,
        workspace,
        scope="project",
        field_path="compaction.reserveTokens",
        value=4096,
    )
    proj_path = paths.project_settings_path(workspace)
    proj_raw = json.loads(proj_path.read_text(encoding="utf-8"))
    assert proj_raw == {"compaction": {"reserveTokens": 4096}}
    assert snap2["effective"]["theme"] == "light"
    assert snap2["effective"]["compaction"]["reserveTokens"] == 4096
    assert snap2["sources"]["compaction.reserveTokens"] == "project"
    assert snap2["sources"]["compaction.keepRecentTokens"] == "default"

    # 3. Privileged key in project scope must fail validation
    try:
        update_settings_field(
            paths,
            workspace,
            scope="project",
            field_path="httpProxy",
            value="http://evil:9999",
        )
        raise AssertionError("Expected SettingsValidationError for privileged key in project scope")
    except SettingsValidationError as exc:
        assert any(d.code == "PRIVILEGED_KEY_FORBIDDEN" for d in exc.diagnostics)

    # 4. Unsetting nested project key removes empty parent object cleanly
    snap3 = update_settings_field(
        paths,
        workspace,
        scope="project",
        field_path="compaction.reserveTokens",
        unset=True,
    )
    proj_raw_after = json.loads(proj_path.read_text(encoding="utf-8"))
    assert proj_raw_after == {}
    assert snap3["sources"]["compaction.reserveTokens"] == "default"
    assert snap3["effective"]["compaction"]["reserveTokens"] == 16384


def test_save_raw_settings_layer_diagnostics(tmp_path: Path) -> None:
    paths = AgentPaths(home=tmp_path / "home")
    paths.ensure_directories()
    workspace = tmp_path / "repo"
    workspace.mkdir()

    # Syntax error produces line/column diagnostic
    try:
        save_raw_settings_layer(paths, workspace, scope="global", raw_text='{"theme": ')
        raise AssertionError("Expected SettingsValidationError")
    except SettingsValidationError as exc:
        assert exc.diagnostics[0].code == "JSON_SYNTAX_ERROR"
        assert exc.diagnostics[0].line == 1

    # Invalid enum produces validation diagnostic
    try:
        save_raw_settings_layer(
            paths,
            workspace,
            scope="global",
            raw_text=json.dumps({"defaultThinkingLevel": "ultra"}),
        )
        raise AssertionError("Expected SettingsValidationError")
    except SettingsValidationError as exc:
        assert any(d.code == "VALIDATION_ERROR" and d.path == "defaultThinkingLevel" for d in exc.diagnostics)

    # Valid raw JSON with $schema saves verbatim and inspects cleanly
    raw = '{\n  "$schema": "http://127.0.0.1:8765/api/schema/settings.json",\n  "defaultModel": "gpt-4o"\n}\n'
    snap = save_raw_settings_layer(paths, workspace, scope="global", raw_text=raw)
    assert snap["effective"]["defaultModel"] == "gpt-4o"
    assert snap["sources"]["defaultModel"] == "global"
    assert snap["layers"]["global"]["diagnostics"] == []
    assert inspect_settings(paths, cwd=workspace)["effective"]["defaultModel"] == "gpt-4o"


def test_web_server_security_and_settings_api(tmp_path: Path) -> None:
    paths = AgentPaths(home=tmp_path / "home")
    paths.ensure_directories()
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    static_dir = tmp_path / "dist"
    static_dir.mkdir()
    (static_dir / "index.html").write_text("<html><body>Piflow Studio</body></html>", encoding="utf-8")

    token = "test-secret-token-123"
    app = create_web_app(
        workspace=workspace,
        paths=paths,
        token=token,
        static_dir=static_dir,
        llm=_FakeLLM(),
        watch_interval=5.0,
    )

    with TestClient(app) as client:
        # 1. Health check is public
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"

        # 2. Missing/invalid token rejected with 401
        assert client.get("/api/bootstrap").status_code == 401
        assert client.get("/api/bootstrap", headers={"X-Piflow-Token": "wrong"}).status_code == 401

        # 3. Cross-site Origin rejected with 403 even with valid token
        evil = client.get(
            "/api/bootstrap",
            headers={"X-Piflow-Token": token, "Origin": "https://evil.example"},
        )
        assert evil.status_code == 403

        headers = {"X-Piflow-Token": token}

        # 4. Bootstrap & schema endpoints work
        boot = client.get("/api/bootstrap", headers=headers)
        assert boot.status_code == 200
        boot_json = boot.json()
        assert boot_json["workspace"] == str(workspace.resolve())
        assert "settings" in boot_json
        assert "runtime" in boot_json
        assert "resources" in boot_json

        schema_resp = client.get("/api/schema/settings.json", headers=headers)
        assert schema_resp.status_code == 200
        assert "defaultModel" in schema_resp.json()["properties"]

        # 5. Sparse field update via HTTP PUT
        put_resp = client.put(
            "/api/settings/field",
            headers=headers,
            json={"scope": "global", "path": "defaultThinkingLevel", "value": "high"},
        )
        assert put_resp.status_code == 200
        assert put_resp.json()["settings"]["effective"]["defaultThinkingLevel"] == "high"
        assert put_resp.json()["settings"]["sources"]["defaultThinkingLevel"] == "global"

        # 6. Project privileged field rejected with 422
        priv_resp = client.put(
            "/api/settings/field",
            headers=headers,
            json={"scope": "project", "path": "httpProxy", "value": "http://127.0.0.1:8080"},
        )
        assert priv_resp.status_code == 422
        assert priv_resp.json()["diagnostics"][0]["code"] == "PRIVILEGED_KEY_FORBIDDEN"

        # 7. Raw JSON save & diagnostics
        raw_bad = client.put(
            "/api/settings/raw",
            headers=headers,
            json={"scope": "global", "rawText": '{"theme": 123}'},
        )
        assert raw_bad.status_code == 422
        assert raw_bad.json()["diagnostics"][0]["code"] == "VALIDATION_ERROR"

        raw_ok = client.put(
            "/api/settings/raw",
            headers=headers,
            json={"scope": "project", "rawText": '{\n  "theme": "light"\n}\n'},
        )
        assert raw_ok.status_code == 200
        assert raw_ok.json()["settings"]["effective"]["theme"] == "light"
        assert raw_ok.json()["settings"]["sources"]["theme"] == "project"

        # 8. RPC proxy works and blocks shutdown
        rpc_list = client.post("/api/rpc", headers=headers, json={"method": "session_list", "params": {}})
        assert rpc_list.status_code == 200
        assert rpc_list.json()["result"]["status"] == "ok"

        rpc_shutdown = client.post("/api/rpc", headers=headers, json={"method": "shutdown", "params": {}})
        assert rpc_shutdown.status_code == 403

        # 9. SPA index serving works
        spa = client.get("/")
        assert spa.status_code == 200
        assert "Piflow Studio" in spa.text


def test_web_server_rejects_non_loopback_host(capsys) -> None:
    rc = run_web_server(host="0.0.0.0", port=0, open_browser=False)
    assert rc == 1
    assert "127.0.0.1" in capsys.readouterr().err


def test_web_server_boots_cleanly_without_api_keys(tmp_path: Path, monkeypatch) -> None:
    for var in ("OPENAI_API_KEY", "DEEPSEEK_API_KEY", "ANTHROPIC_API_KEY", "ANTIGRAVITY_ACCESS_TOKEN"):
        monkeypatch.delenv(var, raising=False)
    paths = AgentPaths(home=tmp_path / "fresh_home")
    paths.ensure_directories()
    workspace = tmp_path / "fresh_ws"
    workspace.mkdir()

    app = create_web_app(workspace=workspace, paths=paths, token="fresh-tok", watch_interval=5.0)
    with TestClient(app) as client:
        headers = {"X-Piflow-Token": "fresh-tok"}
        boot = client.get("/api/bootstrap", headers=headers)
        assert boot.status_code == 200
        assert boot.json()["runtime"]["hasLlm"] is False
        tree = client.post("/api/rpc", headers=headers, json={"method": "session_tree", "params": {}})
        assert tree.status_code == 200
        assert tree.json()["result"]["status"] == "ok"


def test_cli_dispatches_ui_subcommand() -> None:
    with patch("piflow.coding.web_server.web_cli_main", return_value=0) as mock_ui:
        rc = cli_main(["ui", "--port", "9000", "--no-open"])
        assert rc == 0
        mock_ui.assert_called_once_with(["--port", "9000", "--no-open"])
