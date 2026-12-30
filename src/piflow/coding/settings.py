"""Settings: 全局 (~/.piflow/settings.json) 与项目双层级联配置系统、JSON Schema 与稀疏分层管理。"""

from __future__ import annotations

import contextlib
import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from piflow.coding.paths import AgentPaths

SettingsScope = Literal["global", "project"]

# 特权字段：仅允许在全局 settings.json 中配置，项目级配置一律忽略/禁止
PRIVILEGED_GLOBAL_KEYS: set[str] = {
    "http_proxy",
    "httpProxy",
    "project_trust",
    "projectTrust",
}

CANONICAL_PRIVILEGED_KEYS: tuple[str, ...] = ("httpProxy", "projectTrust")

SETTINGS_GROUPS: tuple[dict[str, Any], ...] = (
    {
        "id": "model",
        "title": "Model & Thinking",
        "description": "Default provider, model selection, and reasoning depth overrides.",
        "order": 1,
    },
    {
        "id": "appearance",
        "title": "Appearance & TUI",
        "description": "Theme, startup verbosity, and terminal editor presentation.",
        "order": 2,
    },
    {
        "id": "compaction",
        "title": "Session & Compaction",
        "description": "Session auto-save and context window compaction thresholds.",
        "order": 3,
    },
    {
        "id": "permissions",
        "title": "Permissions & Trust",
        "description": "Tool execution approval mode and workspace trust policy.",
        "order": 4,
    },
    {
        "id": "network",
        "title": "Network & Proxy",
        "description": "Outbound HTTP proxy settings (global user scope only).",
        "order": 5,
    },
)


@dataclass(frozen=True, slots=True)
class SettingsDiagnostic:
    """结构化配置校验诊断信息（面向 Raw JSON 编辑器与 API 返回）。"""

    severity: Literal["error", "warning"]
    code: str
    message: str
    path: str = ""
    line: int | None = None
    column: int | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


class SettingsValidationError(ValueError):
    """配置校验失败异常，携带结构化诊断列表。"""

    def __init__(self, message: str, diagnostics: list[SettingsDiagnostic] | None = None) -> None:
        super().__init__(message)
        self.diagnostics: list[SettingsDiagnostic] = diagnostics or []


class CompactionSettings(BaseModel):
    """上下文压缩管线配置参数。"""

    enabled: bool = Field(
        default=True,
        title="Enable Context Compaction",
        description="Automatically summarize older turns when the active context approaches the budget.",
        json_schema_extra={"x-group": "compaction", "x-order": 10},
    )
    reserve_tokens: int = Field(
        default=16384,
        ge=0,
        alias="reserveTokens",
        title="Reserve Tokens",
        description="Token headroom reserved for the model response and tool outputs before triggering compaction.",
        json_schema_extra={"x-group": "compaction", "x-order": 11, "x-unit": "tokens"},
    )
    keep_recent_tokens: int = Field(
        default=20000,
        ge=0,
        alias="keepRecentTokens",
        title="Keep Recent Tokens",
        description="Approximate token budget of recent conversation turns preserved verbatim after compaction.",
        json_schema_extra={"x-group": "compaction", "x-order": 12, "x-unit": "tokens"},
    )

    model_config = ConfigDict(populate_by_name=True, extra="forbid")


