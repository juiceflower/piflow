import { useEffect, useState } from "react";
import {
  Code2,
  Columns2,
  Eye,
  FileCode2,
  Layers,
  Save,
  SlidersHorizontal,
  Undo2,
} from "lucide-react";
import type { PromptLayerInfo, PromptLayerKind, RuntimeSnapshot } from "@piflow/core/types";
import { savePromptDocument, togglePromptLayer } from "../api";
import type { Messages } from "../i18n";
import { MonacoEditor } from "./MonacoEditor";

type ViewMode = "form" | "split" | "json";

const KIND_COLORS: Record<PromptLayerKind, string> = {
  base: "#4f46e5",
  system_file: "#7c3aed",
  project_file: "#059669",
  memory: "#0891b2",
  skill: "#d97706",
  tools: "#0284c7",
  compaction: "#db2777",
};

interface PromptInspectorProps {
  snapshot: RuntimeSnapshot;
  theme: "light" | "dark";
  t: Messages;
  onSnapshot: (next: RuntimeSnapshot) => void;
  onToast: (msg: string, kind?: "success" | "error" | "info") => void;
}

export function PromptInspector({
  snapshot,
  theme,
  t,
  onSnapshot,
  onToast,
}: PromptInspectorProps) {
  const { promptAssembly } = snapshot;
  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [selectedId, setSelectedId] = useState<string>(
    () => promptAssembly.layers[1]?.id || promptAssembly.layers[0]?.id || "",
  );
  const [rightMode, setRightMode] = useState<"layer" | "compiled">("layer");
  const [draft, setDraft] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const selectedLayer: PromptLayerInfo | undefined =
    promptAssembly.layers.find((l) => l.id === selectedId) ?? promptAssembly.layers[0];

  useEffect(() => {
    if (!selectedLayer) return;
    setDraft(selectedLayer.content);
    setDirty(false);
  }, [selectedLayer?.id, selectedLayer?.content]);

  async function handleToggle(layer: PromptLayerInfo) {
    try {
      const next = await togglePromptLayer(layer.id, !layer.enabled, "project");
      onSnapshot(next);
      onToast(
        `${!layer.enabled ? t.enabledLabel : t.disabledLabel}: ${layer.title}`,
        "success",
      );
    } catch (err) {
      onToast(String(err), "error");
    }
  }

  async function handleSaveMarkdown() {
    if (!selectedLayer?.editableTarget) return;
    setSaving(true);
    try {
      const next = await savePromptDocument(selectedLayer.editableTarget, draft);
      onSnapshot(next);
      setDirty(false);
      onToast(`${t.toastSaved}: ${selectedLayer.title}`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setSaving(false);
    }
  }

  const totalTokens = Math.max(1, promptAssembly.totalTokens);
  const pctOfWindow = (
    (promptAssembly.totalTokens / Math.max(1, promptAssembly.contextWindow)) *
    100
  ).toFixed(2);
  const kinds = Object.keys(t.layerKinds) as PromptLayerKind[];

  return (
    <div className="inspector-page">
      <div className="token-banner">
        <div className="token-banner-head">
          <div className="token-banner-title">
            <Layers size={16} />
            <strong>{t.promptTitle}</strong>
            <span className="pill pill-global tabular">
              {promptAssembly.totalTokens.toLocaleString()} tok · {pctOfWindow}% {t.promptWindowOf} (
              {Math.round(promptAssembly.contextWindow / 1000)}k)
            </span>
          </div>

          <div className="studio-controls">
            <div className="token-legend">
              {kinds.map((kind) => {
                const val = promptAssembly.breakdown[kind] ?? 0;
                if (val === 0) return null;
                return (
                  <span key={kind} className="legend-item">
                    <span className="legend-dot" style={{ background: KIND_COLORS[kind] }} />
                    {t.layerKinds[kind]}: <b className="tabular">{val}</b>
                  </span>
                );
              })}
            </div>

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
                <Code2 size={13} /> {t.modeSource}
              </button>
            </div>
          </div>
        </div>

        <div className="stacked-bar">
          {kinds.map((kind) => {
            const val = promptAssembly.breakdown[kind] ?? 0;
            if (val === 0) return null;
            const width = Math.max(1.5, (val / totalTokens) * 100);
            return (
              <div
                key={kind}
                className="stacked-seg"
                style={{ width: `${width}%`, background: KIND_COLORS[kind] }}
                title={`${t.layerKinds[kind]}: ${val} tokens`}
              />
            );
          })}
        </div>
      </div>

      <div className={`inspector-split mode-${viewMode}`}>
        {(viewMode === "form" || viewMode === "split") && (
          <div className="layer-list-pane">
            <div className="pane-head">
              <span>
                {t.promptLayersHeader} ({promptAssembly.layers.length})
              </span>
              <span className="muted-meta">{t.promptLayersSub}</span>
            </div>

            <div className="layer-cards">
              {promptAssembly.layers.map((layer) => {
                const isSelected = selectedLayer?.id === layer.id;
                return (
                  <div
                    key={layer.id}
                    className={`layer-card ${isSelected ? "selected" : ""} ${!layer.enabled ? "disabled" : ""}`}
                    onClick={() => {
                      setSelectedId(layer.id);
                      setRightMode("layer");
                      if (viewMode === "form") setViewMode("split");
                    }}
                  >
                    <div className="layer-card-top">
                      <div className="layer-title-group">
                        <span
                          className="legend-dot"
                          style={{ background: KIND_COLORS[layer.kind] }}
                        />
                        <strong>{layer.title}</strong>
                        {layer.editable && <span className="pill pill-project">{t.editableBadge}</span>}
                      </div>

                      <label className="toggle-switch" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={layer.enabled}
                          onChange={() => void handleToggle(layer)}
                        />
                        <span className="toggle-track" />
                      </label>
                    </div>

                    <p className="layer-desc">{layer.description}</p>

                    <div className="layer-foot">
                      <span className="muted-meta tabular">
                        {layer.tokens > 0
                          ? `${layer.tokens} tok · ${layer.charCount} ${t.charsUnit}`
                          : t.emptyLayerHint}
                      </span>
                      {layer.sourcePath && (
                        <code className="layer-path" title={layer.sourcePath}>
                          {layer.sourcePath}
                        </code>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {(viewMode === "json" || viewMode === "split") && (
          <div className="prompt-editor-pane">
            <div className="pane-head">
              <div className="segmented-control">
                <button
                  type="button"
                  className={rightMode === "layer" ? "active" : ""}
                  onClick={() => setRightMode("layer")}
                >
                  <FileCode2 size={13} />{" "}
                  {selectedLayer?.editable
                    ? `${t.editTabPrefix}: ${selectedLayer.title}`
                    : `${t.inspectTabPrefix}: ${selectedLayer?.title || ""}`}
                </button>
                <button
                  type="button"
                  className={rightMode === "compiled" ? "active" : ""}
                  onClick={() => setRightMode("compiled")}
                >
                  <Eye size={13} /> {t.compiledTab} ({promptAssembly.totalTokens} tok)
                </button>
              </div>

              {rightMode === "layer" && selectedLayer?.editable && (
                <div className="toolbar-btns">
                  {dirty && <span className="pill pill-warn">{t.unsavedBadge}</span>}
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    disabled={!dirty}
                    onClick={() => {
                      setDraft(selectedLayer.content);
                      setDirty(false);
                    }}
                  >
                    <Undo2 size={12} /> {t.revertBtn}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    disabled={!dirty || saving}
                    onClick={() => void handleSaveMarkdown()}
                  >
                    <Save size={12} /> {saving ? t.savingBtn : t.saveShortcutBtn}
                  </button>
                </div>
              )}
            </div>

            <div className="monaco-wrapper">
              {rightMode === "compiled" ? (
                <MonacoEditor
                  modelUri="inmemory://piflow/compiled-prompt.md"
                  language="markdown"
                  value={promptAssembly.compiledPrompt || t.allLayersDisabled}
                  readOnly
                  theme={theme}
                />
              ) : selectedLayer ? (
                <MonacoEditor
                  modelUri={`inmemory://piflow/layer-${selectedLayer.id.replace(/[^a-zA-Z0-9_-]/g, "_")}.md`}
                  language="markdown"
                  value={
                    selectedLayer.editable
                      ? draft
                      : selectedLayer.content || t.emptyEditableFileHint
                  }
                  readOnly={!selectedLayer.editable}
                  theme={theme}
                  onChange={(next) => {
                    if (!selectedLayer.editable) return;
                    setDraft(next);
                    setDirty(next !== selectedLayer.content);
                  }}
                  onSave={() => void handleSaveMarkdown()}
                />
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
