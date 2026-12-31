import { useState } from "react";
import {
  Activity,
  Blocks,
  ChevronDown,
  ChevronRight,
  Cpu,
  Gauge,
  Globe,
  Layers,
  MessageSquare,
  Moon,
  PanelLeftClose,
  Plus,
  RefreshCw,
  Settings,
  Sun,
  Trash2,
} from "lucide-react";
import type { RuntimeSnapshot, UiLanguage } from "@piflow/core/types";
import { branchSession, createSession, deleteSession, forkSession, resumeSession } from "../api";
import type { Messages } from "../i18n";
import type { AppRoute } from "../router";
import { DagTree } from "./DagTree";

interface AppSidebarProps {
  snapshot: RuntimeSnapshot;
  route: AppRoute;
  theme: "light" | "dark";
  language: UiLanguage;
  t: Messages;
  pendingApprovalCount: number;
  traceCount: number;
  sseStatus: "connected" | "reconnecting" | "disconnected";
  latestSeq: number;
  onNavigate: (route: AppRoute) => void;
  onCollapse: () => void;
  onSnapshot: (next: RuntimeSnapshot) => void;
  onToggleTheme: () => void;
  onToggleLanguage: () => void;
  onRefresh: () => void;
  onToast: (msg: string, kind?: "success" | "error" | "info") => void;
}

