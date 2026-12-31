import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Layers,
  Minimize2,
  Send,
  ShieldAlert,
  Square,
  Terminal,
  User,
  Wrench,
  XCircle,
  Zap,
} from "lucide-react";
import type {
  ChatMessage,
  PermissionRequestPayload,
  RuntimeSnapshot,
  ToolResult,
} from "@piflow/core/types";
import { abortRun, compactSession, respondPermission, sendPrompt } from "../api";
import type { Messages } from "../i18n";
import { DiffView } from "./DiffView";
import { MarkdownMessage } from "./MarkdownMessage";

export interface StreamingDraft {
  messageId: string;
  content: string;
  thinking: string;
  activeTools: Array<{
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
    parallel: boolean;
    done?: boolean;
    durationMs?: number;
    result?: ToolResult;
  }>;
}

interface HarnessChatProps {
  snapshot: RuntimeSnapshot;
  t: Messages;
  streaming: StreamingDraft | null;
  pendingApprovals: PermissionRequestPayload[];
  onSnapshot: (snap: RuntimeSnapshot) => void;
  onOpenModels: () => void;
  onOpenPromptInspector: () => void;
  onOpenContext: () => void;
  onToast: (msg: string, kind?: "success" | "error" | "info") => void;
}

export function HarnessChat({
  snapshot,
  t,
  streaming,
  pendingApprovals,
  onSnapshot,
  onOpenModels,
  onOpenPromptInspector,
  onOpenContext,
  onToast,
}: HarnessChatProps) {
  const [input, setInput] = useState("");
  const [denyFeedback, setDenyFeedback] = useState<Record<string, string>>({});
  const [busyCompacting, setBusyCompacting] = useState(false);
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({});
  const endRef = useRef<HTMLDivElement | null>(null);

  const isRunning = snapshot.isRunning || streaming !== null;
  const contextTokens = snapshot.contextTelemetry.breakdown.totalActive;
  const ctxPct = Math.min(
    100,
    Math.round((contextTokens / Math.max(1, snapshot.contextWindow)) * 100),
  );

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [
    snapshot.messages.length,
    streaming?.content,
    streaming?.activeTools.length,
    pendingApprovals.length,
  ]);

  async function handleSubmit(behavior?: "steer" | "followUp") {
    const text = input.trim();
    if (!text) return;
    setInput("");
    try {
      const res = await sendPrompt(text, behavior);
      if (res.status === "steered") onToast(t.toastSteered, "info");
      else if (res.status === "queued") onToast(t.toastQueued, "info");
    } catch (err) {
      setInput(text);
      onToast(String(err), "error");
    }
  }

  async function handleAbort() {
    try {
      await abortRun();
      onToast(t.toastAborted, "info");
    } catch (err) {
      onToast(String(err), "error");
    }
  }

  async function handleApproval(
    requestId: string,
    action: "allow_once" | "allow_session" | "deny",
  ) {
    try {
      await respondPermission(requestId, {
        action,
        feedback: action === "deny" ? denyFeedback[requestId]?.trim() : undefined,
      });
      setDenyFeedback((prev) => {
        const next = { ...prev };
        delete next[requestId];
        return next;
      });
      onToast(
        action === "deny"
          ? t.toastDenied
          : action === "allow_session"
            ? t.toastAllowedSession
            : t.toastAllowedOnce,
        action === "deny" ? "info" : "success",
      );
    } catch (err) {
      onToast(String(err), "error");
    }
  }

  async function handleCompact() {
    setBusyCompacting(true);
    try {
      const next = await compactSession();
      onSnapshot(next);
      onToast(t.toastCompacted, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusyCompacting(false);
    }
  }

  function renderMessage(msg: ChatMessage, idx: number) {
    const key = msg.id || `msg-${idx}`;

    if (msg.role === "user") {
      return (
        <div key={key} className="chat-turn turn-user">
          <div className="turn-avatar avatar-user">
            <User size={14} />
          </div>
          <div className="turn-content">
            <div className="turn-header">
              <strong>{t.youLabel}</strong>
            </div>
            <div className="turn-bubble-user">{msg.content}</div>
          </div>
        </div>
      );
    }

    if (msg.role === "tool") {
      return (
        <div key={key} className={`tool-card ${msg.isError ? "tool-err" : "tool-ok"}`}>
          <div className="tool-card-head">
            <span className="tool-title">
              {msg.isError ? <XCircle size={14} /> : <CheckCircle2 size={14} />}
              <code>{msg.toolName || "tool"}</code>
            </span>
            <span className={`pill ${msg.isError ? "pill-error" : "pill-project"}`}>
              {msg.isError ? t.toolError : t.toolCompleted}
            </span>
          </div>
          {msg.diff && <DiffView diff={msg.diff} compact />}
          {msg.content && (
            <details className="tool-output-details" open={!msg.diff || Boolean(msg.isError)}>
              <summary>
                {t.toolOutputSummary} ({msg.content.length} {t.charsUnit})
              </summary>
              <pre className="tool-output-pre">{msg.content}</pre>
            </details>
          )}
        </div>
      );
    }

    const isThinkingOpen = Boolean(expandedThinking[key]);
    return (
      <div key={key} className="chat-turn turn-assistant">
        <div className="turn-avatar avatar-bot">
          <Bot size={14} />
        </div>
        <div className="turn-content">
          <div className="turn-header">
            <strong>Piflow</strong>
            <span className="muted-meta">{snapshot.model}</span>
          </div>

          {msg.thinking && (
            <div className="thinking-box">
              <button
                type="button"
                className="thinking-toggle"
                onClick={() => setExpandedThinking((prev) => ({ ...prev, [key]: !prev[key] }))}
              >
                {isThinkingOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <span>
                  {t.reasoningLabel} ({msg.thinking.length} {t.charsUnit})
                </span>
              </button>
              {isThinkingOpen && <pre className="thinking-body">{msg.thinking}</pre>}
            </div>
          )}

          {msg.content && <MarkdownMessage content={msg.content} />}

          {msg.toolCalls && msg.toolCalls.length > 0 && (
            <div className="planned-tools">
              {msg.toolCalls.map((tc) => (
                <div key={tc.id} className="planned-tool-chip">
                  <Wrench size={12} />
                  <code>{tc.name}</code>
                  <span className="muted-meta">
                    {String(tc.arguments.path ?? tc.arguments.command ?? tc.arguments.pattern ?? "")}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="harness-chat">
      {/* Slim Contextual Top Strip (No awkward navigation tabs!) */}
      <header className="context-strip">
        <div className="context-strip-left">
          <button type="button" className="strip-pill" onClick={onOpenModels}>
            <Cpu size={13} />
            <span>
              <b>{snapshot.model}</b>
            </span>
            {!snapshot.hasProviderCredential && <span className="warn-dot" />}
          </button>

          <button type="button" className="strip-pill" onClick={onOpenPromptInspector}>
            <Layers size={13} />
            <span>
              {t.systemPromptBadge}: <b>{snapshot.promptAssembly.totalTokens.toLocaleString()}</b> tok ·{" "}
              {snapshot.promptAssembly.layers.filter((l) => l.enabled && l.tokens > 0).length}{" "}
              {t.layersUnit}
            </span>
          </button>

          <button
            type="button"
            className="strip-pill ctx-meter-btn"
            onClick={onOpenContext}
            title={`${contextTokens.toLocaleString()} / ${snapshot.contextWindow.toLocaleString()} tokens`}
          >
            <div className="ctx-bar">
              <div className={`ctx-fill ${ctxPct > 80 ? "warn" : ""}`} style={{ width: `${ctxPct}%` }} />
            </div>
            <span className="tabular">
              {ctxPct}% ({Math.round(contextTokens / 1000)}k/{Math.round(snapshot.contextWindow / 1000)}k)
            </span>
          </button>

          {snapshot.usage.cacheHitRate !== null && (
            <span className="pill pill-project">CH {snapshot.usage.cacheHitRate}%</span>
          )}
          {snapshot.usage.cost > 0 && (
            <span className="muted-meta">${snapshot.usage.cost.toFixed(4)}</span>
          )}
        </div>

        <div className="context-strip-right">
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            disabled={busyCompacting || snapshot.messages.length === 0}
            onClick={() => void handleCompact()}
          >
            <Minimize2 size={12} /> {busyCompacting ? t.compactingBtn : t.compactBtn}
          </button>
        </div>
      </header>

      {/* Main Conversation Stream */}
      <div className="chat-scroll">
        {!snapshot.hasProviderCredential && (
          <div className="setup-callout">
            <AlertTriangle size={16} className="callout-icon" />
            <div className="callout-copy">
              <strong>
                {t.noKeyTitle} <code>{snapshot.provider}</code>
              </strong>
              <p>{t.noKeyDesc}</p>
            </div>
            <button type="button" className="btn btn-primary" onClick={onOpenModels}>
              {t.configureKeyBtn}
            </button>
          </div>
        )}

        {snapshot.messages.length === 0 && !streaming ? (
          <div className="welcome-empty">
            <div className="welcome-badge">
              {t.welcomeBadge} · v{snapshot.version}
            </div>
            <h2>
              {t.welcomeTitlePrefix} <code>{snapshot.workspaceName}</code>
            </h2>
            <p>{t.welcomeDesc}</p>
            <div className="quick-cards">
              <button
                type="button"
                className="quick-card"
                onClick={() => setInput(t.quickExplorePrompt)}
              >
                <Terminal size={16} className="quick-icon" />
                <strong>{t.quickExploreTitle}</strong>
                <span>{t.quickExploreDesc}</span>
              </button>
              <button type="button" className="quick-card" onClick={onOpenPromptInspector}>
                <Layers size={16} className="quick-icon" />
                <strong>{t.quickPromptTitle}</strong>
                <span>{t.quickPromptDesc}</span>
              </button>
              <button type="button" className="quick-card" onClick={onOpenModels}>
                <Cpu size={16} className="quick-icon" />
                <strong>{t.quickModelTitle}</strong>
                <span>{t.quickModelDesc}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="turn-list">
            {snapshot.messages.map((m, i) => renderMessage(m, i))}

            {streaming && (
              <div className="chat-turn turn-assistant is-streaming">
                <div className="turn-avatar avatar-bot">
                  <Bot size={14} />
                </div>
                <div className="turn-content">
                  <div className="turn-header">
                    <strong>Piflow</strong>
                    <span className="pill pill-global">{t.streamingLabel}</span>
                  </div>
                  {streaming.thinking && (
                    <div className="thinking-box">
                      <div className="thinking-toggle">
                        <Zap size={12} /> {t.thinkingLive}
                      </div>
                      <pre className="thinking-body">{streaming.thinking}</pre>
                    </div>
                  )}
                  {streaming.content && <MarkdownMessage content={streaming.content} />}
                  {streaming.activeTools.map((tool) => (
                    <div key={tool.toolCallId} className="tool-card">
                      <div className="tool-card-head">
                        <span className="tool-title">
                          <Wrench size={13} /> <code>{tool.toolName}</code>
                          {tool.parallel && <span className="pill pill-global">parallel</span>}
                        </span>
                        <span className="muted-meta">
                          {tool.done ? `${tool.durationMs ?? 0}ms` : t.runningLabel}
                        </span>
                      </div>
                      {tool.result?.diff && <DiffView diff={tool.result.diff} compact />}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {pendingApprovals.map((req) => (
              <div key={req.requestId} className={`hitl-card risk-${req.riskLevel}`}>
                <div className="hitl-head">
                  <span className="hitl-title">
                    <ShieldAlert size={16} />
                    <strong>{t.approvalRequired}</strong> <code>{req.toolName}</code>
                  </span>
                  <span className={`pill pill-risk-${req.riskLevel}`}>
                    {req.riskLevel === "high"
                      ? t.riskHigh
                      : req.riskLevel === "medium"
                        ? t.riskMedium
                        : t.riskLow}
                  </span>
                </div>

                <p className="hitl-reason">
                  {req.reason} · {t.targetLabel}: <code>{req.target}</code>
                </p>

                {req.diffPreview && (
                  <div className="hitl-diff-wrap">
                    <div className="hitl-diff-label">{t.preWriteDiffLabel}</div>
                    <DiffView diff={req.diffPreview} />
                  </div>
                )}

                <input
                  type="text"
                  className="input-text input-full"
                  placeholder={t.denyFeedbackPlaceholder}
                  value={denyFeedback[req.requestId] ?? ""}
                  onChange={(e) =>
                    setDenyFeedback((prev) => ({ ...prev, [req.requestId]: e.target.value }))
                  }
                />

                <div className="hitl-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void handleApproval(req.requestId, "allow_once")}
                  >
                    <Check size={13} /> {t.allowOnceBtn}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => void handleApproval(req.requestId, "allow_session")}
                  >
                    {t.allowSessionBtn}
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => void handleApproval(req.requestId, "deny")}
                  >
                    <XCircle size={13} /> {t.denySteerBtn}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Bottom Composer */}
      <div className="composer-shell">
        <div className="composer-box">
          <textarea
            className="composer-input"
            rows={2}
            placeholder={isRunning ? t.composerRunningPlaceholder : t.composerIdlePlaceholder}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit(isRunning ? "steer" : undefined);
              }
            }}
          />

          <div className="composer-footer">
            <div className="composer-meta">
              <button type="button" className="mini-pill" onClick={onOpenModels}>
                <Cpu size={12} /> {snapshot.provider}/{snapshot.model}
              </button>
              <span className="mini-pill">
                {t.gateLabel}: <b>{snapshot.settings.effective.defaultPermissionMode}</b>
              </span>
            </div>

            <div className="composer-btns">
              {isRunning ? (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    disabled={!input.trim()}
                    onClick={() => void handleSubmit("followUp")}
                  >
                    {t.queueFollowUpBtn}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    disabled={!input.trim()}
                    onClick={() => void handleSubmit("steer")}
                  >
                    <Zap size={12} /> {t.steerNowBtn}
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-xs"
                    onClick={() => void handleAbort()}
                  >
                    <Square size={11} /> {t.abortBtn}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!input.trim()}
                  onClick={() => void handleSubmit()}
                >
                  <Send size={13} /> {t.sendBtn}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
