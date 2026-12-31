import { useMemo, useState } from "react";
import {
  Activity,
  Bot,
  Code2,
  Columns2,
  Gauge,
  Layers,
  Minimize2,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  User,
  Wrench,
} from "lucide-react";
import type { ContextStepPoint, RuntimeSnapshot } from "@piflow/core/types";
import { compactSession } from "../api";
import type { Messages } from "../i18n";
import { MonacoEditor } from "./MonacoEditor";

type ViewMode = "form" | "split" | "json";

interface ContextViewProps {
  snapshot: RuntimeSnapshot;
  theme: "light" | "dark";
  t: Messages;
  onSnapshot: (next: RuntimeSnapshot) => void;
  onOpenPrompt: () => void;
  onToast: (msg: string, kind?: "success" | "error" | "info") => void;
}

const STEP_COLOR: Record<ContextStepPoint["kind"], string> = {
  system: "#4f46e5",
  user: "#2563eb",
  assistant: "#059669",
  tool: "#d97706",
  compaction: "#7c3aed",
};

function formatTok(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  return n.toLocaleString();
}

function StepIcon({ kind, toolName }: { kind: ContextStepPoint["kind"]; toolName?: string }) {
  if (kind === "system") return <Layers size={12} />;
  if (kind === "user") return <User size={12} />;
  if (kind === "assistant") return <Bot size={12} />;
  if (kind === "compaction") return <Minimize2 size={12} />;
  if (toolName === "bash") return <Terminal size={12} />;
  return <Wrench size={12} />;
}

