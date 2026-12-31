import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { estimateMessagesTokens } from "./context.js";
import { AgentPaths } from "./paths.js";
import type {
  ChatMessage,
  SessionEntry,
  SessionSummary,
  SessionTreeNode,
  ThinkingLevel,
} from "./types.js";

function makeEntryId(): string {
  return randomUUID().replace(/-/g, "").slice(0, 12);
}

function makeSessionId(): string {
  const ts = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  const rand = randomUUID().replace(/-/g, "").slice(0, 8);
  return `${ts}-${rand}`;
}

function previewForEntry(entry: SessionEntry): string {
  if (entry.kind === "message" && entry.message) {
    const txt = (entry.message.content || "").replace(/\s+/g, " ").trim();
    if (txt) return txt.slice(0, 100);
    if (entry.message.toolCalls?.length) {
      return `Tool call: ${entry.message.toolCalls.map((t) => t.name).join(", ")}`;
    }
    if (entry.message.toolName) {
      return `[${entry.message.toolName}] ${entry.message.isError ? "error" : "ok"}`;
    }
    return `(${entry.message.role})`;
  }
  if (entry.kind === "compaction") {
    return `Compacted (${entry.tokensBefore ?? 0} → ${entry.tokensAfter ?? 0} tok)`;
  }
  if (entry.kind === "model_change") {
    return `Model → ${entry.provider ?? ""}/${entry.model ?? ""}`;
  }
  if (entry.kind === "thinking_change") {
    return `Thinking → ${entry.thinkingLevel ?? "off"}`;
  }
  if (entry.kind === "session_info") {
    return `Session: ${entry.title ?? ""}`;
  }
  return entry.kind;
}

/**
 * SessionDAG: Append-only JSONL tree-structured conversation store supporting
 * arbitrary branch switching, parallel session forking, and cloning.
 */
export class SessionDAG {
  id: string;
  readonly cwd: string;
  filePath: string;
  title: string;
  readonly entries = new Map<string, SessionEntry>();
  private readonly order: string[] = [];
  activeLeafId: string | null = null;
  private autoSave: boolean;

  constructor(options: {
    id?: string;
    cwd: string;
    filePath: string;
    title?: string;
    autoSave?: boolean;
  }) {
    this.id = options.id ?? makeSessionId();
    this.cwd = path.resolve(options.cwd);
    this.filePath = path.resolve(options.filePath);
    this.title = options.title ?? this.id;
    this.autoSave = options.autoSave ?? true;
  }

  static create(paths: AgentPaths, cwd: string, options?: { title?: string; autoSave?: boolean }): SessionDAG {
    const id = makeSessionId();
    const dir = paths.projectSessionDir(cwd);
    const filePath = path.join(dir, `${id}.jsonl`);
    return new SessionDAG({
      id,
      cwd,
      filePath,
      title: options?.title ?? id,
      autoSave: options?.autoSave ?? true,
    });
  }

