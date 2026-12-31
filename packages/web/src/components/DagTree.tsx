import { useMemo, useState } from "react";
import {
  Bot,
  Brain,
  Cpu,
  Crosshair,
  FilePenLine,
  FileText,
  Flag,
  GitBranch,
  GitFork,
  Minimize2,
  Plug,
  Search,
  Sparkles,
  Terminal,
  User,
  Wrench,
  X,
} from "lucide-react";
import type { SessionTreeNode } from "@piflow/core/types";
import type { Messages } from "../i18n";

export type DagFilterMode = "all" | "dialog" | "user" | "tool" | "active";

interface DagTreeProps {
  nodes: SessionTreeNode[];
  t: Messages;
  busy: boolean;
  onBranch: (nodeId: string) => void;
  onFork: (entryId: string) => void;
}

function collectSubtreeIds(nodes: SessionTreeNode[], rootId: string): Set<string> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const result = new Set<string>();
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (result.has(id)) continue;
    result.add(id);
    const node = byId.get(id);
    if (node) {
      for (const child of node.childIds) {
        stack.push(child);
      }
    }
  }
  return result;
}

function renderNodeIcon(node: SessionTreeNode): { icon: React.ReactNode; tone: string } {
  if (node.kind === "compaction") {
    return { icon: <Minimize2 size={11} />, tone: "tone-compaction" };
  }
  if (node.kind === "model_change") {
    return { icon: <Cpu size={11} />, tone: "tone-meta" };
  }
  if (node.kind === "thinking_change") {
    return { icon: <Sparkles size={11} />, tone: "tone-compaction" };
  }
  if (node.kind === "session_info") {
    return { icon: <Flag size={11} />, tone: "tone-meta" };
  }
  if (node.role === "user") {
    return { icon: <User size={11} />, tone: "tone-user" };
  }
  if (node.role === "assistant") {
    return {
      icon: node.hasThinking ? <Sparkles size={11} /> : <Bot size={11} />,
      tone: "tone-assistant",
    };
  }
  if (node.role === "tool") {
    const tone = node.isError ? "tone-error" : "tone-tool";
    switch (node.toolName) {
      case "bash":
        return { icon: <Terminal size={11} />, tone };
      case "edit":
      case "write":
        return { icon: <FilePenLine size={11} />, tone };
      case "read":
        return { icon: <FileText size={11} />, tone };
      case "grep":
      case "find":
        return { icon: <Search size={11} />, tone };
      case "remember":
        return { icon: <Brain size={11} />, tone };
      case "mcp_call":
        return { icon: <Plug size={11} />, tone };
      default:
        return { icon: <Wrench size={11} />, tone };
    }
  }
  return { icon: <Flag size={11} />, tone: "tone-meta" };
}

