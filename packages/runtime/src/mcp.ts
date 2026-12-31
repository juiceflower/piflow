import fs from "node:fs";
import path from "node:path";
import type {
  AgentPaths,
  McpLayerSnapshot,
  McpServerConfig,
  McpSnapshot,
  McpTransport,
  PiflowPlugin,
  SettingsScope,
} from "@piflow/core";

export function exportMcpSchema(schemaId?: string): Record<string, unknown> {
  return {
    $schema: "http://json-schema.org/draft-07/schema#",
    ...(schemaId ? { $id: schemaId } : {}),
    title: "Piflow MCP Configuration",
    description: "Model Context Protocol server registry (~/.piflow/mcp.json & .piflow/mcp.json).",
    type: "object",
    additionalProperties: false,
    properties: {
      $schema: { type: "string", description: "Optional JSON Schema reference URL." },
      mcpServers: {
        type: "object",
        description: "Map of named MCP server configurations.",
        additionalProperties: {
          type: "object",
          additionalProperties: false,
          properties: {
            transport: {
              type: "string",
              enum: ["stdio", "sse", "http"],
              default: "stdio",
              description: "Transport protocol: local stdio process, HTTP JSON-RPC, or SSE.",
            },
            command: {
              type: "string",
              description: "Executable command for stdio transport (e.g. npx, uvx, node).",
            },
            args: {
              type: "array",
              items: { type: "string" },
              description: "CLI arguments passed to the stdio command.",
            },
            url: {
              type: "string",
              format: "uri",
              description: "Endpoint URL for http or sse MCP servers.",
            },
            env: {
              type: "object",
              additionalProperties: { type: "string" },
              description: "Optional environment variables passed to the MCP server.",
            },
            headers: {
              type: "object",
              additionalProperties: { type: "string" },
              description: "Optional HTTP headers for remote http/sse MCP servers.",
            },
            enabled: {
              type: "boolean",
              default: true,
              description: "Toggle this MCP server without deleting its entry.",
            },
            description: {
              type: "string",
              description: "Human-readable note describing what tools this server exposes.",
            },
          },
        },
      },
    },
  };
}

function validateServerEntry(name: string, raw: unknown): McpServerConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`MCP server '${name}' must be a JSON object.`);
  }
  const obj = raw as Record<string, unknown>;
  const transportRaw = obj.transport ?? (obj.url ? "http" : "stdio");
  if (transportRaw !== "stdio" && transportRaw !== "sse" && transportRaw !== "http") {
    throw new Error(`MCP server '${name}': invalid transport '${String(transportRaw)}' (expected stdio, sse, or http).`);
  }
  const transport: McpTransport = transportRaw;
  const enabled = obj.enabled === undefined ? true : Boolean(obj.enabled);

  const command = typeof obj.command === "string" && obj.command.trim() ? obj.command.trim() : undefined;
  const url = typeof obj.url === "string" && obj.url.trim() ? obj.url.trim() : undefined;

  if (transport === "stdio" && !command) {
    throw new Error(`MCP server '${name}': stdio transport requires a non-empty 'command'.`);
  }
  if ((transport === "http" || transport === "sse") && !url) {
    throw new Error(`MCP server '${name}': ${transport} transport requires a valid 'url'.`);
  }
  if (url) {
    try {
      new URL(url);
    } catch {
      throw new Error(`MCP server '${name}': invalid URL '${url}'.`);
    }
  }

  let args: string[] | undefined;
  if (obj.args !== undefined) {
    if (!Array.isArray(obj.args) || obj.args.some((a) => typeof a !== "string")) {
      throw new Error(`MCP server '${name}': 'args' must be an array of strings.`);
    }
    args = obj.args as string[];
  }

  let env: Record<string, string> | undefined;
  if (obj.env !== undefined) {
    if (!obj.env || typeof obj.env !== "object" || Array.isArray(obj.env)) {
      throw new Error(`MCP server '${name}': 'env' must be an object of string values.`);
    }
    env = Object.fromEntries(
      Object.entries(obj.env as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
    );
  }

  let headers: Record<string, string> | undefined;
  if (obj.headers !== undefined) {
    if (!obj.headers || typeof obj.headers !== "object" || Array.isArray(obj.headers)) {
      throw new Error(`MCP server '${name}': 'headers' must be an object of string values.`);
    }
    headers = Object.fromEntries(
      Object.entries(obj.headers as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
    );
  }

  const description =
    typeof obj.description === "string" && obj.description.trim() ? obj.description.trim() : undefined;

  return {
    name,
    transport,
    ...(command ? { command } : {}),
    ...(args?.length ? { args } : {}),
    ...(url ? { url } : {}),
    ...(env && Object.keys(env).length > 0 ? { env } : {}),
    ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
    enabled,
    ...(description ? { description } : {}),
  };
}

function validateMcpRoot(raw: unknown): McpServerConfig[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("mcp.json root must be a JSON object with an 'mcpServers' map.");
  }
  const root = raw as Record<string, unknown>;
  const serversObj = root.mcpServers ?? {};
  if (!serversObj || typeof serversObj !== "object" || Array.isArray(serversObj)) {
    throw new Error("'mcpServers' must be a JSON object mapping server names to configs.");
  }
  return Object.entries(serversObj as Record<string, unknown>).map(([name, cfg]) =>
    validateServerEntry(name, cfg),
  );
}