  static load(filePath: string, fallbackCwd = "."): SessionDAG {
    const resolved = path.resolve(filePath);
    const id = path.basename(resolved, ".jsonl");
    const session = new SessionDAG({ id, cwd: fallbackCwd, filePath: resolved, autoSave: true });
    if (!fs.existsSync(resolved)) {
      return session;
    }

    const raw = fs.readFileSync(resolved, "utf-8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const entry = JSON.parse(trimmed) as SessionEntry;
        if (!entry || typeof entry.id !== "string") continue;
        session.entries.set(entry.id, entry);
        session.order.push(entry.id);
        session.activeLeafId = entry.id;
        if (entry.kind === "session_info" && entry.title) {
          session.title = entry.title;
        }
      } catch {
        // Ignore corrupted trailing line
      }
    }
    return session;
  }

  appendEntry(
    partial: Omit<SessionEntry, "id" | "parentId" | "timestamp"> & {
      id?: string;
      parentId?: string | null;
      timestamp?: string;
    },
  ): SessionEntry {
    const entry: SessionEntry = {
      ...partial,
      id: partial.id ?? makeEntryId(),
      parentId: partial.parentId !== undefined ? partial.parentId : this.activeLeafId,
      timestamp: partial.timestamp ?? new Date().toISOString(),
    };

    this.entries.set(entry.id, entry);
    this.order.push(entry.id);
    this.activeLeafId = entry.id;
    if (entry.kind === "session_info" && entry.title) {
      this.title = entry.title;
    }

    if (this.autoSave) {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.appendFileSync(this.filePath, `${JSON.stringify(entry)}\n`, "utf-8");
    }
    return entry;
  }

  appendMessage(message: ChatMessage): SessionEntry {
    const msgWithId: ChatMessage = {
      ...message,
      id: message.id ?? makeEntryId(),
      timestamp: message.timestamp ?? new Date().toISOString(),
    };
    return this.appendEntry({
      kind: "message",
      message: msgWithId,
    });
  }

  appendCompaction(summary: string, tokensBefore: number, tokensAfter: number): SessionEntry {
    return this.appendEntry({
      kind: "compaction",
      summary,
      tokensBefore,
      tokensAfter,
    });
  }

  appendModelChange(provider: string, model: string): SessionEntry {
    return this.appendEntry({ kind: "model_change", provider, model });
  }

  appendThinkingChange(level: ThinkingLevel): SessionEntry {
    return this.appendEntry({ kind: "thinking_change", thinkingLevel: level });
  }

  rename(title: string): SessionEntry {
    const clean = title.trim();
    this.title = clean || this.id;
    return this.appendEntry({ kind: "session_info", title: this.title, cwd: this.cwd });
  }

  getActivePath(): SessionEntry[] {
    const chain: SessionEntry[] = [];
    const seen = new Set<string>();
    let curId = this.activeLeafId;
    while (curId && !seen.has(curId)) {
      seen.add(curId);
      const entry = this.entries.get(curId);
      if (!entry) break;
      chain.push(entry);
      curId = entry.parentId;
    }
    return chain.reverse();
  }

  getLatestCompactionSummary(): string | null {
    const active = this.getActivePath();
    for (let i = active.length - 1; i >= 0; i--) {
      if (active[i].kind === "compaction" && active[i].summary) {
        return active[i].summary ?? null;
      }
    }
    return null;
  }

  /**
   * Project active branch messages since the latest compaction epoch (for LLM input),
   * or full active history (for UI display).
   */
  getActiveMessages(options?: { sinceLastCompaction?: boolean }): ChatMessage[] {
    const active = this.getActivePath();
    let startIdx = 0;
    if (options?.sinceLastCompaction) {
      for (let i = active.length - 1; i >= 0; i--) {
        if (active[i].kind === "compaction") {
          startIdx = i + 1;
          break;
        }
      }
    }

    const msgs: ChatMessage[] = [];
    for (let i = startIdx; i < active.length; i++) {
      const e = active[i];
      if (e.kind === "message" && e.message) {
        msgs.push(e.message);
      }
    }
    return msgs;
  }

  branchTo(nodeId: string): void {
    if (!this.entries.has(nodeId)) {
      throw new Error(`Entry '${nodeId}' not found in session '${this.id}'`);
    }
    this.activeLeafId = nodeId;
  }

  forkFrom(paths: AgentPaths, entryId: string, title?: string): SessionDAG {
    if (!this.entries.has(entryId)) {
      throw new Error(`Entry '${entryId}' not found in session '${this.id}'`);
    }
    const chain: SessionEntry[] = [];
    const seen = new Set<string>();
    let cur: string | null = entryId;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const item = this.entries.get(cur);
      if (!item) break;
      chain.push(item);
      cur = item.parentId;
    }
    chain.reverse();

    const forked = SessionDAG.create(paths, this.cwd, {
      title: title ?? `${this.title} (fork)`,
      autoSave: true,
    });
    for (const item of chain) {
      forked.appendEntry({
        ...item,
        id: item.id,
        parentId: item.parentId,
        timestamp: item.timestamp,
      });
    }
    forked.rename(title ?? `${this.title} (fork)`);
    return forked;
  }

  buildTreeNodes(): SessionTreeNode[] {
    const childrenMap = new Map<string | null, string[]>();
    for (const id of this.order) {
      const entry = this.entries.get(id);
      if (!entry) continue;
      const parentKey = entry.parentId && this.entries.has(entry.parentId) ? entry.parentId : null;
      const list = childrenMap.get(parentKey) ?? [];
      list.push(id);
      childrenMap.set(parentKey, list);
    }

    const activeIds = new Set(this.getActivePath().map((e) => e.id));
    const nodes: SessionTreeNode[] = [];

    const visit = (id: string, depth: number): void => {
      const entry = this.entries.get(id);
      if (!entry) return;
      const childIds = childrenMap.get(id) ?? [];
      const msg = entry.message;
      const tokens = msg
        ? estimateMessagesTokens([msg])
        : entry.kind === "compaction"
          ? entry.tokensAfter ?? 0
          : undefined;
      nodes.push({
        id: entry.id,
        parentId: entry.parentId,
        kind: entry.kind,
        role: msg?.role,
        toolName: msg?.toolName ?? msg?.toolCalls?.[0]?.name,
        isError: msg?.isError,
        hasThinking: Boolean(msg?.thinking?.trim()),
        tokens,
        preview: previewForEntry(entry),
        timestamp: entry.timestamp,
        depth,
        isActive: entry.id === this.activeLeafId,
        isOnActivePath: activeIds.has(entry.id),
        childIds,
      });
      for (const childId of childIds) {
        visit(childId, depth + 1);
      }
    };

    const roots = childrenMap.get(null) ?? [];
    for (const rootId of roots) {
      visit(rootId, 0);
    }
    return nodes;
  }
}

export function listWorkspaceSessions(paths: AgentPaths, cwd: string): SessionSummary[] {
  const dir = paths.projectSessionDir(cwd);
  if (!fs.existsSync(dir)) return [];

  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => path.join(dir, f));

  const summaries: SessionSummary[] = [];
  for (const filePath of files) {
    try {
      const stat = fs.statSync(filePath);
      const sess = SessionDAG.load(filePath, cwd);
      const msgs = sess.getActiveMessages();
      const firstUser = msgs.find((m) => m.role === "user");
      summaries.push({
        id: sess.id,
        name: sess.title,
        path: filePath,
        messageCount: msgs.length,
        updatedAt: stat.mtime.toISOString(),
        preview: firstUser ? firstUser.content.replace(/\s+/g, " ").slice(0, 90) : "",
      });
    } catch {
      // Skip unreadable session file
    }
  }

  return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function deleteWorkspaceSession(paths: AgentPaths, cwd: string, sessionId: string): boolean {
  const dir = paths.projectSessionDir(cwd);
  const target = path.resolve(dir, `${sessionId}.jsonl`);
  if (!target.startsWith(path.resolve(dir)) || !fs.existsSync(target)) {
    return false;
  }
  fs.unlinkSync(target);
  return true;
}