export function DagTree({ nodes, t, busy, onBranch, onFork }: DagTreeProps) {
  const [filterMode, setFilterMode] = useState<DagFilterMode>("all");
  const [query, setQuery] = useState("");
  const [focusRootId, setFocusRootId] = useState<string | null>(null);

  const effectiveFocusRoot = useMemo(() => {
    if (!focusRootId) return null;
    return nodes.find((n) => n.id === focusRootId) ?? null;
  }, [nodes, focusRootId]);

  const visibleNodes = useMemo(() => {
    const subtreeSet = effectiveFocusRoot
      ? collectSubtreeIds(nodes, effectiveFocusRoot.id)
      : null;
    const baseDepth = effectiveFocusRoot ? effectiveFocusRoot.depth : 0;
    const q = query.trim().toLowerCase();

    return nodes
      .filter((node) => {
        if (subtreeSet && !subtreeSet.has(node.id)) return false;

        if (filterMode === "dialog") {
          if (node.role !== "user" && node.role !== "assistant") return false;
        } else if (filterMode === "user") {
          if (node.role !== "user") return false;
        } else if (filterMode === "tool") {
          if (node.role !== "tool") return false;
        } else if (filterMode === "active") {
          if (!node.isOnActivePath) return false;
        }

        if (q) {
          const hay = `${node.preview} ${node.id} ${node.role ?? node.kind} ${node.toolName ?? ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((node) => ({
        node,
        relDepth: Math.max(0, node.depth - baseDepth),
      }));
  }, [nodes, effectiveFocusRoot, filterMode, query]);

  if (nodes.length === 0) {
    return <div className="sidebar-empty">{t.sidebarDagEmpty}</div>;
  }

  return (
    <div className="dag-container">
      {/* Compact Filter Strip */}
      <div className="dag-filters">
        {(
          [
            ["all", t.dagFilterAll],
            ["dialog", t.dagFilterDialog],
            ["user", t.dagFilterUser],
            ["tool", t.dagFilterTool],
            ["active", t.dagFilterActive],
          ] as Array<[DagFilterMode, string]>
        ).map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            className={`dag-filter-pill ${filterMode === mode ? "active" : ""}`}
            onClick={() => setFilterMode(mode)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tiny Search Box */}
      <div className="dag-search">
        <Search size={11} className="dag-search-icon" />
        <input
          type="text"
          value={query}
          placeholder={t.dagSearchPlaceholder}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button type="button" className="dag-clear-btn" onClick={() => setQuery("")}>
            <X size={11} />
          </button>
        )}
      </div>

      {/* Active Subtree Focus Chip */}
      {effectiveFocusRoot && (
        <div className="dag-focus-chip">
          <Crosshair size={11} />
          <span className="dag-focus-text" title={effectiveFocusRoot.preview}>
            {t.dagFocusSubtree}: <code>#{effectiveFocusRoot.id.slice(0, 6)}</code>
          </span>
          <button
            type="button"
            className="dag-clear-btn"
            onClick={() => setFocusRootId(null)}
            title={t.dagClearSubtree}
          >
            <X size={11} />
          </button>
        </div>
      )}

      {/* Compact Iconified Git-Graph Tree Rows */}
      <div className="dag-rows">
        {visibleNodes.length === 0 ? (
          <div className="dag-empty-filter">{t.dagNoMatch}</div>
        ) : (
          visibleNodes.map(({ node, relDepth }) => {
            const clampedDepth = Math.min(relDepth, 6);
            const { icon, tone } = renderNodeIcon(node);
            const hasBranches = node.childIds.length > 1;
            const hasChildren = node.childIds.length > 0;
            const tokHint =
              typeof node.tokens === "number" && node.tokens > 0
                ? node.tokens >= 1000
                  ? `${(node.tokens / 1000).toFixed(1)}k`
                  : String(node.tokens)
                : null;

            return (
              <div
                key={node.id}
                className={`dag-row ${node.isActive ? "is-head" : ""} ${node.isOnActivePath ? "on-path" : "off-path"}`}
                style={{ paddingLeft: `${6 + clampedDepth * 12}px` }}
                title={`${node.role ?? node.kind}${node.toolName ? ` (${node.toolName})` : ""} · #${node.id}${node.tokens ? ` · ${node.tokens} tok` : ""}\n${node.preview}`}
              >
                {clampedDepth > 0 && (
                  <span
                    className="dag-guide"
                    style={{ left: `${4 + (clampedDepth - 1) * 12}px` }}
                    aria-hidden="true"
                  />
                )}

                <span className={`dag-node-badge ${tone} ${node.isActive ? "is-head-badge" : ""}`}>
                  {icon}
                </span>

                <span className="dag-row-text">{node.preview}</span>

                {tokHint && <span className="dag-tok-hint tabular">{tokHint}</span>}

                {hasBranches && (
                  <span className="dag-branch-count" title={`${node.childIds.length} branches`}>
                    {node.childIds.length}
                  </span>
                )}

                <div className="dag-row-actions">
                  {hasChildren && (
                    <button
                      type="button"
                      className={`dag-icon-act ${focusRootId === node.id ? "active" : ""}`}
                      onClick={() =>
                        setFocusRootId((prev) => (prev === node.id ? null : node.id))
                      }
                      title={t.dagFocusSubtree}
                    >
                      <Crosshair size={11} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="dag-icon-act"
                    disabled={busy || node.isActive}
                    onClick={() => onBranch(node.id)}
                    title={t.branchBtn}
                  >
                    <GitBranch size={11} />
                  </button>
                  <button
                    type="button"
                    className="dag-icon-act"
                    disabled={busy}
                    onClick={() => onFork(node.id)}
                    title={t.forkBtn}
                  >
                    <GitFork size={11} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
