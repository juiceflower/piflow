import { useMemo, useState } from "react";
import { Blocks, FileJson, GitCommitHorizontal, RefreshCw, Wrench } from "lucide-react";
import type { HookRegistrationInfo, HookStage, RuntimeSnapshot } from "@piflow/core/types";
import { reloadPlugins, togglePlugin } from "../api";
import type { Messages } from "../i18n";
import { MonacoEditor } from "./MonacoEditor";

const STAGE_ORDER: HookStage[] = [
  "beforeStep",
  "beforeModelCall",
  "beforeToolExecute",
  "afterToolExecute",
  "afterTurn",
];

interface PluginsInspectorProps {
  snapshot: RuntimeSnapshot;
  theme: "light" | "dark";
  t: Messages;
  viewMode?: "form" | "split" | "json";
  embedded?: boolean;
  onSnapshot: (next: RuntimeSnapshot) => void;
  onToast: (msg: string, kind?: "success" | "error" | "info") => void;
}

export function PluginsInspector({
  snapshot,
  theme,
  t,
  viewMode = "form",
  embedded = false,
  onSnapshot,
  onToast,
}: PluginsInspectorProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);

  const hooksByStage = new Map<HookStage, HookRegistrationInfo[]>();
  for (const p of snapshot.plugins) {
    if (!p.enabled) continue;
    for (const h of p.hooks) {
      const list = hooksByStage.get(h.stage) ?? [];
      list.push(h);
      hooksByStage.set(h.stage, list);
    }
  }
  for (const list of hooksByStage.values()) {
    list.sort((a, b) => a.priority - b.priority);
  }

  const pipelineJson = useMemo(
    () =>
      `${JSON.stringify(
        {
          activePlugins: snapshot.plugins.filter((p) => p.enabled).length,
          totalPlugins: snapshot.plugins.length,
          registeredTools: snapshot.tools.map((tool) => ({
            name: tool.name,
            pluginId: tool.pluginId,
            parallelSafe: tool.isParallelSafe,
            mutatesFiles: tool.mutatesFiles,
          })),
          plugins: snapshot.plugins,
        },
        null,
        2,
      )}\n`,
    [snapshot.plugins, snapshot.tools],
  );

  async function handleToggle(pluginId: string, enabled: boolean) {
    setBusyId(pluginId);
    try {
      const next = await togglePlugin(pluginId, enabled);
      onSnapshot(next);
      onToast(`${enabled ? t.enabledLabel : t.disabledLabel}: ${pluginId}`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusyId(null);
    }
  }

  async function handleReloadAll() {
    setReloading(true);
    try {
      const next = await reloadPlugins();
      onSnapshot(next);
      onToast(t.toastReloadedPlugins, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setReloading(false);
    }
  }

  return (
    <div className="plugins-page">
      {!embedded && (
        <div className="pane-head">
          <div className="token-banner-title">
            <Blocks size={16} />
            <strong>{t.pluginsTitle}</strong>
            <span className="pill pill-global">
              {snapshot.plugins.filter((p) => p.enabled).length}/{snapshot.plugins.length}{" "}
              {t.pluginsActiveCount} · {snapshot.tools.length} {t.toolsUnit}
            </span>
          </div>

          <button
            type="button"
            className="btn btn-secondary"
            disabled={reloading}
            onClick={() => void handleReloadAll()}
          >
            <RefreshCw size={13} className={reloading ? "spin" : ""} /> {t.hotReloadBtn}
          </button>
        </div>
      )}

      <div className={`studio-body mode-${viewMode}`}>
        {(viewMode === "form" || viewMode === "split") && (
          <div className="plugins-scroll">
            <section className="pipeline-section">
              <h3>
                <GitCommitHorizontal size={15} /> {t.pipelineTitle}
              </h3>
              <p className="card-sub">{t.pipelineDesc}</p>

              <div className="pipeline-stages">
                {STAGE_ORDER.map((stageId) => {
                  const info = t.hookStages[stageId];
                  const mounted = hooksByStage.get(stageId) ?? [];
                  return (
                    <div key={stageId} className="stage-card">
                      <div className="stage-name">
                        <code>{info.label}</code>
                        <span className="count-badge">{mounted.length}</span>
                      </div>
                      <p className="stage-desc">{info.desc}</p>
                      {mounted.length === 0 ? (
                        <div className="stage-empty">{t.passThrough}</div>
                      ) : (
                        <div className="stage-hooks">
                          {mounted.map((h) => (
                            <div key={h.id} className="hook-chip">
                              <span className="hook-prio">P{h.priority}</span>
                              <span className="hook-label">{h.label}</span>
                              <code className="hook-plugin">{h.pluginId}</code>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="pipeline-section">
              <h3>
                {t.mountedPluginsTitle} ({snapshot.plugins.length})
              </h3>
              <div className="plugins-grid">
                {snapshot.plugins.map((plugin) => (
                  <div
                    key={plugin.id}
                    className={`plugin-card ${plugin.enabled ? "enabled" : "disabled"}`}
                  >
                    <div className="plugin-card-top">
                      <div>
                        <strong>{plugin.name}</strong>
                        <div className="plugin-meta-row">
                          <code>{plugin.id}</code>
                          <span className="muted-meta">v{plugin.version}</span>
                          {plugin.builtin && <span className="pill pill-default">{t.builtinBadge}</span>}
                        </div>
                      </div>
                      <label className="toggle-switch">
                        <input
                          type="checkbox"
                          checked={plugin.enabled}
                          disabled={busyId === plugin.id}
                          onChange={(e) => void handleToggle(plugin.id, e.target.checked)}
                        />
                        <span className="toggle-track" />
                      </label>
                    </div>

                    <p className="setting-desc">{plugin.description}</p>

                    {plugin.tools.length > 0 && (
                      <div className="plugin-badges">
                        <span className="muted-meta">
                          <Wrench size={11} /> Tools:
                        </span>
                        {plugin.tools.map((toolName) => (
                          <code key={toolName} className="key-chip">
                            {toolName}
                          </code>
                        ))}
                      </div>
                    )}

                    {plugin.promptLayers.length > 0 && (
                      <div className="plugin-badges">
                        <span className="muted-meta">{t.promptLayersLabel}</span>
                        {plugin.promptLayers.map((l) => (
                          <span key={l} className="pill pill-project">
                            {l}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {(viewMode === "json" || viewMode === "split") && (
          <div className="json-pane">
            <div className="json-toolbar">
              <div className="json-file-info">
                <FileJson size={14} className="json-icon" />
                <span className="json-path">PluginHost · Waterfall Pipeline & Tool Schemas (JSON)</span>
              </div>
            </div>
            <div className="monaco-wrapper">
              <MonacoEditor
                modelUri="inmemory://piflow/plugins-pipeline.json"
                language="json"
                value={pipelineJson}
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