class Settings(BaseModel):
    """统一管理全局偏好与项目覆盖的强类型配置实体。"""

    # ── 默认模型与思考深度 ──
    default_provider: str = Field(
        default="openai",
        alias="defaultProvider",
        title="Default Provider",
        description="Default LLM provider identifier used when no explicit provider prefix is specified (e.g. openai, deepseek, anthropic).",
        json_schema_extra={"x-group": "model", "x-scope": "both", "x-order": 1},
    )
    default_model: str = Field(
        default="deepseek-flash",
        alias="defaultModel",
        title="Default Model",
        description="Default model ID launched for new sessions (can be overridden by CLI -m or session model switch).",
        json_schema_extra={"x-group": "model", "x-scope": "both", "x-order": 2},
    )
    default_thinking_level: Literal["off", "minimal", "low", "medium", "high", "xhigh", "max"] = Field(
        default="off",
        alias="defaultThinkingLevel",
        title="Default Thinking Level",
        description="Default reasoning effort budget applied to reasoning-capable models.",
        json_schema_extra={"x-group": "model", "x-scope": "both", "x-order": 3},
    )
    model_thinking_levels: dict[str, str] = Field(
        default_factory=dict,
        alias="modelThinkingLevels",
        title="Per-Model Thinking Levels",
        description="Map of 'provider/model' identifiers to custom thinking depth levels (deep-merged across User and Workspace).",
        json_schema_extra={"x-group": "model", "x-scope": "both", "x-order": 4, "x-widget": "key-value"},
    )

    # ── UI 表现层 ──
    theme: str = Field(
        default="dark",
        title="Color Theme",
        description="UI and terminal color theme name (e.g. dark, light).",
        json_schema_extra={
            "x-group": "appearance",
            "x-scope": "both",
            "x-order": 10,
            "x-suggestions": ["dark", "light"],
        },
    )
    quiet_startup: bool = Field(
        default=False,
        alias="quietStartup",
        title="Quiet Startup",
        description="Suppress verbose startup banners and loaded resource summaries.",
        json_schema_extra={"x-group": "appearance", "x-scope": "both", "x-order": 11},
    )
    editor_padding_x: int = Field(
        default=0,
        ge=0,
        le=16,
        alias="editorPaddingX",
        title="Editor Horizontal Padding",
        description="Horizontal padding (in columns) applied to the TUI prompt editor.",
        json_schema_extra={"x-group": "appearance", "x-scope": "both", "x-order": 12, "x-unit": "cols"},
    )
    show_hardware_cursor: bool = Field(
        default=False,
        alias="showHardwareCursor",
        title="Show Hardware Cursor",
        description="Render the native terminal hardware cursor in addition to TUI cursor styling.",
        json_schema_extra={"x-group": "appearance", "x-scope": "both", "x-order": 13},
    )

    # ── 网络与代理 (特权级) ──
    http_proxy: str | None = Field(
        default=None,
        alias="httpProxy",
        title="HTTP Proxy URL",
        description="Outbound HTTP/HTTPS proxy URL for LLM requests. Restricted to global User settings for security.",
        json_schema_extra={
            "x-group": "network",
            "x-scope": "global",
            "x-order": 40,
            "x-placeholder": "http://127.0.0.1:7890",
        },
    )

    # ── 会话与压缩管线 ──
    compaction: CompactionSettings = Field(
        default_factory=CompactionSettings,
        title="Context Compaction",
        description="Automatic context compaction behavior and token thresholds.",
        json_schema_extra={"x-group": "compaction", "x-scope": "both", "x-order": 20},
    )
    auto_save_session: bool = Field(
        default=True,
        alias="autoSaveSession",
        title="Auto-Save Sessions",
        description="Persist conversation entries incrementally to ~/.piflow/sessions/.",
        json_schema_extra={"x-group": "compaction", "x-scope": "both", "x-order": 21},
    )

    # ── 权限与安全 ──
    default_permission_mode: Literal["review", "yolo", "strict"] = Field(
        default="review",
        alias="defaultPermissionMode",
        title="Default Permission Mode",
        description="Default safety gate mode for mutating tools: review (prompt on risky ops), strict (prompt all), or yolo (auto-approve).",
        json_schema_extra={"x-group": "permissions", "x-scope": "both", "x-order": 30},
    )
    project_trust: Literal["ask", "always", "never"] = Field(
        default="ask",
        alias="projectTrust",
        title="Project Trust Policy",
        description="Default trust policy for executing workspace extensions/scripts. Restricted to global User settings.",
        json_schema_extra={"x-group": "permissions", "x-scope": "global", "x-order": 31},
    )

    model_config = ConfigDict(populate_by_name=True)


