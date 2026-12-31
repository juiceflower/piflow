import { useCallback, useEffect, useRef, useState } from "react";
import { KeyRound, Layers, PanelLeftOpen } from "lucide-react";
import type {
  AgentEvent,
  PermissionRequestPayload,
  RuntimeSnapshot,
  SequencedEvent,
  UiLanguage,
} from "@piflow/core/types";
import {
  ApiError,
  connectEventStream,
  fetchSnapshot,
  initTokenFromUrl,
  saveToken,
  updateSettingField,
} from "./api";
import { AppSidebar } from "./components/AppSidebar";
import { ContextView } from "./components/ContextView";
import { ExtensionsView } from "./components/ExtensionsView";
import { HarnessChat, type StreamingDraft } from "./components/HarnessChat";
import { ModelsAuthView } from "./components/ModelsAuthView";
import { PromptInspector } from "./components/PromptInspector";
import { SettingsStudio } from "./components/SettingsStudio";
import { TraceView } from "./components/TraceView";
import { getMessages } from "./i18n";
import { useAppRouter } from "./router";

interface Toast {
  id: number;
  message: string;
  kind: "success" | "error" | "info";
}

const SIDEBAR_WIDTH_KEY = "piflow_sidebar_width";
const DEFAULT_SIDEBAR_WIDTH = 276;
const MIN_SIDEBAR_WIDTH = 220;
const MAX_SIDEBAR_WIDTH = 480;