function resolveMcpPath(paths: AgentPaths, workspace: string, scope: SettingsScope): string {
  return scope === "global" ? paths.mcpConfigPath : paths.projectMcpConfigPath(workspace);
}

function atomicWrite(filePath: string, text: string): void {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const tmp = `${resolved}.tmp`;
  fs.writeFileSync(tmp, text, "utf-8");
  fs.renameSync(tmp, resolved);
}

function readMcpLayer(filePath: string, scope: SettingsScope): McpLayerSnapshot {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return {
      scope,
      path: resolved,
      exists: false,
      rawText: '{\n  "mcpServers": {}\n}\n',
      servers: [],
    };
  }

  const rawText = fs.readFileSync(resolved, "utf-8");
  if (!rawText.trim()) {
    return {
      scope,
      path: resolved,
      exists: true,
      rawText: '{\n  "mcpServers": {}\n}\n',
      servers: [],
    };
  }

  try {
    const parsedJson = JSON.parse(rawText);
    const servers = validateMcpRoot(parsedJson);
    return {
      scope,
      path: resolved,
      exists: true,
      rawText,
      servers,
    };
  } catch (err) {
    return {
      scope,
      path: resolved,
      exists: true,
      rawText,
      servers: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function inspectMcpConfig(
  paths: AgentPaths,
  workspace: string,
  schemaId?: string,
): McpSnapshot {
  const globalLayer = readMcpLayer(paths.mcpConfigPath, "global");
  const projectLayer = readMcpLayer(paths.projectMcpConfigPath(workspace), "project");

  const merged = new Map<string, McpServerConfig>();
  for (const s of globalLayer.servers) merged.set(s.name, s);
  for (const s of projectLayer.servers) merged.set(s.name, s);

  return {
    global: globalLayer,
    project: projectLayer,
    effective: [...merged.values()].sort((a, b) => a.name.localeCompare(b.name)),
    schema: exportMcpSchema(schemaId),
  };
}

function readMcpRecordForWrite(filePath: string): Record<string, Record<string, unknown>> {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, "utf-8").trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw) as { mcpServers?: Record<string, Record<string, unknown>> };
  if (!parsed || typeof parsed !== "object") return {};
  return { ...(parsed.mcpServers ?? {}) };
}

export function saveMcpServer(
  paths: AgentPaths,
  workspace: string,
  scope: SettingsScope,
  server: McpServerConfig,
  schemaId?: string,
): McpSnapshot {
  const cleanName = server.name.trim();
  if (!cleanName) throw new Error("MCP server name is required");

  const validated = validateServerEntry(cleanName, server);
  const { name: _omit, ...entryPayload } = validated;

  const filePath = resolveMcpPath(paths, workspace, scope);
  const currentServers = readMcpRecordForWrite(filePath);
  currentServers[cleanName] = entryPayload as Record<string, unknown>;
  atomicWrite(filePath, `${JSON.stringify({ mcpServers: currentServers }, null, 2)}\n`);
  return inspectMcpConfig(paths, workspace, schemaId);
}

export function deleteMcpServer(
  paths: AgentPaths,
  workspace: string,
  scope: SettingsScope,
  name: string,
  schemaId?: string,
): McpSnapshot {
  const filePath = resolveMcpPath(paths, workspace, scope);
  const currentServers = readMcpRecordForWrite(filePath);
  delete currentServers[name];
  atomicWrite(filePath, `${JSON.stringify({ mcpServers: currentServers }, null, 2)}\n`);
  return inspectMcpConfig(paths, workspace, schemaId);
}