# 字段名归一化映射（snake_case -> canonical camelCase）
_TOP_LEVEL_KEY_MAP: dict[str, str] = {}
for _fname, _finfo in Settings.model_fields.items():
    _canonical = _finfo.alias or _fname
    _TOP_LEVEL_KEY_MAP[_fname] = _canonical
    _TOP_LEVEL_KEY_MAP[_canonical] = _canonical

_COMPACTION_KEY_MAP: dict[str, str] = {}
for _fname, _finfo in CompactionSettings.model_fields.items():
    _canonical = _finfo.alias or _fname
    _COMPACTION_KEY_MAP[_fname] = _canonical
    _COMPACTION_KEY_MAP[_canonical] = _canonical

_LEAF_CANONICAL_PATHS: tuple[str, ...] = (
    "defaultProvider",
    "defaultModel",
    "defaultThinkingLevel",
    "modelThinkingLevels",
    "theme",
    "quietStartup",
    "editorPaddingX",
    "showHardwareCursor",
    "httpProxy",
    "compaction.enabled",
    "compaction.reserveTokens",
    "compaction.keepRecentTokens",
    "autoSaveSession",
    "defaultPermissionMode",
    "projectTrust",
)


def _deep_merge_dict(base: dict[str, Any], overrides: dict[str, Any]) -> dict[str, Any]:
    """递归合并字典；数组/列表整体替换。"""
    result = dict(base)
    for k, v in overrides.items():
        if k in result and isinstance(result[k], dict) and isinstance(v, dict):
            result[k] = _deep_merge_dict(result[k], v)
        else:
            result[k] = v
    return result


def _atomic_write_text(target_path: Path, text: str, *, secure_mode: bool = True) -> None:
    """以临时文件原子替换写入文本文件。"""
    resolved_target = Path(target_path).resolve()
    resolved_target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = resolved_target.with_name(f"{resolved_target.name}.tmp")
    tmp_path.write_text(text, encoding="utf-8")
    if secure_mode:
        with contextlib.suppress(Exception):
            tmp_path.chmod(0o600)
    tmp_path.replace(resolved_target)


def _normalize_layer_dict(raw: dict[str, Any]) -> dict[str, Any]:
    """将已知 snake_case 键名规范化为标准 camelCase，保留 $schema 与嵌套结构。"""
    normalized: dict[str, Any] = {}
    for k, v in raw.items():
        if k == "$schema":
            normalized[k] = v
            continue
        canon = _TOP_LEVEL_KEY_MAP.get(k, k)
        if canon == "compaction" and isinstance(v, dict):
            comp_norm: dict[str, Any] = {}
            for ck, cv in v.items():
                comp_norm[_COMPACTION_KEY_MAP.get(ck, ck)] = cv
            normalized["compaction"] = comp_norm
        else:
            normalized[canon] = v
    return normalized


def _resolve_canonical_field_path(field_path: str) -> list[str]:
    """将点分字段路径（兼容 snake_case / camelCase）解析为规范 camelCase 路径段。"""
    parts = [p.strip() for p in field_path.split(".") if p.strip()]
    if not parts:
        raise SettingsValidationError(
            "Field path cannot be empty.",
            [SettingsDiagnostic(severity="error", code="INVALID_PATH", message="Field path cannot be empty.")],
        )

    top = _TOP_LEVEL_KEY_MAP.get(parts[0])
    if top is None:
        raise SettingsValidationError(
            f"Unknown settings field '{field_path}'.",
            [
                SettingsDiagnostic(
                    severity="error",
                    code="UNKNOWN_KEY",
                    message=f"Unknown settings field '{field_path}'.",
                    path=field_path,
                )
            ],
        )

    if len(parts) == 1:
        return [top]

    if top == "compaction" and len(parts) == 2:
        sub = _COMPACTION_KEY_MAP.get(parts[1])
        if sub is None:
            raise SettingsValidationError(
                f"Unknown compaction setting '{parts[1]}'.",
                [
                    SettingsDiagnostic(
                        severity="error",
                        code="UNKNOWN_KEY",
                        message=f"Unknown compaction setting '{parts[1]}'.",
                        path=field_path,
                    )
                ],
            )
        return ["compaction", sub]

    raise SettingsValidationError(
        f"Unsupported nested settings path '{field_path}'.",
        [
            SettingsDiagnostic(
                severity="error",
                code="INVALID_PATH",
                message=f"Unsupported nested settings path '{field_path}'.",
                path=field_path,
            )
        ],
    )


