"""piflow.coding 公共 API（产品层：文件工具 + MCP + 业务装配）。"""

from piflow.coding.agent import CodingAgent
from piflow.coding.file_reference import FileReferenceParser
from piflow.coding.macro import MacroEngine
from piflow.coding.mcp import MCPClientManager, MCPConnection, MCPServerConfig
from piflow.coding.mutation_queue import FileMutationQueue
from piflow.coding.paths import AgentPaths
from piflow.coding.permissions import PermissionGate, PermissionMode, PermissionRequest
from piflow.coding.prompt import build_default_coding_prompt
from piflow.coding.settings import (
    CompactionSettings,
    Settings,
    SettingsDiagnostic,
    SettingsValidationError,
    export_settings_schema,
    inspect_settings,
    load_settings,
    save_raw_settings_layer,
    save_settings,
    update_settings_field,
)
from piflow.coding.tools import (
    EditBlock,
    build_coding_tools,
    make_bash_tool,
    make_edit_tool,
    make_find_tool,
    make_grep_tool,
    make_ls_tool,
    make_read_tool,
    make_write_tool,
    resolve_path,
)

__all__ = [
    "AgentPaths",
    "CodingAgent",
    "CompactionSettings",
    "FileReferenceParser",
    "MacroEngine",
    "Settings",
    "SettingsDiagnostic",
    "SettingsValidationError",
    "export_settings_schema",
    "inspect_settings",
    "load_settings",
    "save_raw_settings_layer",
    "save_settings",
    "update_settings_field",
    "build_coding_tools",
    "build_default_coding_prompt",
    "FileMutationQueue",
    "resolve_path",
    "EditBlock",
    "make_read_tool",
    "make_write_tool",
    "make_edit_tool",
    "make_bash_tool",
    "make_grep_tool",
    "make_find_tool",
    "make_ls_tool",
    "MCPServerConfig",
    "MCPConnection",
    "MCPClientManager",
    "PermissionGate",
    "PermissionRequest",
    "PermissionMode",
]