export function App() {
  const { route, navigate } = useAppRouter();
  const [token, setToken] = useState<string>(() => initTokenFromUrl());
  const [tokenInput, setTokenInput] = useState("");
  const [snapshot, setSnapshot] = useState<RuntimeSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [authErr, setAuthErr] = useState<string | null>(null);

  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = Number(window.localStorage.getItem(SIDEBAR_WIDTH_KEY));
    if (Number.isFinite(saved) && saved >= MIN_SIDEBAR_WIDTH && saved <= MAX_SIDEBAR_WIDTH) {
      return saved;
    }
    return DEFAULT_SIDEBAR_WIDTH;
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [isResizing, setIsResizing] = useState(false);

  const [sseStatus, setSseStatus] = useState<"connected" | "reconnecting" | "disconnected">(
    "disconnected",
  );
  const [latestSeq, setLatestSeq] = useState(0);
  const [liveTrace, setLiveTrace] = useState<SequencedEvent[]>([]);
  const [streaming, setStreaming] = useState<StreamingDraft | null>(null);
  const [pendingApprovals, setPendingApprovals] = useState<PermissionRequestPayload[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seqRef = useRef(0);

  const language: UiLanguage = snapshot?.settings.effective.language === "en" ? "en" : "zh-CN";
  const theme: "light" | "dark" = snapshot?.settings.effective.theme === "dark" ? "dark" : "light";
  const t = getMessages(language);
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = language;
  }, [theme, language]);

  // Smooth horizontal drag resize for Left Sidebar
  useEffect(() => {
    if (!isResizing) return;

    const onMove = (e: MouseEvent) => {
      const clamped = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, e.clientX));
      setSidebarWidth(clamped);
    };

    const onUp = () => {
      setIsResizing(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);

    return () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [isResizing]);

  useEffect(() => {
    window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
  }, [sidebarWidth]);

  const pushToast = useCallback((message: string, kind: "success" | "error" | "info" = "info") => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3400);
  }, []);

  const refreshSnapshot = useCallback(async () => {
    try {
      const res = await fetchSnapshot();
      setSnapshot(res.snapshot);
      setPendingApprovals(res.snapshot.pendingApprovals);
      seqRef.current = Math.max(seqRef.current, res.latestSeq);
      setLatestSeq(seqRef.current);
      setAuthErr(null);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setAuthErr(err.message);
      } else {
        setAuthErr(`Cannot reach Piflow local server: ${String(err)}`);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      setAuthErr(tRef.current.missingTokenHint);
      return;
    }
    void refreshSnapshot();
  }, [token, refreshSnapshot]);

  const handleAgentEvent = useCallback(
    (evt: AgentEvent) => {
      switch (evt.type) {
        case "agent_start":
          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  isRunning: true,
                  messages: evt.userInput
                    ? [...prev.messages, { role: "user", content: evt.userInput }]
                    : prev.messages,
                }
              : prev,
          );
          break;
        case "message_start":
          setStreaming({
            messageId: evt.messageId,
            content: "",
            thinking: "",
            activeTools: [],
          });
          break;
        case "message_delta":
          setStreaming((prev) =>
            prev
              ? { ...prev, content: prev.content + evt.delta }
              : { messageId: evt.messageId, content: evt.delta, thinking: "", activeTools: [] },
          );
          break;
        case "thinking_delta":
          setStreaming((prev) =>
            prev
              ? { ...prev, thinking: prev.thinking + evt.delta }
              : { messageId: evt.messageId, content: "", thinking: evt.delta, activeTools: [] },
          );
          break;
        case "tool_start":
          setStreaming((prev) => {
            const base = prev ?? { messageId: "live", content: "", thinking: "", activeTools: [] };
            return {
              ...base,
              activeTools: [
                ...base.activeTools,
                {
                  toolCallId: evt.toolCallId,
                  toolName: evt.toolName,
                  args: evt.args,
                  parallel: evt.parallel,
                },
              ],
            };
          });
          break;
        case "tool_end":
          setStreaming((prev) =>
            prev
              ? {
                  ...prev,
                  activeTools: prev.activeTools.map((item) =>
                    item.toolCallId === evt.toolCallId
                      ? { ...item, done: true, durationMs: evt.durationMs, result: evt.result }
                      : item,
                  ),
                }
              : prev,
          );
          break;
        case "message_end":
          setStreaming(null);
          void refreshSnapshot();
          break;
        case "permission_request":
          setPendingApprovals((prev) =>
            prev.some((p) => p.requestId === evt.request.requestId)
              ? prev
              : [...prev, evt.request],
          );
          navigate("chat");
          pushToast(`${tRef.current.approvalRequired} ${evt.request.toolName}`, "info");
          break;
        case "permission_resolved":
          setPendingApprovals((prev) => prev.filter((p) => p.requestId !== evt.requestId));
          break;
        case "context_compacted":
          pushToast(
            `${tRef.current.toastCompacted} (${evt.tokensBefore} → ${evt.tokensAfter} tok)`,
            "info",
          );
          void refreshSnapshot();
          break;
        case "retry_scheduled":
          pushToast(`Retry ${evt.attempt}/${evt.maxAttempts} (${evt.delayMs}ms)...`, "info");
          break;
        case "error":
          pushToast(evt.message, "error");
          break;
        case "agent_end":
          setStreaming(null);
          void refreshSnapshot();
          break;
      }
    },
    [navigate, pushToast, refreshSnapshot],
  );

  useEffect(() => {
    if (!token || !snapshot) return;
    return connectEventStream(seqRef.current, {
      onStatus(status, seq) {
        setSseStatus(status);
        if (typeof seq === "number") {
          seqRef.current = Math.max(seqRef.current, seq);
          setLatestSeq(seqRef.current);
        }
      },
      onAgentEvent(evt, seq) {
        seqRef.current = Math.max(seqRef.current, seq);
        setLatestSeq(seqRef.current);
        setLiveTrace((prev) => [
          ...prev.slice(-249),
          { seq, event: "agent_event", timestamp: new Date().toISOString(), data: evt },
        ]);
        handleAgentEvent(evt);
      },
      onStateSync(source, nextSnap, seq) {
        seqRef.current = Math.max(seqRef.current, seq);
        setLatestSeq(seqRef.current);
        setLiveTrace((prev) => [
          ...prev.slice(-249),
          { seq, event: "state_sync", timestamp: new Date().toISOString(), data: { source } },
        ]);
        setSnapshot(nextSnap);
        setPendingApprovals(nextSnap.pendingApprovals);
        if (source === "external_file") {
          pushToast(tRef.current.toastExternalSync, "info");
        }
      },
    });
  }, [token, Boolean(snapshot), handleAgentEvent, pushToast]);

  async function handleToggleTheme() {
    if (!snapshot) return;
    const nextTheme = theme === "light" ? "dark" : "light";
    try {
      const next = await updateSettingField("global", "theme", nextTheme);
      setSnapshot(next);
    } catch (err) {
      pushToast(String(err), "error");
    }
  }

  async function handleToggleLanguage() {
    if (!snapshot) return;
    const nextLang: UiLanguage = language === "zh-CN" ? "en" : "zh-CN";
    try {
      const next = await updateSettingField("global", "language", nextLang);
      setSnapshot(next);
    } catch (err) {
      pushToast(String(err), "error");
    }
  }

  if (authErr || !snapshot) {
    return (
      <div className="auth-gate" data-theme="light">
        <div className="auth-card">
          <div className="auth-brand">
            <span className="brand-icon-wrap">
              <Layers size={18} />
            </span>
            <h1>Piflow</h1>
          </div>
          {loading ? (
            <p className="auth-desc">{t.connectingKernel}</p>
          ) : (
            <>
              <p className="auth-desc">{authErr}</p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!tokenInput.trim()) return;
                  saveToken(tokenInput.trim());
                  setToken(tokenInput.trim());
                  setTokenInput("");
                }}
              >
                <div className="input-inline">
                  <KeyRound size={15} />
                  <input
                    type="password"
                    className="input-text"
                    placeholder={t.pasteTokenPlaceholder}
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                  />
                  <button type="submit" className="btn btn-primary">
                    {t.connectBtn}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    );
  }

  const gridColumns = sidebarCollapsed
    ? "0px 0px minmax(0, 1fr)"
    : `${sidebarWidth}px 4px minmax(0, 1fr)`;

  return (
    <div
      className={`app-shell ${isResizing ? "is-resizing" : ""} ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}
      data-theme={theme}
      style={{ gridTemplateColumns: gridColumns }}
    >
      {!sidebarCollapsed ? (
        <>
          <AppSidebar
            snapshot={snapshot}
            route={route}
            theme={theme}
            language={language}
            t={t}
            pendingApprovalCount={pendingApprovals.length}
            traceCount={liveTrace.length}
            sseStatus={sseStatus}
            latestSeq={latestSeq}
            onNavigate={navigate}
            onCollapse={() => setSidebarCollapsed(true)}
            onSnapshot={setSnapshot}
            onToggleTheme={() => void handleToggleTheme()}
            onToggleLanguage={() => void handleToggleLanguage()}
            onRefresh={() => void refreshSnapshot()}
            onToast={pushToast}
          />
          <div
            className={`sidebar-sash ${isResizing ? "active" : ""}`}
            role="separator"
            aria-orientation="vertical"
            title={t.dragToResize}
            onMouseDown={() => setIsResizing(true)}
            onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
          />
        </>
      ) : (
        <>
          <div />
          <div />
        </>
      )}

      <main className="main-canvas">
        {sidebarCollapsed && (
          <button
            type="button"
            className="floating-expand-btn"
            title={t.expandSidebar}
            onClick={() => setSidebarCollapsed(false)}
          >
            <PanelLeftOpen size={15} />
          </button>
        )}

        {route === "chat" && (
          <HarnessChat
            snapshot={snapshot}
            t={t}
            streaming={streaming}
            pendingApprovals={pendingApprovals}
            onSnapshot={setSnapshot}
            onOpenModels={() => navigate("models")}
            onOpenPromptInspector={() => navigate("prompt")}
            onOpenContext={() => navigate("context")}
            onToast={pushToast}
          />
        )}

        {route === "context" && (
          <ContextView
            snapshot={snapshot}
            theme={theme}
            t={t}
            onSnapshot={setSnapshot}
            onOpenPrompt={() => navigate("prompt")}
            onToast={pushToast}
          />
        )}

        {route === "prompt" && (
          <PromptInspector
            snapshot={snapshot}
            theme={theme}
            t={t}
            onSnapshot={setSnapshot}
            onToast={pushToast}
          />
        )}

        {route === "extensions" && (
          <ExtensionsView
            snapshot={snapshot}
            theme={theme}
            t={t}
            onSnapshot={setSnapshot}
            onToast={pushToast}
          />
        )}

        {route === "trace" && (
          <TraceView
            liveEvents={liveTrace}
            t={t}
            onClearLocal={() => setLiveTrace([])}
          />
        )}

        {route === "settings" && (
          <SettingsStudio
            snapshot={snapshot}
            theme={theme}
            t={t}
            onSnapshot={setSnapshot}
            onToast={pushToast}
          />
        )}

        {route === "models" && (
          <ModelsAuthView
            snapshot={snapshot}
            theme={theme}
            t={t}
            onSnapshot={setSnapshot}
            onToast={pushToast}
          />
        )}
      </main>

      <div className="toast-stack" aria-live="polite">
        {toasts.map((item) => (
          <div key={item.id} className={`toast toast-${item.kind}`}>
            {item.message}
          </div>
        ))}
      </div>
    </div>
  );
}