def _format_pydantic_loc(loc: tuple[Any, ...]) -> str:
    parts: list[str] = []
    for idx, seg in enumerate(loc):
        s = str(seg)
        if idx == 0:
            s = _TOP_LEVEL_KEY_MAP.get(s, s)
        elif idx == 1 and parts and parts[0] == "compaction":
            s = _COMPACTION_KEY_MAP.get(s, s)
        parts.append(s)
    return ".".join(parts)


def validate_settings_layer(
    raw_data: Any,
    *,
    scope: SettingsScope,
    strict_privileged: bool = False,
) -> tuple[dict[str, Any], list[SettingsDiagnostic]]:
    """校验单层稀疏配置字典，返回规范化后的有效字典与诊断列表。"""
    diagnostics: list[SettingsDiagnostic] = []
    if not isinstance(raw_data, dict):
        diagnostics.append(
            SettingsDiagnostic(
                severity="error",
                code="INVALID_ROOT",
                message="Settings file root must be a JSON object ({}).",
                line=1,
                column=1,
            )
        )
        return {}, diagnostics

    normalized = _normalize_layer_dict(raw_data)
    known_top = set(_TOP_LEVEL_KEY_MAP.values()) | {"$schema"}
    known_comp = set(_COMPACTION_KEY_MAP.values())

    filtered_for_validation: dict[str, Any] = {}
    for key, val in normalized.items():
        if key == "$schema":
            if not isinstance(val, str):
                diagnostics.append(
                    SettingsDiagnostic(
                        severity="error",
                        code="VALIDATION_ERROR",
                        message="'$schema' must be a string URL or path.",
                        path="$schema",
                    )
                )
            continue

        if key not in known_top:
            diagnostics.append(
                SettingsDiagnostic(
                    severity="warning",
                    code="UNKNOWN_KEY",
                    message=f"Unknown setting '{key}' is not part of the Piflow settings schema.",
                    path=key,
                )
            )
            continue

        if scope == "project" and key in PRIVILEGED_GLOBAL_KEYS:
            diagnostics.append(
                SettingsDiagnostic(
                    severity="error" if strict_privileged else "warning",
                    code="PRIVILEGED_KEY_FORBIDDEN" if strict_privileged else "PRIVILEGED_KEY_IGNORED",
                    message=(
                        f"Setting '{key}' is restricted to global user settings (~/.piflow/settings.json) "
                        "and cannot be overridden in workspace settings."
                    ),
                    path=key,
                )
            )
            continue

        if key == "compaction":
            if not isinstance(val, dict):
                filtered_for_validation[key] = val
            else:
                comp_valid: dict[str, Any] = {}
                for ck, cv in val.items():
                    if ck not in known_comp:
                        diagnostics.append(
                            SettingsDiagnostic(
                                severity="warning",
                                code="UNKNOWN_KEY",
                                message=f"Unknown compaction setting 'compaction.{ck}'.",
                                path=f"compaction.{ck}",
                            )
                        )
                    else:
                        comp_valid[ck] = cv
                filtered_for_validation[key] = comp_valid
        else:
            filtered_for_validation[key] = val

    try:
        Settings.model_validate(filtered_for_validation)
    except ValidationError as exc:
        for err in exc.errors():
            loc_path = _format_pydantic_loc(tuple(err.get("loc", ())))
            diagnostics.append(
                SettingsDiagnostic(
                    severity="error",
                    code="VALIDATION_ERROR",
                    message=str(err.get("msg", "Invalid value")),
                    path=loc_path,
                )
            )

    return normalized, diagnostics


