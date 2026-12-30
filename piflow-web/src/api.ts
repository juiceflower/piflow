import type {
  ApiErrorData,
  BootstrapPayload,
  SettingsInspection,
  SettingsScope,
} from "./types";

const TOKEN_STORAGE_KEY = "piflow_studio_session_token";

export class ApiRequestError extends Error {
  status: number;
  data: ApiErrorData;

  constructor(status: number, data: ApiErrorData) {
    super(data.error || `HTTP ${status}`);
    this.status = status;
    this.data = data;
  }
}

export function initSessionTokenFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get("token")?.trim();
  if (fromUrl) {
    window.sessionStorage.setItem(TOKEN_STORAGE_KEY, fromUrl);
    params.delete("token");
    const nextSearch = params.toString();
    const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
    window.history.replaceState({}, document.title, cleanUrl);
    return fromUrl;
  }
  return window.sessionStorage.getItem(TOKEN_STORAGE_KEY) || "";
}

export function getSessionToken(): string {
  return window.sessionStorage.getItem(TOKEN_STORAGE_KEY) || "";
}

export function setSessionToken(token: string): void {
  const clean = token.trim();
  if (clean) {
    window.sessionStorage.setItem(TOKEN_STORAGE_KEY, clean);
  } else {
    window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getSessionToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set("X-Piflow-Token", token);
  }
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const resp = await fetch(path, { ...init, headers });
  const text = await resp.text();
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { error: text || `HTTP ${resp.status}` };
  }

  if (!resp.ok) {
    const errObj =
      parsed && typeof parsed === "object" && "error" in parsed
        ? (parsed as ApiErrorData)
        : { error: `Request failed with HTTP ${resp.status}` };
    throw new ApiRequestError(resp.status, errObj);
  }

  return parsed as T;
}

export async function fetchBootstrap(): Promise<BootstrapPayload> {
  return apiFetch<BootstrapPayload>("/api/bootstrap");
}

export async function fetchSettings(): Promise<SettingsInspection> {
  const data = await apiFetch<{ status: string; settings: SettingsInspection }>("/api/settings");
  return data.settings;
}

export async function updateSettingsField(
  scope: SettingsScope,
  path: string,
  value: unknown,
  unset = false,
): Promise<SettingsInspection> {
  const data = await apiFetch<{ status: string; settings: SettingsInspection }>("/api/settings/field", {
    method: "PUT",
    body: JSON.stringify({ scope, path, value, unset }),
  });
  return data.settings;
}

export async function saveRawSettings(
  scope: SettingsScope,
  rawText: string,
): Promise<SettingsInspection> {
  const data = await apiFetch<{ status: string; settings: SettingsInspection }>("/api/settings/raw", {
    method: "PUT",
    body: JSON.stringify({ scope, rawText }),
  });
  return data.settings;
}

export async function callRpc<T = Record<string, unknown>>(
  method: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  const resp = await apiFetch<{
    result?: T;
    error?: { code: number; message: string; data?: unknown };
  }>("/api/rpc", {
    method: "POST",
    body: JSON.stringify({ method, params }),
  });

  if (resp.error) {
    throw new ApiRequestError(400, { error: resp.error.message });
  }
  return (resp.result ?? {}) as T;
}

export interface EventStreamCallbacks {
  onStatusChange: (status: "connected" | "reconnecting" | "disconnected") => void;
  onSettingsChanged: (payload: { source: string; settings: SettingsInspection }) => void;
  onRpcEvent?: (payload: { method: string; params: Record<string, unknown> }) => void;
}

export function subscribeEvents(callbacks: EventStreamCallbacks): () => void {
  const token = getSessionToken();
  if (!token) {
    callbacks.onStatusChange("disconnected");
    return () => {};
  }

  const es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);

  es.addEventListener("connected", () => {
    callbacks.onStatusChange("connected");
  });

  es.addEventListener("settings_changed", (evt) => {
    try {
      const data = JSON.parse((evt as MessageEvent<string>).data) as {
        source: string;
        settings: SettingsInspection;
      };
      callbacks.onSettingsChanged(data);
    } catch {
      // Ignore malformed SSE payload
    }
  });

  es.addEventListener("rpc_event", (evt) => {
    if (!callbacks.onRpcEvent) return;
    try {
      const data = JSON.parse((evt as MessageEvent<string>).data) as {
        method: string;
        params: Record<string, unknown>;
      };
      callbacks.onRpcEvent(data);
    } catch {
      // Ignore malformed SSE payload
    }
  });

  es.onerror = () => {
    if (es.readyState === EventSource.CLOSED) {
      callbacks.onStatusChange("disconnected");
    } else {
      callbacks.onStatusChange("reconnecting");
    }
  };

  return () => {
    es.close();
  };
}
