import { useCallback, useEffect, useState } from "react";
import {
  Blocks,
  GitBranch,
  KeyRound,
  Layers,
  Moon,
  Radio,
  RefreshCw,
  Settings as SettingsIcon,
  ShieldCheck,
  Sun,
} from "lucide-react";
import {
  ApiRequestError,
  fetchBootstrap,
  initSessionTokenFromUrl,
  setSessionToken,
  subscribeEvents,
  updateSettingsField,
} from "./api";
import { ResourcesPanel } from "./components/ResourcesPanel";
import { SessionsPanel } from "./components/SessionsPanel";
import { SettingsStudio } from "./components/SettingsStudio";
import type { BootstrapPayload, SettingsInspection } from "./types";

type ActiveTab = "settings" | "sessions" | "resources";

interface ToastItem {
  id: number;
  message: string;
  kind: "success" | "error" | "info";
}

export function App() {
  const [token, setToken] = useState<string>(() => initSessionTokenFromUrl());
  const [tokenInput, setTokenInput] = useState("");
  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>("settings");
  const [sseStatus, setSseStatus] = useState<"connected" | "reconnecting" | "disconnected">(
    "disconnected",
  );
  const [externalNotice, setExternalNotice] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((message: string, kind: "success" | "error" | "info" = "info") => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const loadBootstrap = useCallback(async () => {
    setLoading(true);
    setAuthError(null);
    try {
      const data = await fetchBootstrap();
      setBootstrap(data);
    } catch (err) {
      if (err instanceof ApiRequestError && (err.status === 401 || err.status === 403)) {
        setAuthError(err.message);
      } else {
        setAuthError(`Cannot reach Piflow local server: ${String(err)}`);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      setAuthError("Missing session token. Open the URL printed by `piflow ui` or paste your token below.");
      return;
    }
    void loadBootstrap();
  }, [token, loadBootstrap]);

  // Live SSE subscription for external disk changes and runtime events
  useEffect(() => {
    if (!token || !bootstrap) return;
    return subscribeEvents({
      onStatusChange: (status) => setSseStatus(status),
      onSettingsChanged: ({ source, settings }) => {
        setBootstrap((prev) => (prev ? { ...prev, settings } : prev));
        if (source === "external") {
          setExternalNotice("Detected external change to settings.json on disk — synced live.");
        }
      },
    });
  }, [token, Boolean(bootstrap)]);

  const effectiveTheme: "dark" | "light" =
    bootstrap?.settings.effective.theme === "light" ? "light" : "dark";

  useEffect(() => {
    document.documentElement.dataset.theme = effectiveTheme;
  }, [effectiveTheme]);

  function handleInspectionChange(next: SettingsInspection) {
    setBootstrap((prev) => (prev ? { ...prev, settings: next } : prev));
  }

  async function handleQuickToggleTheme() {
    if (!bootstrap) return;
    const nextTheme = effectiveTheme === "dark" ? "light" : "dark";
    try {
      const next = await updateSettingsField("global", "theme", nextTheme);
      handleInspectionChange(next);
      pushToast(`Theme switched to ${nextTheme}`, "success");
    } catch (err) {
      pushToast(String(err), "error");
    }
  }

  if (authError || !bootstrap) {
    return (
      <div className="auth-gate" data-theme="dark">
        <div className="auth-card">
          <div className="auth-brand">
            <Layers size={24} />
            <h1>Piflow Studio</h1>
          </div>
          {loading ? (
            <p className="auth-desc">Connecting to local Piflow kernel...</p>
          ) : (
            <>
              <p className="auth-desc">{authError}</p>
              <form
                className="auth-token-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!tokenInput.trim()) return;
                  setSessionToken(tokenInput.trim());
                  setToken(tokenInput.trim());
                  setTokenInput("");
                }}
              >
                <div className="input-inline">
                  <KeyRound size={15} />
                  <input
                    type="password"
                    className="input-text"
                    placeholder="Paste Piflow session token..."
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                  />
                  <button type="submit" className="btn btn-primary">
                    Connect
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    );
  }

  const effective = bootstrap.settings.effective;

  return (
    <div className="workbench" data-theme={effectiveTheme}>
      {/* Top Titlebar */}
      <header className="titlebar">
        <div className="titlebar-left">
          <span className="brand-mark">
            <Layers size={16} />
            <strong>Piflow Studio</strong>
          </span>
          <span className="version-tag">v{bootstrap.version}</span>
          <span className="titlebar-sep">/</span>
          <span className="workspace-pill" title={bootstrap.workspace}>
            {bootstrap.workspaceName}
          </span>
        </div>

        <div className="titlebar-right">
          <span className={`live-pill status-${sseStatus}`}>
            <Radio size={12} />
            {sseStatus === "connected"
              ? "Live Sync"
              : sseStatus === "reconnecting"
                ? "Reconnecting..."
                : "Offline"}
          </span>

          <button
            type="button"
            className="icon-btn"
            title="Refresh workspace state"
            onClick={() => void loadBootstrap()}
          >
            <RefreshCw size={14} />
          </button>

          <button
            type="button"
            className="icon-btn"
            title={`Switch to ${effectiveTheme === "dark" ? "light" : "dark"} theme`}
            onClick={() => void handleQuickToggleTheme()}
          >
            {effectiveTheme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        </div>
      </header>

      {/* Main Workbench Area */}
      <div className="workbench-main">
        {/* Left VS Code Activity Bar */}
        <nav className="activity-bar" aria-label="Workbench Views">
          <button
            type="button"
            className={`activity-btn ${activeTab === "settings" ? "active" : ""}`}
            onClick={() => setActiveTab("settings")}
            title="Settings Studio (Form ⇄ Raw JSON)"
          >
            <SettingsIcon size={20} />
            <span>Settings</span>
          </button>

          <button
            type="button"
            className={`activity-btn ${activeTab === "sessions" ? "active" : ""}`}
            onClick={() => setActiveTab("sessions")}
            title="Sessions & DAG Tree"
          >
            <GitBranch size={20} />
            <span>Sessions</span>
          </button>

          <button
            type="button"
            className={`activity-btn ${activeTab === "resources" ? "active" : ""}`}
            onClick={() => setActiveTab("resources")}
            title="Models, Auth & Resources"
          >
            <Blocks size={20} />
            <span>Resources</span>
          </button>
        </nav>

        {/* Active View Surface */}
        <main className="workbench-content">
          {activeTab === "settings" && (
            <SettingsStudio
              inspection={bootstrap.settings}
              theme={effectiveTheme}
              externalUpdateNotice={externalNotice}
              onClearExternalNotice={() => setExternalNotice(null)}
              onInspectionChange={handleInspectionChange}
              onToast={pushToast}
            />
          )}

          {activeTab === "sessions" && (
            <SessionsPanel
              runtime={bootstrap.runtime}
              sessions={bootstrap.sessions}
              onRefreshBootstrap={loadBootstrap}
              onToast={pushToast}
            />
          )}

          {activeTab === "resources" && (
            <ResourcesPanel
              bootstrap={bootstrap}
              onRefreshBootstrap={loadBootstrap}
              onToast={pushToast}
            />
          )}
        </main>
      </div>

      {/* Bottom VS Code Status Bar */}
      <footer className="statusbar">
        <div className="status-left">
          <span className="status-item status-accent">
            <ShieldCheck size={13} /> {String(effective.defaultPermissionMode || "review")}
          </span>
          <span className="status-item">
            Model: <b>{String(effective.defaultProvider || "openai")}/{String(effective.defaultModel || "")}</b>
          </span>
          <span className="status-item">
            Thinking: <b>{String(effective.defaultThinkingLevel || "off")}</b>
          </span>
        </div>

        <div className="status-right">
          <span className="status-item">
            Session: <code>{bootstrap.runtime.sessionId.slice(0, 10) || "none"}</code>
          </span>
          <span className="status-item">JSON Schema v2020-12</span>
        </div>
      </footer>

      {/* Toast Stack */}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.kind}`}>
            {toast.message}
          </div>
        ))}
      </div>
    </div>
  );
}