def export_settings_schema(schema_id: str | None = None) -> dict[str, Any]:
    """导出标准 JSON Schema（供 Monaco / VS Code 补全校验与前端表单渲染共用）。"""
    schema = Settings.model_json_schema(by_alias=True)
    schema["$schema"] = "https://json-schema.org/draft/2020-12/schema"
    if schema_id:
        schema["$id"] = schema_id
    schema["title"] = "Piflow Settings"
    schema["description"] = "Configuration schema for ~/.piflow/settings.json and <workspace>/.piflow/settings.json."
    schema["additionalProperties"] = False

    props = schema.setdefault("properties", {})
    props["$schema"] = {
        "type": "string",
        "title": "JSON Schema",
        "description": "Optional schema URL used by editors for validation and autocompletion.",
        "x-hidden": True,
    }

    defs = schema.get("$defs")
    if isinstance(defs, dict) and isinstance(defs.get("CompactionSettings"), dict):
        defs["CompactionSettings"]["additionalProperties"] = False

    schema["x-piflow-groups"] = list(SETTINGS_GROUPS)
    schema["x-piflow-privileged-keys"] = list(CANONICAL_PRIVILEGED_KEYS)
    return schema


def _read_layer_snapshot(path: Path, scope: SettingsScope) -> dict[str, Any]:
    """读取单层配置文件的原始文本、解析数据、诊断信息与 mtime。"""
    resolved = path.resolve()
    exists = resolved.is_file()
    raw_text = ""
    mtime_ns: int | None = None
    data: dict[str, Any] = {}
    diagnostics: list[SettingsDiagnostic] = []

    if exists:
        with contextlib.suppress(OSError):
            mtime_ns = resolved.stat().st_mtime_ns
        try:
            raw_text = resolved.read_text(encoding="utf-8")
        except Exception as exc:
            diagnostics.append(
                SettingsDiagnostic(
                    severity="error",
                    code="READ_ERROR",
                    message=f"Failed to read settings file: {exc}",
                )
            )
            return {
                "scope": scope,
                "path": str(resolved),
                "exists": exists,
                "rawText": raw_text,
                "data": {},
                "diagnostics": [d.to_dict() for d in diagnostics],
                "mtimeNs": mtime_ns,
            }

        if raw_text.strip():
            try:
                parsed = json.loads(raw_text)
            except json.JSONDecodeError as exc:
                diagnostics.append(
                    SettingsDiagnostic(
                        severity="error",
                        code="JSON_SYNTAX_ERROR",
                        message=exc.msg,
                        line=exc.lineno,
                        column=exc.colno,
                    )
                )
            else:
                data, diagnostics = validate_settings_layer(parsed, scope=scope, strict_privileged=False)
        else:
            data = {}
    else:
        raw_text = "{}\n"

    return {
        "scope": scope,
        "path": str(resolved),
        "exists": exists,
        "rawText": raw_text,
        "data": data,
        "diagnostics": [d.to_dict() for d in diagnostics],
        "mtimeNs": mtime_ns,
    }


def _has_nested_key(data: dict[str, Any], dotted_path: str) -> bool:
    cur: Any = data
    for seg in dotted_path.split("."):
        if not isinstance(cur, dict) or seg not in cur:
            return False
        cur = cur[seg]
    return True


