import type {
  AgentEvent,
  McpServerConfig,
  PermissionDecision,
  RuntimeSnapshot,
  SequencedEvent,
  SettingsDiagnostic,
  SettingsScope,
  ThinkingLevel,
} from "@piflow/core/types";

const TOKEN_KEY = "piflow_harness_token";

export interface ApiErrorPayload {
  error: string;
  diagnostics?: SettingsDiagnostic[];
}

export class ApiError extends Error {
  status: number;
  payload: ApiErrorPayload;

  constructor(status: number, payload: ApiErrorPayload) {
    super(payload.error || `HTTP ${status}`);
    this.status = status;
    this.payload = payload;
  }
}

export function initTokenFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get("token")?.trim();
  if (fromUrl) {
    window.sessionStorage.setItem(TOKEN_KEY, fromUrl);
    params.delete("token");
    const qs = params.toString();
    const clean = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`;
    window.history.replaceState({}, document.title, clean);
    return fromUrl;
  }
  return window.sessionStorage.getItem(TOKEN_KEY) || "";
}

export function getToken(): string {
  return window.sessionStorage.getItem(TOKEN_KEY) || "";
}

export function saveToken(tok: string): void {
  const clean = tok.trim();
  if (clean) window.sessionStorage.setItem(TOKEN_KEY, clean);
  else window.sessionStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(init.headers);
  if (token) headers.set("X-Piflow-Token", token);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, { ...init, headers });
  const text = await res.text();
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { error: text || `HTTP ${res.status}` };
  }

  if (!res.ok) {
    const payload =
      parsed && typeof parsed === "object" && "error" in parsed
        ? (parsed as ApiErrorPayload)
        : { error: `HTTP ${res.status}` };
    throw new ApiError(res.status, payload);
  }
  return parsed as T;
}

export async function fetchSnapshot(): Promise<{ snapshot: RuntimeSnapshot; latestSeq: number }> {
  return request("/api/snapshot");
}

export async function fetchTrace(since = 0): Promise<{ events: SequencedEvent[]; latestSeq: number }> {
  return request(`/api/trace?since=${since}`);
}

export async function sendPrompt(
  text: string,
  streamingBehavior?: "steer" | "followUp",
): Promise<{ status: string }> {
  return request("/api/chat/prompt", {
    method: "POST",
    body: JSON.stringify({ text, streamingBehavior }),
  });
}

export async function abortRun(): Promise<void> {
  await request("/api/chat/abort", { method: "POST" });
}

export async function respondPermission(
  requestId: string,
  decision: PermissionDecision,
): Promise<void> {
  await request(`/api/permissions/${encodeURIComponent(requestId)}`, {
    method: "POST",
    body: JSON.stringify(decision),
  });
}

export async function createSession(title?: string): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/sessions/new", {
    method: "POST",
    body: JSON.stringify({ title }),
  });
  return res.snapshot;
}

export async function resumeSession(sessionId: string): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/sessions/resume", {
    method: "POST",
    body: JSON.stringify({ sessionId }),
  });
  return res.snapshot;
}

export async function deleteSession(sessionId: string): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>(
    `/api/sessions/${encodeURIComponent(sessionId)}`,
    { method: "DELETE" },
  );
  return res.snapshot;
}

export async function branchSession(nodeId: string): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/sessions/branch", {
    method: "POST",
    body: JSON.stringify({ nodeId }),
  });
  return res.snapshot;
}

export async function forkSession(entryId: string, title?: string): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/sessions/fork", {
    method: "POST",
    body: JSON.stringify({ entryId, title }),
  });
  return res.snapshot;
}

export async function compactSession(instructions?: string): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/sessions/compact", {
    method: "POST",
    body: JSON.stringify({ instructions }),
  });
  return res.snapshot;
}

export async function togglePromptLayer(
  layerId: string,
  enabled: boolean,
  scope: SettingsScope = "project",
): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/prompt/toggle", {
    method: "PUT",
    body: JSON.stringify({ layerId, enabled, scope }),
  });
  return res.snapshot;
}

export async function savePromptDocument(
  target:
    | "user_system"
    | "workspace_system"
    | "workspace_agents"
    | "user_memory"
    | "workspace_memory",
  content: string,
): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/prompt/file", {
    method: "PUT",
    body: JSON.stringify({ target, content }),
  });
  return res.snapshot;
}

export async function addMemoryEntry(
  scope: SettingsScope,
  category: string,
  text: string,
): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/memory/entry", {
    method: "POST",
    body: JSON.stringify({ scope, category, text }),
  });
  return res.snapshot;
}

export async function deleteMemoryEntry(
  scope: SettingsScope,
  entryId: string,
): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/memory/entry", {
    method: "DELETE",
    body: JSON.stringify({ scope, entryId }),
  });
  return res.snapshot;
}

export async function saveRawMemory(
  scope: SettingsScope,
  rawText: string,
): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/memory/raw", {
    method: "PUT",
    body: JSON.stringify({ scope, rawText }),
  });
  return res.snapshot;
}

export async function saveSkillFile(
  scope: SettingsScope,
  slug: string,
  content: string,
): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/skills/file", {
    method: "PUT",
    body: JSON.stringify({ scope, slug, content }),
  });
  return res.snapshot;
}

export async function deleteSkillFile(
  scope: SettingsScope,
  slug: string,
): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/skills/file", {
    method: "DELETE",
    body: JSON.stringify({ scope, slug }),
  });
  return res.snapshot;
}

export async function saveMcpServer(
  scope: SettingsScope,
  server: McpServerConfig,
): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/mcp/server", {
    method: "PUT",
    body: JSON.stringify({ scope, server }),
  });
  return res.snapshot;
}

export async function deleteMcpServer(
  scope: SettingsScope,
  name: string,
): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/mcp/server", {
    method: "DELETE",
    body: JSON.stringify({ scope, name }),
  });
  return res.snapshot;
}

export async function saveRawMcpConfig(
  scope: SettingsScope,
  rawText: string,
): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/mcp/raw", {
    method: "PUT",
    body: JSON.stringify({ scope, rawText }),
  });
  return res.snapshot;
}

export async function togglePlugin(pluginId: string, enabled: boolean): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>(
    `/api/plugins/${encodeURIComponent(pluginId)}/toggle`,
    {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    },
  );
  return res.snapshot;
}

export async function reloadPlugins(): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/plugins/reload", {
    method: "POST",
  });
  return res.snapshot;
}

export async function updateSettingField(
  scope: SettingsScope,
  path: string,
  value: unknown,
  unset = false,
): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/settings/field", {
    method: "PUT",
    body: JSON.stringify({ scope, path, value, unset }),
  });
  return res.snapshot;
}

export async function saveRawSettings(
  scope: SettingsScope,
  rawText: string,
): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/settings/raw", {
    method: "PUT",
    body: JSON.stringify({ scope, rawText }),
  });
  return res.snapshot;
}

export async function switchModel(
  provider: string,
  model: string,
  persist = false,
): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/models/switch", {
    method: "POST",
    body: JSON.stringify({ provider, model, persist }),
  });
  return res.snapshot;
}

export async function setThinkingLevel(
  level: ThinkingLevel,
  persist = false,
): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/thinking", {
    method: "POST",
    body: JSON.stringify({ level, persist }),
  });
  return res.snapshot;
}

export async function loginProvider(
  provider: string,
  apiKey: string,
  baseUrl?: string,
): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ provider, apiKey, baseUrl }),
  });
  return res.snapshot;
}

export async function logoutProvider(provider: string): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/auth/logout", {
    method: "POST",
    body: JSON.stringify({ provider }),
  });
  return res.snapshot;
}

export async function fetchRawAuthJson(reveal = false): Promise<{
  path: string;
  masked: boolean;
  rawText: string;
}> {
  return request(`/api/auth/raw?reveal=${reveal ? "1" : "0"}`);
}

export async function saveRawAuthJson(rawText: string): Promise<RuntimeSnapshot> {
  const res = await request<{ snapshot: RuntimeSnapshot }>("/api/auth/raw", {
    method: "PUT",
    body: JSON.stringify({ rawText }),
  });
  return res.snapshot;
}

export interface StreamHandlers {
  onStatus: (status: "connected" | "reconnecting" | "disconnected", seq?: number) => void;
  onAgentEvent: (evt: AgentEvent, seq: number) => void;
  onStateSync: (source: string, snapshot: RuntimeSnapshot, seq: number) => void;
}

export function connectEventStream(initialSeq: number, handlers: StreamHandlers): () => void {
  const token = getToken();
  if (!token) {
    handlers.onStatus("disconnected");
    return () => {};
  }

  let lastSeq = initialSeq;
  let closed = false;
  let es: EventSource | null = null;
  let retryTimer: number | null = null;

  const open = () => {
    if (closed) return;
    const qs = new URLSearchParams({ token });
    if (lastSeq > 0) qs.set("lastEventId", String(lastSeq));
    es = new EventSource(`/api/events?${qs.toString()}`);

    es.addEventListener("connected", (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent<string>).data) as { latestSeq?: number };
        if (typeof data.latestSeq === "number" && data.latestSeq > lastSeq) {
          lastSeq = data.latestSeq;
        }
      } catch {
        // ignore
      }
      handlers.onStatus("connected", lastSeq);
    });

    es.addEventListener("agent_event", (evt) => {
      const m = evt as MessageEvent<string>;
      const seq = Number(m.lastEventId) || ++lastSeq;
      lastSeq = Math.max(lastSeq, seq);
      try {
        handlers.onAgentEvent(JSON.parse(m.data) as AgentEvent, seq);
      } catch {
        // ignore malformed event
      }
    });

    es.addEventListener("state_sync", (evt) => {
      const m = evt as MessageEvent<string>;
      const seq = Number(m.lastEventId) || ++lastSeq;
      lastSeq = Math.max(lastSeq, seq);
      try {
        const payload = JSON.parse(m.data) as { source: string; snapshot: RuntimeSnapshot };
        handlers.onStateSync(payload.source, payload.snapshot, seq);
      } catch {
        // ignore malformed sync
      }
    });

    es.onerror = () => {
      es?.close();
      es = null;
      if (closed) return;
      handlers.onStatus("reconnecting", lastSeq);
      retryTimer = window.setTimeout(open, 1500);
    };
  };

  open();

  return () => {
    closed = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    es?.close();
  };
}
