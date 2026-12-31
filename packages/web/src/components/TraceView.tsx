import { useEffect, useMemo, useState } from "react";
import { Activity, RefreshCw, Search, Trash2, X } from "lucide-react";
import type { SequencedEvent } from "@piflow/core/types";
import { fetchTrace } from "../api";
import type { Messages } from "../i18n";

interface TraceViewProps {
  liveEvents: SequencedEvent[];
  t: Messages;
  onClearLocal: () => void;
}

function summarizeEvent(evt: SequencedEvent): { kind: string; summary: string } {
  if (evt.event === "agent_event" && evt.data && typeof evt.data === "object") {
    const payload = evt.data as Record<string, unknown>;
    const type = String(payload.type ?? "agent_event");
    if (type === "tool_start") {
      return { kind: type, summary: `${String(payload.toolName ?? "")} ${payload.parallel ? "(parallel)" : ""}` };
    }
    if (type === "tool_end") {
      return { kind: type, summary: `${String(payload.toolName ?? "")} · ${String(payload.durationMs ?? 0)}ms` };
    }
    if (type === "permission_request") {
      const req = payload.request as { toolName?: string; target?: string } | undefined;
      return { kind: type, summary: `${req?.toolName ?? ""} → ${req?.target ?? ""}` };
    }
    if (type === "message_delta" || type === "thinking_delta") {
      return { kind: type, summary: String(payload.delta ?? "").slice(0, 60) };
    }
    if (type === "agent_end") {
      return { kind: type, summary: `${String(payload.stopReason ?? "")} (${String(payload.iterations ?? 0)} turns)` };
    }
    return { kind: type, summary: JSON.stringify(payload).slice(0, 80) };
  }
  if (evt.event === "state_sync" && evt.data && typeof evt.data === "object") {
    const src = String((evt.data as { source?: string }).source ?? "sync");
    return { kind: "state_sync", summary: `source=${src}` };
  }
  return { kind: evt.event, summary: JSON.stringify(evt.data ?? {}).slice(0, 80) };
}

export function TraceView({ liveEvents, t, onClearLocal }: TraceViewProps) {
  const [serverEvents, setServerEvents] = useState<SequencedEvent[]>([]);
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null);
  const [filterKind, setFilterKind] = useState<"all" | "tools" | "lifecycle" | "sync">("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);

  async function loadHistory() {
    setLoading(true);
    try {
      const res = await fetchTrace(0);
      setServerEvents(res.events);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadHistory();
  }, []);

  const merged = useMemo(() => {
    const map = new Map<number, SequencedEvent>();
    for (const e of serverEvents) map.set(e.seq, e);
    for (const e of liveEvents) map.set(e.seq, e);
    return [...map.values()].sort((a, b) => b.seq - a.seq);
  }, [serverEvents, liveEvents]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return merged.filter((evt) => {
      const { kind, summary } = summarizeEvent(evt);
      if (filterKind === "tools") {
        if (!["tool_start", "tool_end", "permission_request", "permission_resolved"].includes(kind)) {
          return false;
        }
      } else if (filterKind === "lifecycle") {
        if (["message_delta", "thinking_delta", "state_sync"].includes(kind)) return false;
      } else if (filterKind === "sync") {
        if (kind !== "state_sync") return false;
      }
      if (q && !`${evt.seq} ${kind} ${summary}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [merged, filterKind, search]);

  const selected = useMemo(
    () => filtered.find((e) => e.seq === selectedSeq) ?? filtered[0] ?? null,
    [filtered, selectedSeq],
  );

  return (
    <div className="page-container">
      <header className="view-header">
        <div>
          <h1 className="view-title">
            <Activity size={18} /> {t.traceTitle}
          </h1>
          <p className="view-subtitle">{t.traceSubtitle}</p>
        </div>

        <div className="studio-controls">
          <div className="search-box">
            <Search size={13} className="search-icon" />
            <input
              type="text"
              placeholder={t.traceSearchPlaceholder}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button type="button" className="dag-clear-btn" onClick={() => setSearch("")}>
                <X size={12} />
              </button>
            )}
          </div>

          <div className="segmented-control">
            {(
              [
                ["all", t.dagFilterAll],
                ["lifecycle", t.traceFilterLifecycle],
                ["tools", t.dagFilterTool],
                ["sync", t.traceFilterSync],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={filterKind === k ? "active" : ""}
                onClick={() => setFilterKind(k)}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-xs"
            disabled={loading}
            onClick={() => void loadHistory()}
          >
            <RefreshCw size={12} className={loading ? "spin" : ""} /> {t.traceRefresh}
          </button>

          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={() => {
              setServerEvents([]);
              onClearLocal();
            }}
          >
            <Trash2 size={12} /> {t.traceClear}
          </button>
        </div>
      </header>

      <div className="trace-split">
        <div className="trace-list-pane">
          {filtered.length === 0 ? (
            <div className="sidebar-empty" style={{ padding: 28, textAlign: "center" }}>
              {t.traceEmpty}
            </div>
          ) : (
            filtered.map((evt) => {
              const { kind, summary } = summarizeEvent(evt);
              const active = selected?.seq === evt.seq;
              const timeStr = evt.timestamp.slice(11, 23);
              return (
                <button
                  key={evt.seq}
                  type="button"
                  className={`trace-row ${active ? "active" : ""}`}
                  onClick={() => setSelectedSeq(evt.seq)}
                >
                  <code className="trace-seq">#{evt.seq}</code>
                  <span className={`trace-kind kind-${kind.split("_")[0]}`}>{kind}</span>
                  <span className="trace-summary">{summary}</span>
                  <code className="trace-time">{timeStr}</code>
                </button>
              );
            })
          )}
        </div>

        <div className="trace-detail-pane">
          <div className="pane-head">
            <span>
              {selected ? `Event #${selected.seq} · ${selected.event}` : t.traceDetailTitle}
            </span>
            {selected && <code className="muted-meta">{selected.timestamp}</code>}
          </div>
          <pre className="trace-json">
            {selected
              ? JSON.stringify(selected.data, null, 2)
              : t.traceEmpty}
          </pre>
        </div>
      </div>
    </div>
  );
}