def inspect_settings(
    paths: AgentPaths | None = None,
    cwd: Path | str | None = None,
    *,
    schema_id: str | None = None,
) -> dict[str, Any]:
    """返回配置全景快照：effective、defaults、global/project 分层原始文本与来源追踪。"""
    active_paths = paths or AgentPaths()
    workspace_path = Path(cwd).resolve() if cwd is not None else Path.cwd().resolve()

    global_layer = _read_layer_snapshot(active_paths.settings_path, "global")
    project_layer = _read_layer_snapshot(active_paths.project_settings_path(workspace_path), "project")

    global_has_errors = any(d["severity"] == "error" for d in global_layer["diagnostics"])
    project_has_errors = any(d["severity"] == "error" for d in project_layer["diagnostics"])

    global_clean = {} if global_has_errors else {k: v for k, v in global_layer["data"].items() if k != "$schema"}
    project_clean = (
        {}
        if project_has_errors
        else {
            k: v
            for k, v in project_layer["data"].items()
            if k != "$schema" and k not in PRIVILEGED_GLOBAL_KEYS
        }
    )

    merged_raw = _deep_merge_dict(global_clean, project_clean)
    try:
        effective_model = Settings.model_validate(merged_raw)
    except Exception:
        effective_model = load_settings(active_paths, cwd=workspace_path)

    defaults_model = Settings()

    sources: dict[str, Literal["default", "global", "project"]] = {}
    for leaf_path in _LEAF_CANONICAL_PATHS:
        top_key = leaf_path.split(".")[0]
        if top_key not in PRIVILEGED_GLOBAL_KEYS and _has_nested_key(project_clean, leaf_path):
            sources[leaf_path] = "project"
        elif _has_nested_key(global_clean, leaf_path):
            sources[leaf_path] = "global"
        else:
            sources[leaf_path] = "default"

    return {
        "workspace": str(workspace_path),
        "effective": effective_model.model_dump(by_alias=True),
        "defaults": defaults_model.model_dump(by_alias=True),
        "layers": {
            "global": global_layer,
            "project": project_layer,
        },
        "sources": sources,
        "privilegedKeys": list(CANONICAL_PRIVILEGED_KEYS),
        "schema": export_settings_schema(schema_id=schema_id),
    }


def _target_path_for_scope(paths: AgentPaths, cwd: Path, scope: SettingsScope) -> Path:
    if scope == "global":
        return paths.settings_path
    if scope == "project":
        return paths.project_settings_path(cwd)
    raise SettingsValidationError(
        f"Invalid settings scope '{scope}'. Must be 'global' or 'project'.",
        [SettingsDiagnostic(severity="error", code="INVALID_SCOPE", message=f"Invalid settings scope '{scope}'.")],
    )


def update_settings_field(
    paths: AgentPaths | None,
    cwd: Path | str | None,
    *,
    scope: SettingsScope,
    field_path: str,
    value: Any = None,
    unset: bool = False,
    schema_id: str | None = None,
) -> dict[str, Any]:
    """仅在指定配置层（global 或 project）稀疏更新或重置单个字段，不污染其余默认值。"""
    active_paths = paths or AgentPaths()
    workspace_path = Path(cwd).resolve() if cwd is not None else Path.cwd().resolve()
    target_path = _target_path_for_scope(active_paths, workspace_path, scope)

    canonical_parts = _resolve_canonical_field_path(field_path)
    canonical_dotted = ".".join(canonical_parts)

    if scope == "project" and canonical_parts[0] in PRIVILEGED_GLOBAL_KEYS and not unset:
        diag = SettingsDiagnostic(
            severity="error",
            code="PRIVILEGED_KEY_FORBIDDEN",
            message=(
                f"Setting '{canonical_dotted}' is restricted to global user settings "
                "and cannot be written into workspace settings."
            ),
            path=canonical_dotted,
        )
        raise SettingsValidationError(diag.message, [diag])

    existing_data: dict[str, Any] = {}
    if target_path.is_file():
        raw_text = target_path.read_text(encoding="utf-8")
        if raw_text.strip():
            try:
                parsed = json.loads(raw_text)
            except json.JSONDecodeError as exc:
                diag = SettingsDiagnostic(
                    severity="error",
                    code="JSON_SYNTAX_ERROR",
                    message=f"Existing {scope} settings.json contains invalid JSON: {exc.msg}",
                    line=exc.lineno,
                    column=exc.colno,
                )
                raise SettingsValidationError(diag.message, [diag]) from exc
            if not isinstance(parsed, dict):
                diag = SettingsDiagnostic(
                    severity="error",
                    code="INVALID_ROOT",
                    message=f"Existing {scope} settings.json root must be a JSON object.",
                )
                raise SettingsValidationError(diag.message, [diag])
            existing_data = _normalize_layer_dict(parsed)

    updated_data = dict(existing_data)
    if len(canonical_parts) == 1:
        key = canonical_parts[0]
        if unset:
            updated_data.pop(key, None)
        else:
            updated_data[key] = value
    else:
        parent_key, child_key = canonical_parts
        parent_dict = dict(updated_data.get(parent_key)) if isinstance(updated_data.get(parent_key), dict) else {}
        if unset:
            parent_dict.pop(child_key, None)
            if parent_dict:
                updated_data[parent_key] = parent_dict
            else:
                updated_data.pop(parent_key, None)
        else:
            parent_dict[child_key] = value
            updated_data[parent_key] = parent_dict

    _, diagnostics = validate_settings_layer(updated_data, scope=scope, strict_privileged=True)
    errors = [d for d in diagnostics if d.severity == "error"]
    if errors:
        raise SettingsValidationError(errors[0].message, diagnostics)

    formatted = json.dumps(updated_data, indent=2, ensure_ascii=False) + "\n"
    _atomic_write_text(target_path, formatted, secure_mode=(scope == "global"))
    return inspect_settings(active_paths, cwd=workspace_path, schema_id=schema_id)