export function saveRawMcpConfig(
  paths: AgentPaths,
  workspace: string,
  scope: SettingsScope,
  rawText: string,
  schemaId?: string,
): McpSnapshot {
  const content = rawText.trim() ? rawText : '{\n  "mcpServers": {}\n}\n';
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (err) {
    throw new Error(`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }

  validateMcpRoot(parsed);

  const filePath = resolveMcpPath(paths, workspace, scope);
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  atomicWrite(filePath, normalized);
  return inspectMcpConfig(paths, workspace, schemaId);
}

/**
 * Built-in MCP Plugin: reads configured ~/.piflow/mcp.json & .piflow/mcp.json servers,
 * surfaces active servers transparently in Prompt Assembly, and exposes `mcp_call` for
 * JSON-RPC 2.0 HTTP/SSE MCP server invocation.
 */
export function createMcpPlugin(paths: AgentPaths, workspace: string): PiflowPlugin {
  return {
    id: "piflow.mcp",
    name: "MCP Server Bridge",
    version: "0.2.0",
    description:
      "Loads Model Context Protocol servers from ~/.piflow/mcp.json and .piflow/mcp.json and exposes JSON-RPC tool invocation.",
    builtin: true,
    setup(ctx) {
      ctx.registerPromptLayer({
        id: "mcp:servers",
        layer: () => {
          const snap = inspectMcpConfig(paths, workspace);
          const active = snap.effective.filter((s) => s.enabled);
          if (active.length === 0) return null;
          const lines = ["# Configured MCP Servers"];
          for (const srv of active) {
            const target =
              srv.transport === "stdio"
                ? `${srv.command ?? ""} ${(srv.args ?? []).join(" ")}`.trim()
                : srv.url ?? "";
            lines.push(`- **${srv.name}** (${srv.transport}): ${srv.description || target}`);
          }
          return {
            id: "mcp:servers",
            kind: "tools",
            title: `MCP Servers (${active.length})`,
            description: "Enabled Model Context Protocol endpoints configured in mcp.json.",
            sourcePath: paths.projectMcpConfigPath(workspace),
            editable: false,
            content: lines.join("\n"),
            pluginId: "piflow.mcp",
          };
        },
      });

      ctx.registerTool({
        name: "mcp_call",
        description:
          "Invoke a JSON-RPC 2.0 method (e.g. tools/list or tools/call) on an enabled HTTP/SSE MCP server configured in mcp.json.",
        isParallelSafe: false,
        mutatesFiles: false,
        parameters: {
          type: "object",
          properties: {
            server: { type: "string", description: "Configured MCP server name from mcp.json" },
            method: {
              type: "string",
              description: "JSON-RPC method, e.g. 'tools/list' or 'tools/call'",
            },
            params: { type: "object", description: "Optional JSON-RPC params payload" },
          },
          required: ["server", "method"],
        },
        async execute(args, execCtx) {
          const serverName = String(args.server ?? "").trim();
          const rpcMethod = String(args.method ?? "tools/list").trim();
          const params =
            args.params && typeof args.params === "object"
              ? (args.params as Record<string, unknown>)
              : {};

          const snap = inspectMcpConfig(paths, workspace);
          const srv = snap.effective.find((s) => s.name === serverName && s.enabled);
          if (!srv) {
            return {
              ok: false,
              output: "",
              error: `Enabled MCP server '${serverName}' not found in mcp.json.`,
            };
          }

          if (srv.transport === "stdio") {
            return {
              ok: false,
              output: "",
              error: `MCP server '${serverName}' uses stdio (${srv.command}). Configure an HTTP/SSE MCP endpoint URL to invoke directly via mcp_call.`,
            };
          }

          if (!srv.url) {
            return { ok: false, output: "", error: `MCP server '${serverName}' has no URL.` };
          }

          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 10_000);
          const onAbort = () => controller.abort();
          execCtx.signal.addEventListener("abort", onAbort, { once: true });

          try {
            const resp = await fetch(srv.url, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(srv.headers ?? {}),
              },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id: Date.now(),
                method: rpcMethod,
                params,
              }),
              signal: controller.signal,
            });
            const text = await resp.text();
            if (!resp.ok) {
              return {
                ok: false,
                output: text,
                error: `MCP endpoint returned HTTP ${resp.status}`,
              };
            }
            return { ok: true, output: text };
          } catch (err) {
            return {
              ok: false,
              output: "",
              error: `MCP call failed: ${err instanceof Error ? err.message : String(err)}`,
            };
          } finally {
            clearTimeout(timer);
            execCtx.signal.removeEventListener("abort", onAbort);
          }
        },
      });
    },
  };
}