export function AppSidebar({
  snapshot,
  route,
  theme,
  language,
  t,
  pendingApprovalCount,
  traceCount,
  sseStatus,
  latestSeq,
  onNavigate,
  onCollapse,
  onSnapshot,
  onToggleTheme,
  onToggleLanguage,
  onRefresh,
  onToast,
}: AppSidebarProps) {
  const [showDag, setShowDag] = useState(true);
  const [showSessions, setShowSessions] = useState(true);
  const [busy, setBusy] = useState(false);

  async function handleNewChat() {
    setBusy(true);
    try {
      const next = await createSession();
      onSnapshot(next);
      onNavigate("chat");
      onToast(t.toastNewSession, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleResume(sessionId: string) {
    onNavigate("chat");
    if (sessionId === snapshot.sessionId) return;
    setBusy(true);
    try {
      const next = await resumeSession(sessionId);
      onSnapshot(next);
      onToast(`${t.toastSwitchedSession} ${sessionId.slice(0, 10)}`, "info");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(sessionId: string) {
    setBusy(true);
    try {
      const next = await deleteSession(sessionId);
      onSnapshot(next);
      onToast(t.toastDeletedSession, "info");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleBranch(nodeId: string) {
    setBusy(true);
    try {
      const next = await branchSession(nodeId);
      onSnapshot(next);
      onNavigate("chat");
      onToast(`${t.toastBranched} ${nodeId.slice(0, 8)}`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleFork(entryId: string) {
    setBusy(true);
    try {
      const next = await forkSession(entryId);
      onSnapshot(next);
      onNavigate("chat");
      onToast(t.toastForked, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  const promptK =
    snapshot.promptAssembly.totalTokens >= 1000
      ? `${(snapshot.promptAssembly.totalTokens / 1000).toFixed(1)}k`
      : String(snapshot.promptAssembly.totalTokens);

  const ctxPct = Math.min(
    100,
    Math.round(
      (snapshot.contextTelemetry.breakdown.totalActive /
        Math.max(1, snapshot.contextTelemetry.contextWindow)) *
        100,
    ),
  );

  const extCount =
    snapshot.memory.global.entries.length +
    snapshot.memory.project.entries.length +
    snapshot.skills.length +
    snapshot.mcp.effective.filter((s) => s.enabled).length;

  return (
    <aside className="app-sidebar">
      {/* Brand + Collapse + New Chat */}
      <div className="sidebar-brand">
        <div className="brand-row">
          <div className="brand-logo" onClick={() => onNavigate("chat")}>
            <span className="brand-icon-wrap">
              <Layers size={15} />
            </span>
            <div className="brand-text">
              <strong>Piflow</strong>
              <span>{t.appSubtitle}</span>
            </div>
          </div>

          <button
            type="button"
            className="icon-btn icon-btn-sm"
            title={t.collapseSidebar}
            onClick={onCollapse}
          >
            <PanelLeftClose size={14} />
          </button>
        </div>

        <button
          type="button"
          className="btn-new-chat"
          disabled={busy}
          onClick={() => void handleNewChat()}
        >
          <Plus size={14} />
          <span>{t.newChat}</span>
        </button>

        <div className="workspace-chip" title={snapshot.workspace}>
          <span className="workspace-dot" />
          <span className="workspace-name">{snapshot.workspaceName}</span>
          <span className="version-inline">v{snapshot.version}</span>
        </div>
      </div>

      {/* Scrollable Navigation + Iconified DAG + Sessions */}
      <div className="sidebar-body">
        {/* Group 1: Runtime & Observability */}
        <div className="nav-group">
          <div className="nav-group-label">{t.navWorkbench}</div>

          <button
            type="button"
            className={`sidebar-nav-item ${route === "chat" ? "active" : ""}`}
            onClick={() => onNavigate("chat")}
          >
            <MessageSquare size={14} />
            <span className="nav-item-text">{t.navChat}</span>
            {pendingApprovalCount > 0 && (
              <span className="badge-alert">{pendingApprovalCount}</span>
            )}
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${route === "context" ? "active" : ""}`}
            onClick={() => onNavigate("context")}
          >
            <Gauge size={14} />
            <span className="nav-item-text">{t.navContext}</span>
            <span className="nav-meta-pill tabular">{ctxPct}%</span>
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${route === "trace" ? "active" : ""}`}
            onClick={() => onNavigate("trace")}
          >
            <Activity size={14} />
            <span className="nav-item-text">{t.navTrace}</span>
            {traceCount > 0 && <span className="nav-meta-pill tabular">{traceCount}</span>}
          </button>
        </div>

        {/* Group 2: File-First Dual-Mode Customization */}
        <div className="nav-group">
          <div className="nav-group-label">{t.navCustomize}</div>

          <button
            type="button"
            className={`sidebar-nav-item ${route === "prompt" ? "active" : ""}`}
            onClick={() => onNavigate("prompt")}
          >
            <Layers size={14} />
            <span className="nav-item-text">{t.navPrompt}</span>
            <span className="nav-meta-pill tabular">{promptK}</span>
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${route === "extensions" ? "active" : ""}`}
            onClick={() => onNavigate("extensions")}
          >
            <Blocks size={14} />
            <span className="nav-item-text">{t.navExtensions}</span>
            <span className="nav-meta-pill tabular">{extCount}</span>
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${route === "settings" ? "active" : ""}`}
            onClick={() => onNavigate("settings")}
          >
            <Settings size={14} />
            <span className="nav-item-text">{t.navSettings}</span>
          </button>

          <button
            type="button"
            className={`sidebar-nav-item ${route === "models" ? "active" : ""}`}
            onClick={() => onNavigate("models")}
          >
            <Cpu size={14} />
            <span className="nav-item-text">{t.navModels}</span>
            {!snapshot.hasProviderCredential && <span className="warn-dot" />}
          </button>
        </div>

        {/* Compact Iconified Filterable DAG Tree */}
        <div className="nav-group">
          <button
            type="button"
            className="nav-group-toggle"
            onClick={() => setShowDag((v) => !v)}
          >
            <span className="nav-group-label-inline">
              {showDag ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              {t.sidebarDagToggle}
            </span>
            <span className="nav-meta-pill tabular">{snapshot.tree.length}</span>
          </button>

          {showDag && (
            <DagTree
              nodes={snapshot.tree}
              t={t}
              busy={busy}
              onBranch={(id) => void handleBranch(id)}
              onFork={(id) => void handleFork(id)}
            />
          )}
        </div>

        {/* Workspace Sessions List */}
        <div className="nav-group">
          <button
            type="button"
            className="nav-group-toggle"
            onClick={() => setShowSessions((v) => !v)}
          >
            <span className="nav-group-label-inline">
              {showSessions ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              {t.navConversations}
            </span>
            <span className="nav-meta-pill tabular">{snapshot.sessions.length}</span>
          </button>

          {showSessions && (
            <div className="sidebar-session-list">
              {snapshot.sessions.length === 0 ? (
                <div className="sidebar-empty">{t.sidebarSessionsEmpty}</div>
              ) : (
                snapshot.sessions.map((s) => {
                  const isCurrent = s.id === snapshot.sessionId;
                  return (
                    <div
                      key={s.id}
                      className={`session-row ${isCurrent && route === "chat" ? "active" : ""}`}
                      onClick={() => void handleResume(s.id)}
                    >
                      <div className="session-row-top">
                        <span className="session-name" title={s.name || s.id}>
                          {s.preview || s.name || s.id}
                        </span>
                        {isCurrent ? (
                          <span className="pill pill-global">{t.activeBadge}</span>
                        ) : (
                          <button
                            type="button"
                            className="icon-btn icon-btn-sm"
                            disabled={busy}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDelete(s.id);
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                      <div className="session-foot">
                        <span className="tabular">
                          {s.messageCount} {t.msgsUnit}
                        </span>
                        <code>{s.id.slice(0, 10)}</code>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      {/* Compact Sidebar Footer */}
      <div className="sidebar-footer">
        <div
          className={`sse-indicator status-${sseStatus}`}
          title={`Resumable SSE · Last-Event-ID #${latestSeq}`}
        >
          <span className="sse-dot" />
          <span className="tabular">
            {sseStatus === "connected"
              ? `${t.liveConnected} #${latestSeq}`
              : sseStatus === "reconnecting"
                ? t.liveReconnecting
                : t.liveOffline}
          </span>
        </div>

        <div className="footer-tools">
          <button
            type="button"
            className="footer-chip-btn"
            title={t.switchLangTooltip}
            onClick={onToggleLanguage}
          >
            <Globe size={11} />
            <span>{language === "zh-CN" ? "中" : "EN"}</span>
          </button>

          <button
            type="button"
            className="icon-btn icon-btn-sm"
            title={theme === "dark" ? t.switchThemeLight : t.switchThemeDark}
            onClick={onToggleTheme}
          >
            {theme === "dark" ? <Sun size={13} /> : <Moon size={13} />}
          </button>

          <button
            type="button"
            className="icon-btn icon-btn-sm"
            title={t.refreshTooltip}
            onClick={onRefresh}
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>
    </aside>
  );
}
