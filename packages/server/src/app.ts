import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type EditablePromptTarget,
  exportSettingsSchema,
  type McpServerConfig,
  type PermissionDecision,
  type SettingsScope,
  SettingsValidationError,
  type ThinkingLevel,
} from "@piflow/core";
import { exportMcpSchema, PIFLOW_VERSION, PiflowRuntime } from "@piflow/runtime";
import { ResumableEventBus } from "./event-bus.js";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
};

export function findWebDistDir(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../web/dist"),
    path.resolve(here, "../../../packages/web/dist"),
    path.resolve(process.cwd(), "packages/web/dist"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "index.html"))) {
      return dir;
    }
  }
  return null;
}

function safeCompareToken(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf-8");
  const b = Buffer.from(expected, "utf-8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function isOriginAllowed(
  origin: string | undefined,
  hostHeader: string | undefined,
  extraOrigins: Set<string>,
): boolean {
  if (!origin) return true;
  const cleanOrigin = origin.replace(/\/$/, "");
  if (extraOrigins.has(cleanOrigin)) return true;

  try {
    const parsed = new URL(cleanOrigin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const hostname = parsed.hostname.toLowerCase();
    if (!LOOPBACK_HOSTS.has(hostname)) return false;

    if (hostHeader) {
      const hostUrl = new URL(`http://${hostHeader}`);
      if (LOOPBACK_HOSTS.has(hostUrl.hostname.toLowerCase()) && hostUrl.port === parsed.port) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function extractToken(req: IncomingMessage, url: URL): string {
  const xTok = req.headers["x-piflow-token"];
  if (typeof xTok === "string" && xTok.trim()) return xTok.trim();

  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }

  return (url.searchParams.get("token") ?? "").trim();
}

function fileFingerprint(filePath: string): string {
  try {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return "missing";
    const stat = fs.statSync(filePath);
    const hash = createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").slice(0, 16);
    return `${stat.mtimeMs}:${hash}`;
  } catch {
    return "error";
  }
}

async function readJsonBody(req: IncomingMessage, maxBytes = 2 * 1024 * 1024): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error("Request body exceeds 2MB limit");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf-8").trim();
  if (!text) return {};
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Request body must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

function missingWebHtml(tokenLen: number): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><title>Piflow Harness — Build Frontend</title>
<style>body{font-family:system-ui,sans-serif;background:#0d1117;color:#e6edf3;padding:48px;max-width:680px;margin:0 auto;line-height:1.6}code{background:#1c2330;padding:2px 6px;border-radius:4px;color:#7ee787}pre{background:#161b22;padding:16px;border-radius:8px;border:1px solid #30363d}</style>
</head><body>
<h1>Piflow Server Running (v${PIFLOW_VERSION})</h1>
<p>Backend API is active, but <code>packages/web/dist</code> has not been built yet.</p>
<pre>npm run build:web</pre>
<p>Token active (${tokenLen} chars) · Health check: <code>/api/health</code></p>
</body></html>`;
}

export interface PiflowServerOptions {
  runtime: PiflowRuntime;
  token?: string;
  allowedOrigins?: string[];
  staticDir?: string | null;
  watchIntervalMs?: number;
  ringBufferSize?: number;
}

export interface PiflowServerHandle {
  server: http.Server;
  token: string;
  eventBus: ResumableEventBus;
  listen: (host?: string, port?: number) => Promise<{ host: string; port: number; url: string }>;
  close: () => Promise<void>;
}

export function createPiflowServer(options: PiflowServerOptions): PiflowServerHandle {
  const { runtime } = options;
  const sessionToken = options.token ?? randomBytes(24).toString("base64url");
  const extraOrigins = new Set((options.allowedOrigins ?? []).map((o) => o.replace(/\/$/, "")));
  const staticDir =
    options.staticDir !== undefined ? options.staticDir : findWebDistDir();
  const eventBus = new ResumableEventBus(options.ringBufferSize ?? 500);
  const sseResponses = new Set<ServerResponse>();

  // Forward all runtime agent events into the resumable SSE bus
  const unsubRuntime = runtime.onEvent((agentEvt) => {
    eventBus.publish("agent_event", agentEvt);
  });

  // External file watcher for settings.json, SYSTEM.md, AGENTS.md, MEMORY.md, and mcp.json
  const watchedFiles = () => [
    runtime.paths.settingsPath,
    runtime.paths.projectSettingsPath(runtime.workspace),
    runtime.paths.systemPromptPath,
    runtime.paths.projectSystemPromptPath(runtime.workspace),
    runtime.paths.projectAgentsMdPath(runtime.workspace),
    runtime.paths.memoryPath,
    runtime.paths.projectMemoryPath(runtime.workspace),
    runtime.paths.mcpConfigPath,
    runtime.paths.projectMcpConfigPath(runtime.workspace),
  ];

  const computeWatchedState = () => watchedFiles().map((p) => fileFingerprint(p)).join("|");
  let lastWatchedState = computeWatchedState();

  const watchTimer = setInterval(() => {
    const nextState = computeWatchedState();
    if (nextState !== lastWatchedState) {
      lastWatchedState = nextState;
      runtime.reloadSettingsFromDisk();
      eventBus.publish("state_sync", {
        source: "external_file",
        snapshot: runtime.getSnapshot(),
      });
    }
  }, Math.max(250, options.watchIntervalMs ?? 1000));
  watchTimer.unref();

  const refreshWatchedState = () => {
    lastWatchedState = computeWatchedState();
  };

  function applyCors(req: IncomingMessage, res: ServerResponse): void {
    const origin = req.headers.origin;
    if (origin && extraOrigins.has(origin.replace(/\/$/, ""))) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Piflow-Token, Authorization, Last-Event-ID");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    }
  }

  function sendJson(
    req: IncomingMessage,
    res: ServerResponse,
    status: number,
    payload: unknown,
    contentType = "application/json; charset=utf-8",
  ): void {
    applyCors(req, res);
    res.writeHead(status, { "Content-Type": contentType });
    res.end(JSON.stringify(payload));
  }

  function guardApi(req: IncomingMessage, res: ServerResponse, url: URL): boolean {
    if (!isOriginAllowed(req.headers.origin, req.headers.host, extraOrigins)) {
      sendJson(req, res, 403, { error: "Origin not allowed" });
      return false;
    }
    const provided = extractToken(req, url);
    if (!provided || !safeCompareToken(provided, sessionToken)) {
      sendJson(req, res, 401, { error: "Unauthorized: missing or invalid Piflow session token" });
      return false;
    }
    return true;
  }

  const server = http.createServer(async (req, res) => {
    const host = req.headers.host ?? "127.0.0.1";
    const url = new URL(req.url ?? "/", `http://${host}`);
    const pathname = url.pathname;
    const method = (req.method ?? "GET").toUpperCase();

    if (method === "OPTIONS" && pathname.startsWith("/api/")) {
      if (!isOriginAllowed(req.headers.origin, req.headers.host, extraOrigins)) {
        sendJson(req, res, 403, { error: "Origin not allowed" });
        return;
      }
      applyCors(req, res);
      res.writeHead(204);
      res.end();
      return;
    }

    // Public minimal health endpoint
    if (method === "GET" && pathname === "/api/health") {
      sendJson(req, res, 200, { status: "ok", version: PIFLOW_VERSION });
      return;
    }

    // Protected API routes
    if (pathname.startsWith("/api/")) {
      if (!guardApi(req, res, url)) return;

      const schemaUrl = `${url.origin}/api/schema/settings.json`;
      const mcpSchemaUrl = `${url.origin}/api/schema/mcp.json`;
      const getSnap = () => runtime.getSnapshot(schemaUrl, mcpSchemaUrl);

      try {
        if (method === "GET" && pathname === "/api/schema/settings.json") {
          sendJson(
            req,
            res,
            200,
            exportSettingsSchema(schemaUrl),
            "application/schema+json; charset=utf-8",
          );
          return;
        }

        if (method === "GET" && pathname === "/api/schema/mcp.json") {
          sendJson(
            req,
            res,
            200,
            exportMcpSchema(mcpSchemaUrl),
            "application/schema+json; charset=utf-8",
          );
          return;
        }

        if (method === "GET" && pathname === "/api/snapshot") {
          sendJson(req, res, 200, {
            status: "ok",
            latestSeq: eventBus.latestSeq,
            snapshot: getSnap(),
          });
          return;
        }

        if (method === "GET" && pathname === "/api/trace") {
          const sinceParam = Number(url.searchParams.get("since") ?? "0");
          const events = eventBus.replaySince(Number.isFinite(sinceParam) ? sinceParam : 0);
          sendJson(req, res, 200, {
            status: "ok",
            latestSeq: eventBus.latestSeq,
            events,
          });
          return;
        }

        // ── SSE with Ring Buffer & Last-Event-ID Replay ──
        if (method === "GET" && pathname === "/api/events") {
          applyCors(req, res);
          res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
            "X-Accel-Buffering": "no",
          });

          const lastIdRaw =
            (typeof req.headers["last-event-id"] === "string" ? req.headers["last-event-id"] : "") ||
            url.searchParams.get("lastEventId") ||
            "";
          const lastSeq = lastIdRaw.trim() ? Number(lastIdRaw.trim()) : NaN;

          const writeFrame = (id: number | null, eventName: string, data: unknown) => {
            if (res.writableEnded) return;
            const idLine = id !== null ? `id: ${id}\n` : "";
            res.write(`${idLine}event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
          };

          writeFrame(null, "connected", {
            status: "connected",
            workspace: runtime.workspace,
            latestSeq: eventBus.latestSeq,
            replayed: Number.isFinite(lastSeq),
          });

          // Replay missed events cleanly on reconnect
          if (Number.isFinite(lastSeq)) {
            for (const missed of eventBus.replaySince(lastSeq)) {
              writeFrame(missed.seq, missed.event, missed.data);
            }
          }

          const unsub = eventBus.subscribe((evt) => {
            writeFrame(evt.seq, evt.event, evt.data);
          });

          const keepalive = setInterval(() => {
            if (!res.writableEnded) res.write(": keepalive\n\n");
          }, 15_000);
          keepalive.unref();

          sseResponses.add(res);
          req.on("close", () => {
            clearInterval(keepalive);
            unsub();
            sseResponses.delete(res);
          });
          return;
        }

        // ── Chat Execution, Steer, Follow-up, Abort ──
        if (method === "POST" && pathname === "/api/chat/prompt") {
          const body = await readJsonBody(req);
          const text = typeof body.text === "string" ? body.text : "";
          const behavior =
            body.streamingBehavior === "steer" || body.streamingBehavior === "followUp"
              ? body.streamingBehavior
              : undefined;
          if (!text.trim()) {
            sendJson(req, res, 400, { error: "Missing non-empty 'text' field" });
            return;
          }
          const result = runtime.startPromptInBackground(text, behavior);
          sendJson(req, res, 200, { ...result, latestSeq: eventBus.latestSeq });
          return;
        }

        if (method === "POST" && pathname === "/api/chat/abort") {
          runtime.abort();
          sendJson(req, res, 200, { status: "ok" });
          return;
        }

        // ── Async HITL Permission Resolution ──
        const permMatch = /^\/api\/permissions\/([^/]+)$/.exec(pathname);
        if (method === "POST" && permMatch) {
          const requestId = decodeURIComponent(permMatch[1]);
          const body = await readJsonBody(req);
          const action = body.action;
          if (action !== "allow_once" && action !== "allow_session" && action !== "deny") {
            sendJson(req, res, 400, { error: "Invalid decision action" });
            return;
          }
          const decision: PermissionDecision = {
            action,
            ...(typeof body.feedback === "string" && body.feedback.trim()
              ? { feedback: body.feedback.trim() }
              : {}),
          };
          const resolved = runtime.resolvePermission(requestId, decision);
          if (!resolved) {
            sendJson(req, res, 404, { error: `Pending approval '${requestId}' not found` });
            return;
          }
          sendJson(req, res, 200, { status: "ok", requestId, decision });
          return;
        }

        // ── Session DAG Routes ──
        if (method === "POST" && pathname === "/api/sessions/new") {
          const body = await readJsonBody(req);
          runtime.createNewSession(typeof body.title === "string" ? body.title : undefined);
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "session", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        if (method === "POST" && pathname === "/api/sessions/resume") {
          const body = await readJsonBody(req);
          const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
          if (!sessionId) {
            sendJson(req, res, 400, { error: "Missing 'sessionId'" });
            return;
          }
          runtime.resumeSession(sessionId);
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "session", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        const delSessMatch = /^\/api\/sessions\/([^/]+)$/.exec(pathname);
        if (method === "DELETE" && delSessMatch) {
          const sessionId = decodeURIComponent(delSessMatch[1]);
          runtime.deleteSession(sessionId);
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "session", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        if (method === "POST" && pathname === "/api/sessions/branch") {
          const body = await readJsonBody(req);
          const nodeId = typeof body.nodeId === "string" ? body.nodeId : "";
          if (!nodeId) {
            sendJson(req, res, 400, { error: "Missing 'nodeId'" });
            return;
          }
          runtime.branchSession(nodeId);
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "session", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        if (method === "POST" && pathname === "/api/sessions/fork") {
          const body = await readJsonBody(req);
          const entryId = typeof body.entryId === "string" ? body.entryId : "";
          if (!entryId) {
            sendJson(req, res, 400, { error: "Missing 'entryId'" });
            return;
          }
          runtime.forkSession(entryId, typeof body.title === "string" ? body.title : undefined);
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "session", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        if (method === "POST" && pathname === "/api/sessions/compact") {
          const body = await readJsonBody(req);
          const compacted = await runtime.compactSession(
            typeof body.instructions === "string" ? body.instructions : undefined,
          );
          const snapshot = getSnap();
          sendJson(req, res, 200, { status: "ok", compacted, snapshot });
          return;
        }

        // ── Prompt Inspector Routes ──
        if (method === "PUT" && pathname === "/api/prompt/toggle") {
          const body = await readJsonBody(req);
          const layerId = typeof body.layerId === "string" ? body.layerId : "";
          const enabled = Boolean(body.enabled);
          const scope: SettingsScope = body.scope === "global" ? "global" : "project";
          if (!layerId) {
            sendJson(req, res, 400, { error: "Missing 'layerId'" });
            return;
          }
          runtime.togglePromptLayer(layerId, enabled, scope);
          refreshWatchedState();
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "prompt", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        if (method === "PUT" && pathname === "/api/prompt/file") {
          const body = await readJsonBody(req);
          const target = body.target;
          const content = typeof body.content === "string" ? body.content : "";
          if (
            target !== "user_system" &&
            target !== "workspace_system" &&
            target !== "workspace_agents" &&
            target !== "user_memory" &&
            target !== "workspace_memory"
          ) {
            sendJson(req, res, 400, { error: "Invalid prompt file target" });
            return;
          }
          const savedPath = runtime.savePromptDocument(target as EditablePromptTarget, content);
          refreshWatchedState();
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "prompt", snapshot });
          sendJson(req, res, 200, { status: "ok", savedPath, snapshot });
          return;
        }

        // ── Memory (MEMORY.md) Routes ──
        if (method === "POST" && pathname === "/api/memory/entry") {
          const body = await readJsonBody(req);
          const scope: SettingsScope = body.scope === "global" ? "global" : "project";
          const category = typeof body.category === "string" ? body.category : "General";
          const text = typeof body.text === "string" ? body.text : "";
          runtime.addMemoryEntry(scope, category, text);
          refreshWatchedState();
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "memory", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        if (method === "DELETE" && pathname === "/api/memory/entry") {
          const body = await readJsonBody(req);
          const scope: SettingsScope = body.scope === "global" ? "global" : "project";
          const entryId = typeof body.entryId === "string" ? body.entryId : "";
          runtime.deleteMemoryEntry(scope, entryId);
          refreshWatchedState();
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "memory", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        if (method === "PUT" && pathname === "/api/memory/raw") {
          const body = await readJsonBody(req);
          const scope: SettingsScope = body.scope === "global" ? "global" : "project";
          const rawText = typeof body.rawText === "string" ? body.rawText : "";
          runtime.saveRawMemory(scope, rawText);
          refreshWatchedState();
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "memory", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        // ── Skills (SKILL.md) Routes ──
        if (method === "PUT" && pathname === "/api/skills/file") {
          const body = await readJsonBody(req);
          const scope: SettingsScope = body.scope === "global" ? "global" : "project";
          const slug = typeof body.slug === "string" ? body.slug : "";
          const content = typeof body.content === "string" ? body.content : "";
          const record = await runtime.saveSkill(scope, slug, content);
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "skills", snapshot });
          sendJson(req, res, 200, { status: "ok", skill: record, snapshot });
          return;
        }

        if (method === "DELETE" && pathname === "/api/skills/file") {
          const body = await readJsonBody(req);
          const scope: SettingsScope = body.scope === "global" ? "global" : "project";
          const slug = typeof body.slug === "string" ? body.slug : "";
          await runtime.deleteSkill(scope, slug);
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "skills", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        // ── MCP (mcp.json) Routes ──
        if (method === "PUT" && pathname === "/api/mcp/server") {
          const body = await readJsonBody(req);
          const scope: SettingsScope = body.scope === "global" ? "global" : "project";
          const serverCfg = body.server as McpServerConfig | undefined;
          if (!serverCfg || typeof serverCfg !== "object") {
            sendJson(req, res, 400, { error: "Missing 'server' configuration" });
            return;
          }
          runtime.saveMcpServer(scope, serverCfg, mcpSchemaUrl);
          refreshWatchedState();
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "mcp", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        if (method === "DELETE" && pathname === "/api/mcp/server") {
          const body = await readJsonBody(req);
          const scope: SettingsScope = body.scope === "global" ? "global" : "project";
          const name = typeof body.name === "string" ? body.name : "";
          runtime.deleteMcpServer(scope, name, mcpSchemaUrl);
          refreshWatchedState();
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "mcp", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        if (method === "PUT" && pathname === "/api/mcp/raw") {
          const body = await readJsonBody(req);
          const scope: SettingsScope = body.scope === "global" ? "global" : "project";
          const rawText = typeof body.rawText === "string" ? body.rawText : "";
          runtime.saveRawMcpConfig(scope, rawText, mcpSchemaUrl);
          refreshWatchedState();
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "mcp", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        // ── Plugins & Hook Pipeline Routes ──
        const pluginToggleMatch = /^\/api\/plugins\/([^/]+)\/toggle$/.exec(pathname);
        if (method === "PUT" && pluginToggleMatch) {
          const pluginId = decodeURIComponent(pluginToggleMatch[1]);
          const body = await readJsonBody(req);
          await runtime.togglePlugin(pluginId, Boolean(body.enabled));
          refreshWatchedState();
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "plugins", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        if (method === "POST" && pathname === "/api/plugins/reload") {
          await runtime.reloadAllPlugins();
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "plugins", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        // ── Dual-Mode Layered Settings Routes ──
        if (method === "PUT" && pathname === "/api/settings/field") {
          const body = await readJsonBody(req);
          const scope: SettingsScope = body.scope === "project" ? "project" : "global";
          const fieldPath = typeof body.path === "string" ? body.path : "";
          if (!fieldPath) {
            sendJson(req, res, 400, { error: "Missing 'path'" });
            return;
          }
          const settingsSnap = runtime.updateSetting({
            scope,
            fieldPath,
            value: body.value,
            unset: Boolean(body.unset),
            schemaId: schemaUrl,
          });
          refreshWatchedState();
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "settings_ui", snapshot });
          sendJson(req, res, 200, { status: "ok", settings: settingsSnap, snapshot });
          return;
        }

        if (method === "PUT" && pathname === "/api/settings/raw") {
          const body = await readJsonBody(req);
          const scope: SettingsScope = body.scope === "project" ? "project" : "global";
          const rawText = typeof body.rawText === "string" ? body.rawText : null;
          if (rawText === null) {
            sendJson(req, res, 400, { error: "Missing 'rawText'" });
            return;
          }
          const settingsSnap = runtime.saveRawSettings({
            scope,
            rawText,
            schemaId: schemaUrl,
          });
          refreshWatchedState();
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "settings_raw", snapshot });
          sendJson(req, res, 200, { status: "ok", settings: settingsSnap, snapshot });
          return;
        }

        // ── Model, Thinking, and Auth Routes ──
        if (method === "POST" && pathname === "/api/models/switch") {
          const body = await readJsonBody(req);
          const provider = typeof body.provider === "string" ? body.provider : "";
          const model = typeof body.model === "string" ? body.model : "";
          if (!provider || !model) {
            sendJson(req, res, 400, { error: "Missing 'provider' or 'model'" });
            return;
          }
          runtime.switchModel(provider, model, Boolean(body.persist));
          refreshWatchedState();
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "model", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        if (method === "POST" && pathname === "/api/thinking") {
          const body = await readJsonBody(req);
          const level = body.level as ThinkingLevel;
          runtime.setThinkingLevel(level, Boolean(body.persist));
          refreshWatchedState();
          const snapshot = getSnap();
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        if (method === "POST" && pathname === "/api/auth/login") {
          const body = await readJsonBody(req);
          const provider = typeof body.provider === "string" ? body.provider : "";
          const apiKey = typeof body.apiKey === "string" ? body.apiKey : "";
          const baseUrl = typeof body.baseUrl === "string" ? body.baseUrl : undefined;
          if (!provider || !apiKey) {
            sendJson(req, res, 400, { error: "Missing 'provider' or 'apiKey'" });
            return;
          }
          runtime.loginProvider(provider, apiKey, baseUrl);
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "auth", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        if (method === "POST" && pathname === "/api/auth/logout") {
          const body = await readJsonBody(req);
          const provider = typeof body.provider === "string" ? body.provider : "";
          if (!provider) {
            sendJson(req, res, 400, { error: "Missing 'provider'" });
            return;
          }
          runtime.logoutProvider(provider);
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "auth", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        if (method === "GET" && pathname === "/api/auth/raw") {
          const reveal = url.searchParams.get("reveal") === "1";
          sendJson(req, res, 200, {
            status: "ok",
            path: runtime.paths.authPath,
            masked: !reveal,
            rawText: runtime.readRawAuthJson(!reveal),
          });
          return;
        }

        if (method === "PUT" && pathname === "/api/auth/raw") {
          const body = await readJsonBody(req);
          const rawText = typeof body.rawText === "string" ? body.rawText : "";
          runtime.saveRawAuthJson(rawText);
          const snapshot = getSnap();
          eventBus.publish("state_sync", { source: "auth", snapshot });
          sendJson(req, res, 200, { status: "ok", snapshot });
          return;
        }

        sendJson(req, res, 404, { error: `Unknown API route: ${method} ${pathname}` });
      } catch (err) {
        if (err instanceof SettingsValidationError) {
          sendJson(req, res, 422, {
            error: err.message,
            diagnostics: err.diagnostics,
          });
          return;
        }
        sendJson(req, res, 400, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    // Static frontend SPA hosting
    if (method !== "GET") {
      res.writeHead(405);
      res.end();
      return;
    }

    if (!staticDir || !fs.existsSync(staticDir)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(missingWebHtml(sessionToken.length));
      return;
    }

    const relPath = pathname.replace(/^\/+/, "");
    const resolvedStatic = path.resolve(staticDir);
    if (relPath) {
      const candidate = path.resolve(resolvedStatic, relPath);
      if (candidate.startsWith(resolvedStatic) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        const ext = path.extname(candidate).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream" });
        fs.createReadStream(candidate).pipe(res);
        return;
      }
    }

    const indexPath = path.join(resolvedStatic, "index.html");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    fs.createReadStream(indexPath).pipe(res);
  });

  return {
    server,
    token: sessionToken,
    eventBus,
    listen(host = "127.0.0.1", port = 8765) {
      if (!LOOPBACK_HOSTS.has(host)) {
        return Promise.reject(
          new Error(`Refusing to bind non-loopback host '${host}'. Use 127.0.0.1 or localhost.`),
        );
      }
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.off("error", reject);
          const addr = server.address();
          const boundPort = typeof addr === "object" && addr ? addr.port : port;
          resolve({
            host,
            port: boundPort,
            url: `http://${host}:${boundPort}/?token=${sessionToken}`,
          });
        });
      });
    },
    async close() {
      clearInterval(watchTimer);
      unsubRuntime();
      for (const sseRes of sseResponses) {
        sseRes.end();
      }
      sseResponses.clear();
      await runtime.dispose();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