def save_raw_settings_layer(
    paths: AgentPaths | None,
    cwd: Path | str | None,
    *,
    scope: SettingsScope,
    raw_text: str,
    schema_id: str | None = None,
) -> dict[str, Any]:
    """校验并原子保存指定配置层的 Raw JSON 文本（供 Monaco 编辑器直接保存）。"""
    active_paths = paths or AgentPaths()
    workspace_path = Path(cwd).resolve() if cwd is not None else Path.cwd().resolve()
    target_path = _target_path_for_scope(active_paths, workspace_path, scope)

    if not raw_text.strip():
        raw_text = "{}\n"

    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        diag = SettingsDiagnostic(
            severity="error",
            code="JSON_SYNTAX_ERROR",
            message=exc.msg,
            line=exc.lineno,
            column=exc.colno,
        )
        raise SettingsValidationError(f"JSON syntax error at line {exc.lineno}, col {exc.colno}: {exc.msg}", [diag]) from exc

    _, diagnostics = validate_settings_layer(parsed, scope=scope, strict_privileged=True)
    errors = [d for d in diagnostics if d.severity == "error"]
    if errors:
        raise SettingsValidationError(errors[0].message, diagnostics)

    final_text = raw_text if raw_text.endswith("\n") else raw_text + "\n"
    _atomic_write_text(target_path, final_text, secure_mode=(scope == "global"))
    return inspect_settings(active_paths, cwd=workspace_path, schema_id=schema_id)


def load_settings(paths: AgentPaths | None = None, cwd: Path | str | None = None) -> Settings:
    """加载并级联合并全局与项目级配置。

    优先级：默认内置值 < 全局 settings.json < 项目级 settings.json（受限覆盖）
    """
    active_paths = paths or AgentPaths()
    merged: dict[str, Any] = {}

    # 1. 全局配置
    if active_paths.settings_path.exists():
        try:
            content = active_paths.settings_path.read_text(encoding="utf-8")
            data = json.loads(content)
            if isinstance(data, dict):
                merged = {k: v for k, v in _normalize_layer_dict(data).items() if k != "$schema"}
        except Exception:
            pass

    # 2. 项目级受控覆盖
    if cwd:
        proj_settings = active_paths.project_settings_path(Path(cwd))
        if proj_settings.exists():
            try:
                content = proj_settings.read_text(encoding="utf-8")
                data = json.loads(content)
                if isinstance(data, dict):
                    # 剥离项目级越权特权字段与 $schema
                    normalized_proj = _normalize_layer_dict(data)
                    safe_data = {
                        k: v
                        for k, v in normalized_proj.items()
                        if k != "$schema" and k not in PRIVILEGED_GLOBAL_KEYS
                    }
                    merged = _deep_merge_dict(merged, safe_data)
            except Exception:
                pass

    try:
        return Settings.model_validate(merged)
    except Exception:
        return Settings()


def save_settings(settings: Settings, target_path: Path) -> None:
    """以 0o600 权限与临时文件原子替换保存完整配置对象。"""
    _atomic_write_text(
        target_path,
        settings.model_dump_json(by_alias=True, indent=2) + "\n",
        secure_mode=True,
    )
