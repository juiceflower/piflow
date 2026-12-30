import { useEffect, useState } from "react";
import {
  GitBranch,
  GitFork,
  MessageSquare,
  Plus,
  RefreshCw,
} from "lucide-react";
import { callRpc } from "../api";
import type { RuntimeState, SessionSummary, SessionTreeNode } from "../types";

interface ChatMessageItem {
  role: string;
  content: unknown;
}

interface SessionsPanelProps {
  runtime: RuntimeState;
  sessions: SessionSummary[];
  onRefreshBootstrap: () => Promise<void>;
  onToast: (message: string, kind?: "success" | "error" | "info") => void;
}

function formatMessagePreview(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (block && typeof block === "object" && "text" in block) {
          return String((block as { text: unknown }).text);
        }
        if (block && typeof block === "object" && "type" in block) {
          return `[${String((block as { type: unknown }).type)}]`;
        }
        return "";
      })
      .filter(Boolean)
      .join(" ");
  }
  return JSON.stringify(content ?? "");
}

export function SessionsPanel({
  runtime,
  sessions,
  onRefreshBootstrap,
  onToast,
}: SessionsPanelProps) {
  const [treeNodes, setTreeNodes] = useState<SessionTreeNode[]>([]);
  const [activeLeafId, setActiveLeafId] = useState<string>("");
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [loading, setLoading] = useState(false);

  async function loadActiveSessionDetails() {
    setLoading(true);
    try {
      const [treeRes, histRes] = await Promise.all([
        callRpc<{ nodes?: SessionTreeNode[]; active_leaf_id?: string }>("session_tree"),
        callRpc<{ messages?: ChatMessageItem[] }>("session_history"),
      ]);
      setTreeNodes(treeRes.nodes || []);
      setActiveLeafId(treeRes.active_leaf_id || "");
      setMessages(histRes.messages || []);
    } catch (err) {
      onToast(`Failed to load session tree: ${String(err)}`, "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadActiveSessionDetails();
  }, [runtime.sessionId]);

  async function handleNewSession() {
    try {
      await callRpc("session_new");
      await onRefreshBootstrap();
      await loadActiveSessionDetails();
      onToast("Created new session", "success");
    } catch (err) {
      onToast(String(err), "error");
    }
  }

  async function handleResume(sessionId: string) {
    try {
      await callRpc("session_resume", { session_id: sessionId });
      await onRefreshBootstrap();
      await loadActiveSessionDetails();
      onToast(`Switched to session ${sessionId.slice(0, 12)}`, "success");
    } catch (err) {
      onToast(String(err), "error");
    }
  }

  async function handleBranch(nodeId: string) {
    try {
      await callRpc("session_branch", { target_id: nodeId });
      await onRefreshBootstrap();
      await loadActiveSessionDetails();
      onToast(`Branched active pointer to ${nodeId.slice(0, 10)}`, "success");
    } catch (err) {
      onToast(String(err), "error");
    }
  }

  async function handleFork(entryId: string) {
    try {
      await callRpc("session_fork", { entry_id: entryId });
      await onRefreshBootstrap();
      await loadActiveSessionDetails();
      onToast(`Forked new session from ${entryId.slice(0, 10)}`, "success");
    } catch (err) {
      onToast(String(err), "error");
    }
  }

  return (
    <div className="split-view-panel">
      {/* Left column: Sessions list */}
      <aside className="list-column">
        <div className="panel-toolbar">
          <h3>Sessions ({sessions.length})</h3>
          <div className="toolbar-btns">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                void onRefreshBootstrap();
                void loadActiveSessionDetails();
              }}
              title="Refresh sessions"
            >
              <RefreshCw size={13} />
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void handleNewSession()}>
              <Plus size={13} /> New
            </button>
          </div>
        </div>

        <div className="scroll-list">
          {sessions.length === 0 ? (
            <div className="empty-state-sm">No persisted sessions yet for this workspace.</div>
          ) : (
            sessions.map((s) => {
              const isActive = s.id === runtime.sessionId;
              return (
                <button
                  key={s.id}
                  type="button"
                  className={`session-item ${isActive ? "active" : ""}`}
                  onClick={() => {
                    if (!isActive) void handleResume(s.id);
                  }}
                >
                  <div className="session-item-top">
                    <span className="session-title">{s.name || s.title || s.id}</span>
                    {isActive && <span className="pill pill-global">Active</span>}
                  </div>
                  <div className="session-meta">
                    <span>{s.message_count ?? 0} msgs</span>
                    <span>{s.id.slice(0, 12)}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Middle column: Session DAG Tree */}
      <section className="dag-column">
        <div className="panel-toolbar">
          <h3>
            <GitBranch size={15} /> Session DAG Tree
          </h3>
          <span className="muted-meta">
            {loading ? "Loading..." : `${treeNodes.length} entries`}
          </span>
        </div>

        <div className="scroll-list dag-list">
          {treeNodes.length === 0 ? (
            <div className="empty-state-sm">
              Session tree is currently empty. Start a conversation in <code>piflow</code> TUI or
              upcoming Slice 2 Chat Panel to inspect live DAG branches here.
            </div>
          ) : (
            treeNodes.map((node) => {
              const isLeaf = node.id === activeLeafId || Boolean(node.is_active);
              const depth = Math.min(node.depth ?? 0, 8);
              return (
                <div
                  key={node.id}
                  className={`dag-node ${isLeaf ? "is-leaf" : ""}`}
                  style={{ marginLeft: `${depth * 18}px` }}
                >
                  <div className="dag-node-main">
                    <span className={`role-tag role-${node.role || node.type || "entry"}`}>
                      {node.role || node.type || "entry"}
                    </span>
                    <code className="dag-id">{node.id.slice(0, 8)}</code>
                    <span className="dag-preview">
                      {node.preview || node.content || "(metadata entry)"}
                    </span>
                  </div>
                  <div className="dag-node-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      title="Move active branch pointer to this node"
                      onClick={() => void handleBranch(node.id)}
                    >
                      <GitBranch size={12} /> Branch
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      title="Fork into a brand-new parallel session"
                      onClick={() => void handleFork(node.id)}
                    >
                      <GitFork size={12} /> Fork
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Right column: Active conversation snapshot */}
      <section className="preview-column">
        <div className="panel-toolbar">
          <h3>
            <MessageSquare size={15} /> Active History ({messages.length})
          </h3>
        </div>
        <div className="scroll-list message-list">
          {messages.length === 0 ? (
            <div className="empty-state-sm">No messages in active session.</div>
          ) : (
            messages.map((msg, idx) => (
              <div key={idx} className={`msg-card msg-${msg.role}`}>
                <div className="msg-role">{msg.role}</div>
                <pre className="msg-body">{formatMessagePreview(msg.content)}</pre>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