export function ContextView({
  snapshot,
  theme,
  t,
  onSnapshot,
  onOpenPrompt,
  onToast,
}: ContextViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [barScale, setBarScale] = useState<"active" | "window">("active");
  const [jsonTab, setJsonTab] = useState<"telemetry" | "payload">("telemetry");
  const [selectedStep, setSelectedStep] = useState<number | null>(null);
  const [compacting, setCompacting] = useState(false);

  const telemetry = snapshot.contextTelemetry;
  const { breakdown, trajectory } = telemetry;

  const activeStep = useMemo(() => {
    if (selectedStep !== null) {
      const found = trajectory.find((pt) => pt.step === selectedStep);
      if (found) return found;
    }
    return trajectory[trajectory.length - 1] ?? null;
  }, [trajectory, selectedStep]);

  async function handleCompact() {
    setCompacting(true);
    try {
      const next = await compactSession();
      onSnapshot(next);
      onToast(t.toastCompacted, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setCompacting(false);
    }
  }

  // Compute SVG chart geometry
  const chartGeom = useMemo(() => {
    const W = 680;
    const H = 186;
    const padL = 54;
    const padR = 18;
    const padT = 18;
    const padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const maxDataTok = Math.max(
      1000,
      ...trajectory.map((pt) => pt.totalTokens),
    );
    const yMax = Math.ceil((maxDataTok * 1.18) / 500) * 500;
    const count = Math.max(1, trajectory.length);

    const points = trajectory.map((pt, idx) => {
      const x = count === 1 ? padL + plotW * 0.15 : padL + (idx / (count - 1)) * plotW;
      const y = padT + plotH - (pt.totalTokens / yMax) * plotH;
      return { pt, x, y };
    });

    const linePath = points
      .map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(" ");

    const areaPath =
      points.length > 0
        ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
        : "";

    const showThreshold = telemetry.breakdown.compactionThreshold;
    const thresholdVisible = showThreshold <= yMax * 1.05;
    const thresholdY = thresholdVisible
      ? padT + plotH - Math.min(1, showThreshold / yMax) * plotH
      : null;

    const yTicks = [0, 0.5, 1].map((ratio) => ({
      val: Math.round(yMax * ratio),
      y: padT + plotH - ratio * plotH,
    }));

    return { W, H, padL, padR, padT, padB, plotW, plotH, points, linePath, areaPath, yTicks, thresholdY };
  }, [trajectory, telemetry.breakdown.compactionThreshold]);

  const activePct = ((breakdown.totalActive / telemetry.contextWindow) * 100).toFixed(2);
  const barDenom =
    barScale === "window"
      ? telemetry.contextWindow
      : Math.max(1, breakdown.totalActive);

  const segments = [
    { key: "system", label: t.ctxSegSystem, value: breakdown.systemPrompt, color: "#4f46e5" },
    { key: "user", label: t.ctxSegUser, value: breakdown.user, color: "#2563eb" },
    { key: "assistant", label: t.ctxSegAssistant, value: breakdown.assistant, color: "#059669" },
    { key: "tool", label: t.ctxSegTool, value: breakdown.tool, color: "#d97706" },
  ];

  const thresholdPctOfWindow = Math.min(
    100,
    (breakdown.compactionThreshold / telemetry.contextWindow) * 100,
  );

  const jsonContent = useMemo(() => {
    if (jsonTab === "telemetry") {
      return `${JSON.stringify(telemetry, null, 2)}\n`;
    }
    return `${JSON.stringify(
      {
        model: `${snapshot.provider}/${snapshot.model}`,
        systemPromptTokens: snapshot.promptAssembly.totalTokens,
        activeMessagesCount: snapshot.messages.length,
        activeMessages: snapshot.messages.map((m) => ({
          id: m.id,
          role: m.role,
          toolName: m.toolName,
          chars: m.content.length,
          hasThinking: Boolean(m.thinking),
          preview: m.content.slice(0, 180),
        })),
      },
      null,
      2,
    )}\n`;
  }, [jsonTab, telemetry, snapshot.provider, snapshot.model, snapshot.promptAssembly.totalTokens, snapshot.messages]);

  return (
    <div className="studio-container">
      <header className="view-header">
        <div>
          <h1 className="view-title">
            <Gauge size={18} /> {t.contextPageTitle}
          </h1>
          <p className="view-subtitle">{t.contextPageSub}</p>
        </div>

        <div className="studio-controls">
          <div className="segmented-control">
            <button
              type="button"
              className={viewMode === "form" ? "active" : ""}
              onClick={() => setViewMode("form")}
            >
              <SlidersHorizontal size={13} /> {t.modeVisual}
            </button>
            <button
              type="button"
              className={viewMode === "split" ? "active" : ""}
              onClick={() => setViewMode("split")}
            >
              <Columns2 size={13} /> {t.modeSplit}
            </button>
            <button
              type="button"
              className={viewMode === "json" ? "active" : ""}
              onClick={() => setViewMode("json")}
            >
              <Code2 size={13} /> {t.modeJson}
            </button>
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-xs"
            disabled={compacting || snapshot.messages.length === 0}
            onClick={() => void handleCompact()}
          >
            <Minimize2 size={12} /> {compacting ? t.compactingBtn : t.compactBtn}
          </button>
        </div>
      </header>

      <div className={`studio-body mode-${viewMode}`}>
        {(viewMode === "form" || viewMode === "split") && (
          <div className="ctx-visual-pane">
            {/* 4 KPI Summary Cards */}
            <div className="ctx-kpi-grid">
              <div className="ctx-kpi-card">
                <span className="ctx-kpi-label">{t.ctxKpiActive}</span>
                <strong className="ctx-kpi-value tabular">
                  {formatTok(breakdown.totalActive)}{" "}
                  <span className="ctx-kpi-sub">/ {formatTok(telemetry.contextWindow)}</span>
                </strong>
                <span className="ctx-kpi-hint tabular">
                  {activePct}% · {t.ctxAvailableLabel} {formatTok(breakdown.available)}
                </span>
              </div>

              <div className="ctx-kpi-card">
                <span className="ctx-kpi-label">{t.ctxKpiThreshold}</span>
                <strong className="ctx-kpi-value tabular">
                  {formatTok(breakdown.compactionThreshold)}
                </strong>
                <span className="ctx-kpi-hint tabular">
                  {telemetry.compactionEnabled
                    ? `${t.ctxReserveLabel} ${formatTok(telemetry.reserveTokens)} tok`
                    : t.disabledLabel}
                </span>
              </div>

              <div className="ctx-kpi-card">
                <span className="ctx-kpi-label">{t.ctxKpiCache}</span>
                <strong className="ctx-kpi-value tabular">
                  {snapshot.usage.cacheHitRate !== null ? `${snapshot.usage.cacheHitRate}%` : "—"}
                </strong>
                <span className="ctx-kpi-hint tabular">
                  {snapshot.usage.cost > 0
                    ? `$${snapshot.usage.cost.toFixed(4)} · ${formatTok(snapshot.usage.total)} tok`
                    : t.ctxNoCostYet}
                </span>
              </div>

              <div className="ctx-kpi-card">
                <span className="ctx-kpi-label">{t.ctxKpiEvents}</span>
                <strong className="ctx-kpi-value tabular">
                  {trajectory.length} {t.ctxStepsUnit}
                </strong>
                <span className="ctx-kpi-hint tabular">
                  {telemetry.compactionCount} {t.ctxCompactionsUnit} · {telemetry.spilloverCount}{" "}
                  {t.ctxSpilloversUnit}
                </span>
              </div>
            </div>

            {/* Context Budget Anatomy Card */}
            <section className="surface-card">
              <div className="card-head-row">
                <div>
                  <h3>
                    <Layers size={14} /> {t.ctxAnatomyTitle}
                  </h3>
                  <p className="card-sub">{t.ctxAnatomySub}</p>
                </div>
                <div className="segmented-control">
                  <button
                    type="button"
                    className={barScale === "active" ? "active" : ""}
                    onClick={() => setBarScale("active")}
                  >
                    {t.ctxScaleActive}
                  </button>
                  <button
                    type="button"
                    className={barScale === "window" ? "active" : ""}
                    onClick={() => setBarScale("window")}
                  >
                    {t.ctxScaleWindow}
                  </button>
                </div>
              </div>

              <div className="ctx-anatomy-bar-wrap">
                <div className="ctx-anatomy-bar">
                  {segments.map((seg) => {
                    if (seg.value <= 0) return null;
                    const widthPct = Math.max(1.2, (seg.value / barDenom) * 100);
                    return (
                      <div
                        key={seg.key}
                        className="ctx-anatomy-seg"
                        style={{ width: `${widthPct}%`, background: seg.color }}
                        title={`${seg.label}: ${seg.value.toLocaleString()} tok`}
                      />
                    );
                  })}
                </div>
                {barScale === "window" && telemetry.compactionEnabled && (
                  <div
                    className="ctx-threshold-pin"
                    style={{ left: `${thresholdPctOfWindow}%` }}
                    title={`${t.ctxKpiThreshold}: ${breakdown.compactionThreshold.toLocaleString()} tok`}
                  >
                    <span>{t.ctxThresholdShort}</span>
                  </div>
                )}
              </div>

              <div className="ctx-seg-grid">
                {segments.map((seg) => {
                  const share =
                    breakdown.totalActive > 0
                      ? ((seg.value / breakdown.totalActive) * 100).toFixed(1)
                      : "0.0";
                  return (
                    <div key={seg.key} className="ctx-seg-card">
                      <div className="ctx-seg-head">
                        <span className="legend-dot" style={{ background: seg.color }} />
                        <span>{seg.label}</span>
                      </div>
                      <strong className="tabular">{seg.value.toLocaleString()} tok</strong>
                      <div className="ctx-seg-foot">
                        <span className="muted-meta tabular">{share}%</span>
                        {seg.key === "system" && (
                          <button type="button" className="inline-link" onClick={onOpenPrompt}>
                            {t.ctxInspectPromptLink}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Interactive SVG Context Evolution Trajectory Chart */}
            <section className="surface-card">
              <div className="card-head-row">
                <div>
                  <h3>
                    <Activity size={14} /> {t.ctxTrajectoryTitle}
                  </h3>
                  <p className="card-sub">{t.ctxTrajectorySub}</p>
                </div>
                {activeStep && (
                  <span className="pill pill-global tabular">
                    S{activeStep.step} · {activeStep.deltaTokens >= 0 ? "+" : ""}
                    {activeStep.deltaTokens.toLocaleString()} → {activeStep.totalTokens.toLocaleString()} tok
                  </span>
                )}
              </div>

              <div className="ctx-chart-box">
                <svg
                  className="ctx-svg"
                  viewBox={`0 0 ${chartGeom.W} ${chartGeom.H}`}
                  role="img"
                  aria-label={t.ctxTrajectoryTitle}
                >
                  <defs>
                    <linearGradient id="piflowCtxFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="#4f46e5" stopOpacity="0.01" />
                    </linearGradient>
                  </defs>

                  {/* Horizontal gridlines */}
                  {chartGeom.yTicks.map((tick) => (
                    <g key={tick.val}>
                      <line
                        x1={chartGeom.padL}
                        x2={chartGeom.W - chartGeom.padR}
                        y1={tick.y}
                        y2={tick.y}
                        className="ctx-gridline"
                      />
                      <text x={chartGeom.padL - 8} y={tick.y + 4} textAnchor="end" className="ctx-axis-text">
                        {formatTok(tick.val)}
                      </text>
                    </g>
                  ))}

                  {/* Compaction Threshold Reference */}
                  {chartGeom.thresholdY !== null && (
                    <g>
                      <line
                        x1={chartGeom.padL}
                        x2={chartGeom.W - chartGeom.padR}
                        y1={chartGeom.thresholdY}
                        y2={chartGeom.thresholdY}
                        className="ctx-threshold-line"
                      />
                      <text
                        x={chartGeom.W - chartGeom.padR}
                        y={chartGeom.thresholdY - 5}
                        textAnchor="end"
                        className="ctx-threshold-text"
                      >
                        {t.ctxThresholdShort}
                      </text>
                    </g>
                  )}

                  {/* Area & Polyline */}
                  {chartGeom.points.length > 1 && (
                    <>
                      <path d={chartGeom.areaPath} fill="url(#piflowCtxFill)" />
                      <path d={chartGeom.linePath} fill="none" className="ctx-curve" />
                    </>
                  )}

                  {/* Step Nodes */}
                  {chartGeom.points.map(({ pt, x, y }) => {
                    const isSelected = activeStep?.step === pt.step;
                    const color = pt.isError ? "#e11d48" : STEP_COLOR[pt.kind];
                    return (
                      <g
                        key={pt.step}
                        className="ctx-node-group"
                        onClick={() => setSelectedStep(pt.step)}
                      >
                        {isSelected && (
                          <circle cx={x} cy={y} r={9} fill={color} fillOpacity="0.18" />
                        )}
                        <circle
                          cx={x}
                          cy={y}
                          r={isSelected ? 5 : 3.8}
                          fill={color}
                          stroke="var(--bg-surface)"
                          strokeWidth="1.5"
                        />
                        {(chartGeom.points.length <= 12 ||
                          pt.step === 0 ||
                          pt.step === chartGeom.points.length - 1 ||
                          isSelected) && (
                          <text
                            x={x}
                            y={chartGeom.H - 8}
                            textAnchor="middle"
                            className="ctx-axis-text"
                          >
                            S{pt.step}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>

              {/* Step-by-Step Context Route List */}
              <div className="ctx-route-list">
                {trajectory.map((pt) => {
                  const isSelected = activeStep?.step === pt.step;
                  const deltaClass =
                    pt.deltaTokens < 0
                      ? "delta-down"
                      : pt.deltaTokens > 3000
                        ? "delta-heavy"
                        : "delta-up";
                  return (
                    <button
                      key={`${pt.step}-${pt.nodeId}`}
                      type="button"
                      className={`ctx-route-row ${isSelected ? "active" : ""}`}
                      onClick={() => setSelectedStep(pt.step)}
                    >
                      <span className="ctx-route-step tabular">S{pt.step}</span>
                      <span className={`dag-node-badge tone-${pt.isError ? "error" : pt.kind}`}>
                        <StepIcon kind={pt.kind} toolName={pt.toolName} />
                      </span>
                      <span className="ctx-route-label">{pt.label}</span>
                      {pt.isSpilled && <span className="pill pill-warn">spilled</span>}
                      {pt.isCompaction && (
                        <span className="pill pill-global">
                          <Sparkles size={10} /> epoch
                        </span>
                      )}
                      <span className={`ctx-route-delta tabular ${deltaClass}`}>
                        {pt.deltaTokens >= 0 ? "+" : ""}
                        {pt.deltaTokens.toLocaleString()}
                      </span>
                      <span className="ctx-route-total tabular">
                        {pt.totalTokens.toLocaleString()} tok
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {(viewMode === "json" || viewMode === "split") && (
          <div className="json-pane">
            <div className="json-toolbar">
              <div className="segmented-control">
                <button
                  type="button"
                  className={jsonTab === "telemetry" ? "active" : ""}
                  onClick={() => setJsonTab("telemetry")}
                >
                  {t.ctxJsonTelemetryTab}
                </button>
                <button
                  type="button"
                  className={jsonTab === "payload" ? "active" : ""}
                  onClick={() => setJsonTab("payload")}
                >
                  {t.ctxJsonPayloadTab}
                </button>
              </div>
              <span className="muted-meta tabular">
                {breakdown.totalActive.toLocaleString()} / {telemetry.contextWindow.toLocaleString()} tok
              </span>
            </div>

            <div className="monaco-wrapper">
              <MonacoEditor
                modelUri={`inmemory://piflow/context-${jsonTab}.json`}
                language="json"
                value={jsonContent}
                readOnly
                theme={theme}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
