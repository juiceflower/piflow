import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Code2,
  Columns2,
  FileJson,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { ApiRequestError, saveRawSettings, updateSettingsField } from "../api";
import type {
  JsonSchemaProperty,
  SettingsDiagnostic,
  SettingsGroupMeta,
  SettingsInspection,
  SettingsScope,
  SettingsSource,
  SettingsViewScope,
} from "../types";
import { MonacoJsonEditor, type MonacoJsonEditorHandle } from "./MonacoJsonEditor";

type ViewMode = "form" | "split" | "json";

interface SettingFieldDescriptor {
  path: string;
  key: string;
  group: string;
  order: number;
  title: string;
  description: string;
  kind: "boolean" | "enum" | "integer" | "string" | "nullable-string" | "key-value";
  enumValues?: string[];
  suggestions?: string[];
  minimum?: number;
  maximum?: number;
  unit?: string;
  placeholder?: string;
  globalOnly: boolean;
  defaultValue: unknown;
}

const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

function getNestedValue(obj: Record<string, unknown>, dottedPath: string): unknown {
  let cur: unknown = obj;
  for (const seg of dottedPath.split(".")) {
    if (!cur || typeof cur !== "object" || !(seg in (cur as Record<string, unknown>))) {
      return undefined;
    }
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

function resolvePropKind(prop: JsonSchemaProperty): SettingFieldDescriptor["kind"] {
  if (prop["x-widget"] === "key-value" || prop.type === "object") {
    return "key-value";
  }
  if (prop.enum && prop.enum.length > 0) {
    return "enum";
  }
  if (prop.type === "boolean") {
    return "boolean";
  }
  if (prop.type === "integer" || prop.type === "number") {
    return "integer";
  }
  if (prop.anyOf && prop.anyOf.some((branch) => branch.type === "null")) {
    return "nullable-string";
  }
  return "string";
}

function extractDescriptors(inspection: SettingsInspection): SettingFieldDescriptor[] {
  const { schema, defaults, privilegedKeys } = inspection;
  const privilegedSet = new Set(privilegedKeys);
  const fields: SettingFieldDescriptor[] = [];

  for (const [key, prop] of Object.entries(schema.properties || {})) {
    if (prop["x-hidden"] || key === "$schema") continue;

    if (prop.$ref && schema.$defs) {
      const defName = prop.$ref.split("/").pop() || "";
      const defObj = schema.$defs[defName];
      const subProps = defObj?.properties || {};
      for (const [subKey, subProp] of Object.entries(subProps)) {
        const dotted = `${key}.${subKey}`;
        fields.push({
          path: dotted,
          key: subKey,
          group: subProp["x-group"] || prop["x-group"] || "general",
          order: subProp["x-order"] ?? 100,
          title: subProp.title || dotted,
          description: subProp.description || "",
          kind: resolvePropKind(subProp),
          enumValues: subProp.enum,
          suggestions: subProp["x-suggestions"],
          minimum: subProp.minimum,
          maximum: subProp.maximum,
          unit: subProp["x-unit"],
          placeholder: subProp["x-placeholder"],
          globalOnly: privilegedSet.has(key) || subProp["x-scope"] === "global",
          defaultValue: getNestedValue(defaults, dotted),
        });
      }
      continue;
    }

    fields.push({
      path: key,
      key,
      group: prop["x-group"] || "general",
      order: prop["x-order"] ?? 100,
      title: prop.title || key,
      description: prop.description || "",
      kind: resolvePropKind(prop),
      enumValues: prop.enum,
      suggestions: prop["x-suggestions"],
      minimum: prop.minimum,
      maximum: prop.maximum,
      unit: prop["x-unit"],
      placeholder: prop["x-placeholder"],
      globalOnly: privilegedSet.has(key) || prop["x-scope"] === "global",
      defaultValue: getNestedValue(defaults, key),
    });
  }

  return fields.sort((a, b) => a.order - b.order);
}

function countModifiedInLayer(data: Record<string, unknown>): number {
  let count = 0;
  for (const [k, v] of Object.entries(data)) {
    if (k === "$schema") continue;
    if (k === "compaction" && v && typeof v === "object" && !Array.isArray(v)) {
      count += Object.keys(v as Record<string, unknown>).length;
    } else {
      count += 1;
    }
  }
  return count;
}

interface SettingsStudioProps {
  inspection: SettingsInspection;
  theme: "dark" | "light";
  externalUpdateNotice: string | null;
  onClearExternalNotice: () => void;
  onInspectionChange: (next: SettingsInspection) => void;
  onToast: (message: string, kind?: "success" | "error" | "info") => void;
}

export function SettingsStudio({
  inspection,
  theme,
  externalUpdateNotice,
  onClearExternalNotice,
  onInspectionChange,
  onToast,
}: SettingsStudioProps) {
  const [viewScope, setViewScope] = useState<SettingsViewScope>("global");
  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [searchQuery, setSearchQuery] = useState("");
  const [modifiedOnly, setModifiedOnly] = useState(false);
  const [activeGroup, setActiveGroup] = useState<string>("all");
  const [savingPath, setSavingPath] = useState<string | null>(null);

  // Per-scope Monaco raw draft state
  const [rawDrafts, setRawDrafts] = useState<Record<SettingsScope, string>>({
    global: inspection.layers.global.rawText,
    project: inspection.layers.project.rawText,
  });
  const [dirtyScopes, setDirtyScopes] = useState<Record<SettingsScope, boolean>>({
    global: false,
    project: false,
  });
  const [staleDiskScopes, setStaleDiskScopes] = useState<Record<SettingsScope, boolean>>({
    global: false,
    project: false,
  });
  const [saveDiagnostics, setSaveDiagnostics] = useState<SettingsDiagnostic[]>([]);
  const [isSavingRaw, setIsSavingRaw] = useState(false);

  // Key-value input drafts for modelThinkingLevels
  const [newMapKey, setNewMapKey] = useState("");
  const [newMapVal, setNewMapVal] = useState("medium");

  const editorRef = useRef<MonacoJsonEditorHandle | null>(null);

  // Sync incoming server snapshots into clean Monaco buffers; flag stale banner if user has unsaved edits
  useEffect(() => {
    for (const scope of ["global", "project"] as const) {
      const serverRaw = inspection.layers[scope].rawText;
      setRawDrafts((prev) => {
        if (dirtyScopes[scope]) {
          if (prev[scope] !== serverRaw) {
            setStaleDiskScopes((s) => ({ ...s, [scope]: true }));
          }
          return prev;
        }
        if (prev[scope] === serverRaw) return prev;
        return { ...prev, [scope]: serverRaw };
      });
    }
  }, [inspection.layers.global.rawText, inspection.layers.project.rawText]);

  const groups: SettingsGroupMeta[] = useMemo(() => {
    const rawGroups = inspection.schema["x-piflow-groups"] || [];
    return [...rawGroups].sort((a, b) => a.order - b.order);
  }, [inspection.schema]);

  const descriptors = useMemo(() => extractDescriptors(inspection), [inspection]);

  const editableScope: SettingsScope | null = viewScope === "effective" ? null : viewScope;
  const activeLayer = editableScope ? inspection.layers[editableScope] : null;
  const activeLayerData = activeLayer ? activeLayer.data : inspection.effective;

  const globalModCount = useMemo(
    () => countModifiedInLayer(inspection.layers.global.data),
    [inspection.layers.global.data],
  );
  const projectModCount = useMemo(
    () => countModifiedInLayer(inspection.layers.project.data),
    [inspection.layers.project.data],
  );

  const filteredDescriptors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return descriptors.filter((field) => {
      if (activeGroup !== "all" && field.group !== activeGroup) return false;
      if (modifiedOnly) {
        if (viewScope === "effective") {
          if (inspection.sources[field.path] === "default") return false;
        } else {
          const valInLayer = getNestedValue(inspection.layers[viewScope].data, field.path);
          if (valInLayer === undefined) return false;
        }
      }
      if (!q) return true;
      return (
        field.title.toLowerCase().includes(q) ||
        field.path.toLowerCase().includes(q) ||
        field.description.toLowerCase().includes(q) ||
        field.group.toLowerCase().includes(q)
      );
    });
  }, [descriptors, activeGroup, modifiedOnly, searchQuery, viewScope, inspection]);

  const groupedFields = useMemo(() => {
    const map = new Map<string, SettingFieldDescriptor[]>();
    for (const field of filteredDescriptors) {
      const list = map.get(field.group) || [];
      list.push(field);
      map.set(field.group, list);
    }
    return map;
  }, [filteredDescriptors]);

  const effectiveJsonText = useMemo(
    () => `${JSON.stringify(inspection.effective, null, 2)}\n`,
    [inspection.effective],
  );

  const currentEditorText =
    viewScope === "effective" ? effectiveJsonText : rawDrafts[viewScope];
  const currentModelUri = `inmemory://piflow/settings-${viewScope}.json`;
  const currentIsDirty = editableScope ? dirtyScopes[editableScope] : false;
  const currentStale = editableScope ? staleDiskScopes[editableScope] : false;

  const activeDiagnostics: SettingsDiagnostic[] = useMemo(() => {
    if (saveDiagnostics.length > 0) return saveDiagnostics;
    if (activeLayer) return activeLayer.diagnostics;
    return [
      ...inspection.layers.global.diagnostics,
      ...inspection.layers.project.diagnostics,
    ];
  }, [saveDiagnostics, activeLayer, inspection.layers]);

  async function handleFieldSave(fieldPath: string, value: unknown, unset = false) {
    if (!editableScope) return;
    setSavingPath(fieldPath);
    setSaveDiagnostics([]);
    try {
      const next = await updateSettingsField(editableScope, fieldPath, value, unset);
      onInspectionChange(next);
      setRawDrafts((prev) => ({
        ...prev,
        [editableScope]: next.layers[editableScope].rawText,
      }));
      setDirtyScopes((prev) => ({ ...prev, [editableScope]: false }));
      setStaleDiskScopes((prev) => ({ ...prev, [editableScope]: false }));
      onToast(
        unset
          ? `Reset '${fieldPath}' in ${editableScope === "global" ? "User" : "Workspace"} settings`
          : `Saved '${fieldPath}'`,
        "success",
      );
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.data.diagnostics?.length) {
          setSaveDiagnostics(err.data.diagnostics);
        }
        onToast(err.message, "error");
      } else {
        onToast(String(err), "error");
      }
    } finally {
      setSavingPath(null);
    }
  }

  async function handleSaveRaw() {
    if (!editableScope) return;
    setIsSavingRaw(true);
    setSaveDiagnostics([]);
    try {
      const next = await saveRawSettings(editableScope, rawDrafts[editableScope]);
      onInspectionChange(next);
      setRawDrafts((prev) => ({
        ...prev,
        [editableScope]: next.layers[editableScope].rawText,
      }));
      setDirtyScopes((prev) => ({ ...prev, [editableScope]: false }));
      setStaleDiskScopes((prev) => ({ ...prev, [editableScope]: false }));
      onToast(
        `Saved ${editableScope === "global" ? "User" : "Workspace"} settings.json`,
        "success",
      );
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setSaveDiagnostics(err.data.diagnostics || []);
        onToast(err.message, "error");
      } else {
        onToast(String(err), "error");
      }
    } finally {
      setIsSavingRaw(false);
    }
  }

  function handleRevertRaw() {
    if (!editableScope) return;
    setRawDrafts((prev) => ({
      ...prev,
      [editableScope]: inspection.layers[editableScope].rawText,
    }));
    setDirtyScopes((prev) => ({ ...prev, [editableScope]: false }));
    setStaleDiskScopes((prev) => ({ ...prev, [editableScope]: false }));
    setSaveDiagnostics([]);
  }

  function handleInsertSchemaRef() {
    if (!editableScope) return;
    const schemaUrl = inspection.schema.$id;
    if (!schemaUrl) return;
    try {
      const parsed = rawDrafts[editableScope].trim()
        ? (JSON.parse(rawDrafts[editableScope]) as Record<string, unknown>)
        : {};
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const nextObj = { $schema: schemaUrl, ...parsed };
        const nextText = `${JSON.stringify(nextObj, null, 2)}\n`;
        setRawDrafts((prev) => ({ ...prev, [editableScope]: nextText }));
        setDirtyScopes((prev) => ({ ...prev, [editableScope]: true }));
        onToast("Inserted $schema header — press Ctrl+S to save", "info");
      }
    } catch {
      onToast("Fix JSON syntax errors before inserting $schema", "error");
    }
  }

  function renderSourceBadge(source: SettingsSource) {
    if (source === "project") {
      return <span className="pill pill-project">Workspace</span>;
    }
    if (source === "global") {
      return <span className="pill pill-global">User</span>;
    }
    return <span className="pill pill-default">Default</span>;
  }

  function renderFieldControl(field: SettingFieldDescriptor) {
    const isReadOnly = viewScope === "effective" || (viewScope === "project" && field.globalOnly);
    const effectiveVal = getNestedValue(inspection.effective, field.path);
    const layerVal = editableScope ? getNestedValue(activeLayerData, field.path) : effectiveVal;
    const displayVal = layerVal !== undefined ? layerVal : effectiveVal;
    const isBusy = savingPath === field.path;

    if (field.kind === "boolean") {
      const checked = Boolean(displayVal);
      return (
        <label className={`toggle-switch ${isReadOnly ? "is-disabled" : ""}`}>
          <input
            type="checkbox"
            checked={checked}
            disabled={isReadOnly || isBusy}
            onChange={(e) => void handleFieldSave(field.path, e.target.checked)}
          />
          <span className="toggle-track" />
          <span className="toggle-label">{checked ? "Enabled" : "Disabled"}</span>
        </label>
      );
    }

    if (field.kind === "enum" && field.enumValues) {
      const strVal = String(displayVal ?? field.defaultValue ?? "");
      return (
        <div className="enum-control">
          <select
            className="input-select"
            value={strVal}
            disabled={isReadOnly || isBusy}
            onChange={(e) => void handleFieldSave(field.path, e.target.value)}
          >
            {field.enumValues.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>
      );
    }

    if (field.kind === "integer") {
      return (
        <NumberSettingInput
          value={Number(displayVal ?? field.defaultValue ?? 0)}
          min={field.minimum}
          max={field.maximum}
          unit={field.unit}
          disabled={isReadOnly || isBusy}
          onCommit={(num) => void handleFieldSave(field.path, num)}
        />
      );
    }

    if (field.kind === "key-value") {
      const record =
        displayVal && typeof displayVal === "object" && !Array.isArray(displayVal)
          ? (displayVal as Record<string, string>)
          : {};
      const entries = Object.entries(record);

      return (
        <div className="kv-editor">
          {entries.length === 0 ? (
            <div className="kv-empty">No per-model thinking overrides configured.</div>
          ) : (
            <div className="kv-list">
              {entries.map(([k, v]) => (
                <div key={k} className="kv-row">
                  <code className="kv-key">{k}</code>
                  <select
                    className="input-select input-compact"
                    value={String(v)}
                    disabled={isReadOnly || isBusy}
                    onChange={(e) => {
                      const nextMap = { ...record, [k]: e.target.value };
                      void handleFieldSave(field.path, nextMap);
                    }}
                  >
                    {THINKING_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    ))}
                  </select>
                  {!isReadOnly && (
                    <button
                      type="button"
                      className="icon-btn"
                      title="Remove override"
                      onClick={() => {
                        const nextMap = { ...record };
                        delete nextMap[k];
                        if (Object.keys(nextMap).length === 0) {
                          void handleFieldSave(field.path, null, true);
                        } else {
                          void handleFieldSave(field.path, nextMap);
                        }
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {!isReadOnly && (
            <div className="kv-add-row">
              <input
                type="text"
                className="input-text"
                placeholder="provider/model (e.g. deepseek/deepseek-r1)"
                value={newMapKey}
                onChange={(e) => setNewMapKey(e.target.value)}
              />
              <select
                className="input-select input-compact"
                value={newMapVal}
                onChange={(e) => setNewMapVal(e.target.value)}
              >
                {THINKING_LEVELS.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {lvl}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!newMapKey.trim() || isBusy}
                onClick={() => {
                  const keyClean = newMapKey.trim();
                  if (!keyClean) return;
                  const nextMap = { ...record, [keyClean]: newMapVal };
                  setNewMapKey("");
                  void handleFieldSave(field.path, nextMap);
                }}
              >
                <Plus size={14} /> Add
              </button>
            </div>
          )}
        </div>
      );
    }

    // String or nullable-string (with optional suggestion pills such as dark / light theme)
    return (
      <StringSettingInput
        value={displayVal === null || displayVal === undefined ? "" : String(displayVal)}
        nullable={field.kind === "nullable-string"}
        placeholder={field.placeholder}
        suggestions={field.suggestions}
        disabled={isReadOnly || isBusy}
        onCommit={(val) => void handleFieldSave(field.path, val)}
      />
    );
  }

  return (
    <div className="studio-container">
      {/* Top Settings Toolbar */}
      <div className="studio-header">
        <div className="scope-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={viewScope === "global"}
            className={`scope-tab ${viewScope === "global" ? "active" : ""}`}
            onClick={() => {
              setViewScope("global");
              setSaveDiagnostics([]);
            }}
          >
            <span>User</span>
            <span className="scope-sub">~/.piflow</span>
            {globalModCount > 0 && <span className="count-badge">{globalModCount}</span>}
            {dirtyScopes.global && <span className="dirty-dot" title="Unsaved JSON edits" />}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={viewScope === "project"}
            className={`scope-tab ${viewScope === "project" ? "active" : ""}`}
            onClick={() => {
              setViewScope("project");
              setSaveDiagnostics([]);
            }}
          >
            <span>Workspace</span>
            <span className="scope-sub">.piflow</span>
            {projectModCount > 0 && <span className="count-badge">{projectModCount}</span>}
            {dirtyScopes.project && <span className="dirty-dot" title="Unsaved JSON edits" />}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={viewScope === "effective"}
            className={`scope-tab ${viewScope === "effective" ? "active" : ""}`}
            onClick={() => {
              setViewScope("effective");
              setSaveDiagnostics([]);
            }}
          >
            <span>Effective</span>
            <span className="scope-sub">Merged</span>
          </button>
        </div>

        <div className="studio-controls">
          <div className="search-box">
            <Search size={14} className="search-icon" />
            <input
              type="text"
              placeholder="Search settings (e.g. model, compaction, proxy)..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSearchQuery("")}
                title="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>

          <button
            type="button"
            className={`chip-btn ${modifiedOnly ? "active" : ""}`}
            onClick={() => setModifiedOnly((v) => !v)}
            title="Show only modified settings"
          >
            Modified only
          </button>

          <div className="segmented-control" aria-label="View Mode">
            <button
              type="button"
              className={viewMode === "form" ? "active" : ""}
              onClick={() => setViewMode("form")}
              title="UI Form only"
            >
              <SlidersHorizontal size={14} /> Form
            </button>
            <button
              type="button"
              className={viewMode === "split" ? "active" : ""}
              onClick={() => setViewMode("split")}
              title="Form + Raw JSON live side-by-side"
            >
              <Columns2 size={14} /> Split
            </button>
            <button
              type="button"
              className={viewMode === "json" ? "active" : ""}
              onClick={() => setViewMode("json")}
              title="Raw JSON Editor only"
            >
              <Code2 size={14} /> JSON
            </button>
          </div>
        </div>
      </div>

      {/* External disk change banner */}
      {externalUpdateNotice && (
        <div className="info-banner">
          <Sparkles size={14} />
          <span>{externalUpdateNotice}</span>
          <button type="button" className="icon-btn" onClick={onClearExternalNotice}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* Main Split / Single Body */}
      <div className={`studio-body mode-${viewMode}`}>
        {/* Left: Visual Form Pane */}
        {(viewMode === "form" || viewMode === "split") && (
          <div className="form-pane">
            <div className="toc-rail">
              <button
                type="button"
                className={`toc-item ${activeGroup === "all" ? "active" : ""}`}
                onClick={() => setActiveGroup("all")}
              >
                All Settings
                <span className="toc-count">{descriptors.length}</span>
              </button>
              {groups.map((grp) => {
                const count = descriptors.filter((f) => f.group === grp.id).length;
                return (
                  <button
                    key={grp.id}
                    type="button"
                    className={`toc-item ${activeGroup === grp.id ? "active" : ""}`}
                    onClick={() => setActiveGroup(grp.id)}
                  >
                    <span>{grp.title}</span>
                    <span className="toc-count">{count}</span>
                  </button>
                );
              })}
            </div>

            <div className="form-scroll">
              {viewScope === "effective" && (
                <div className="scope-hint-card">
                  <strong>Effective Merged Configuration (Read-Only)</strong> — Resolved in order:
                  <code>Built-in Defaults</code> → <code>User (~/.piflow/settings.json)</code> →{" "}
                  <code>Workspace (.piflow/settings.json)</code>. Switch to <b>User</b> or{" "}
                  <b>Workspace</b> to edit sparse overrides.
                </div>
              )}

              {filteredDescriptors.length === 0 ? (
                <div className="empty-state">
                  <p>No settings match your current filter.</p>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setSearchQuery("");
                      setModifiedOnly(false);
                      setActiveGroup("all");
                    }}
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                groups.map((grp) => {
                  const groupFields = groupedFields.get(grp.id);
                  if (!groupFields || groupFields.length === 0) return null;

                  return (
                    <section key={grp.id} className="settings-section">
                      <header className="section-header">
                        <h2>{grp.title}</h2>
                        <p>{grp.description}</p>
                      </header>

                      <div className="field-list">
                        {groupFields.map((field) => {
                          const source = inspection.sources[field.path] || "default";
                          const isSetInCurrentScope =
                            editableScope !== null &&
                            getNestedValue(inspection.layers[editableScope].data, field.path) !==
                              undefined;
                          const isLockedInWorkspace =
                            viewScope === "project" && field.globalOnly;

                          const accentClass = isSetInCurrentScope
                            ? viewScope === "project"
                              ? "modified-project"
                              : "modified-global"
                            : viewScope === "effective" && source !== "default"
                              ? `modified-${source}`
                              : "";

                          return (
                            <div
                              key={field.path}
                              className={`setting-card ${accentClass} ${isLockedInWorkspace ? "is-locked" : ""}`}
                            >
                              <div className="setting-card-top">
                                <div className="setting-title-row">
                                  <span className="setting-title">{field.title}</span>
                                  <button
                                    type="button"
                                    className="key-chip"
                                    title="Locate key in Raw JSON editor"
                                    onClick={() => {
                                      if (viewMode === "form") setViewMode("split");
                                      setTimeout(() => editorRef.current?.focusKey(field.path), 50);
                                    }}
                                  >
                                    {field.path}
                                  </button>
                                </div>

                                <div className="setting-badges">
                                  {field.globalOnly && (
                                    <span
                                      className="pill pill-lock"
                                      title="Privileged setting: restricted to User (~/.piflow/settings.json)"
                                    >
                                      <Lock size={11} /> User Only
                                    </span>
                                  )}
                                  {renderSourceBadge(source)}
                                  {isSetInCurrentScope && editableScope && (
                                    <button
                                      type="button"
                                      className="reset-btn"
                                      title={`Remove override from ${editableScope} settings.json`}
                                      disabled={savingPath === field.path}
                                      onClick={() => void handleFieldSave(field.path, null, true)}
                                    >
                                      <RotateCcw size={12} /> Reset
                                    </button>
                                  )}
                                </div>
                              </div>

                              <p className="setting-desc">{field.description}</p>

                              {isLockedInWorkspace ? (
                                <div className="locked-note">
                                  <Lock size={13} />
                                  <span>
                                    Security policy locks <code>{field.path}</code> to{" "}
                                    <button
                                      type="button"
                                      className="inline-link"
                                      onClick={() => setViewScope("global")}
                                    >
                                      User settings
                                    </button>
                                    .
                                  </span>
                                </div>
                              ) : (
                                <div className="setting-control">{renderFieldControl(field)}</div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Right: Monaco Raw JSON Editor Pane */}
        {(viewMode === "json" || viewMode === "split") && (
          <div className="json-pane">
            <div className="json-toolbar">
              <div className="json-file-info">
                <FileJson size={14} className="json-icon" />
                <span className="json-path" title={activeLayer?.path || "Effective merged JSON"}>
                  {activeLayer ? activeLayer.path : "Effective Merged Settings (Read-Only)"}
                </span>
                {activeLayer && !activeLayer.exists && (
                  <span className="pill pill-muted">Not created yet</span>
                )}
                {currentIsDirty && <span className="pill pill-warn">Unsaved</span>}
              </div>

              <div className="json-actions">
                {editableScope && (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      title="Insert $schema URL for external VS Code IntelliSense"
                      onClick={handleInsertSchemaRef}
                    >
                      +$schema
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      title="Format JSON document"
                      onClick={() => editorRef.current?.format()}
                    >
                      Format
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={!currentIsDirty && !currentStale}
                      onClick={handleRevertRaw}
                      title="Revert unsaved edits"
                    >
                      <Undo2 size={13} /> Revert
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!currentIsDirty || isSavingRaw}
                      onClick={() => void handleSaveRaw()}
                      title="Save Raw JSON (Ctrl+S)"
                    >
                      {isSavingRaw ? (
                        "Saving..."
                      ) : (
                        <>
                          <Save size={13} /> Save
                        </>
                      )}
                    </button>
                  </>
                )}
              </div>
            </div>

            {currentStale && editableScope && (
              <div className="stale-banner">
                <AlertTriangle size={14} />
                <span>
                  This file changed externally on disk while you have unsaved edits.
                </span>
                <button type="button" className="btn btn-secondary" onClick={handleRevertRaw}>
                  Reload from Disk
                </button>
              </div>
            )}

            <div className="monaco-wrapper">
              <MonacoJsonEditor
                ref={editorRef}
                modelUri={currentModelUri}
                value={currentEditorText}
                schema={inspection.schema}
                readOnly={viewScope === "effective"}
                theme={theme}
                onChange={(nextText) => {
                  if (!editableScope) return;
                  setRawDrafts((prev) => ({ ...prev, [editableScope]: nextText }));
                  const isDiff = nextText !== inspection.layers[editableScope].rawText;
                  setDirtyScopes((prev) => ({ ...prev, [editableScope]: isDiff }));
                  if (!isDiff) {
                    setSaveDiagnostics([]);
                  }
                }}
                onSave={() => void handleSaveRaw()}
              />
            </div>

            {/* Structured Diagnostics Bar */}
            {activeDiagnostics.length > 0 && (
              <div className="diagnostics-panel">
                <div className="diagnostics-header">
                  <AlertTriangle size={13} />
                  <span>
                    {activeDiagnostics.length} diagnostic
                    {activeDiagnostics.length > 1 ? "s" : ""}
                  </span>
                </div>
                <ul className="diagnostics-list">
                  {activeDiagnostics.map((d, idx) => (
                    <li
                      key={`${d.code}-${idx}`}
                      className={`diag-item diag-${d.severity}`}
                      onClick={() => {
                        if (d.line) {
                          editorRef.current?.revealLine(d.line, d.column || 1);
                        } else if (d.path) {
                          editorRef.current?.focusKey(d.path);
                        }
                      }}
                    >
                      <span className="diag-code">{d.code}</span>
                      {d.path && <code className="diag-path">{d.path}</code>}
                      <span className="diag-msg">{d.message}</span>
                      {d.line && (
                        <span className="diag-loc">
                          Ln {d.line}
                          {d.column ? `, Col ${d.column}` : ""}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface NumberSettingInputProps {
  value: number;
  min?: number;
  max?: number;
  unit?: string;
  disabled: boolean;
  onCommit: (next: number) => void;
}

function NumberSettingInput({
  value,
  min,
  max,
  unit,
  disabled,
  onCommit,
}: NumberSettingInputProps) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const parsed = Number(draft);
  const isDirty = draft.trim() !== "" && !Number.isNaN(parsed) && parsed !== value;

  function commit() {
    if (!isDirty) return;
    onCommit(Math.trunc(parsed));
  }

  return (
    <div className="input-inline">
      <input
        type="number"
        className="input-text input-number"
        value={draft}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
      />
      {unit && <span className="input-unit">{unit}</span>}
      {isDirty && !disabled && (
        <button type="button" className="btn btn-primary btn-xs" onClick={commit}>
          <Check size={12} /> Apply
        </button>
      )}
    </div>
  );
}

interface StringSettingInputProps {
  value: string;
  nullable: boolean;
  placeholder?: string;
  suggestions?: string[];
  disabled: boolean;
  onCommit: (next: string | null) => void;
}

function StringSettingInput({
  value,
  nullable,
  placeholder,
  suggestions,
  disabled,
  onCommit,
}: StringSettingInputProps) {
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const isDirty = draft !== value;

  function commit() {
    if (!isDirty) return;
    const trimmed = draft.trim();
    if (nullable && trimmed === "") {
      onCommit(null);
    } else {
      onCommit(trimmed);
    }
  }

  return (
    <div className="string-setting-wrap">
      {suggestions && suggestions.length > 0 && (
        <div className="suggestion-pills">
          {suggestions.map((item) => (
            <button
              key={item}
              type="button"
              disabled={disabled}
              className={`chip-btn ${value === item ? "active" : ""}`}
              onClick={() => onCommit(item)}
            >
              {item}
            </button>
          ))}
        </div>
      )}
      <div className="input-inline">
        <input
          type="text"
          className="input-text"
          value={draft}
          placeholder={placeholder || (nullable ? "(unset)" : "")}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
          }}
        />
        {isDirty && !disabled && (
          <button type="button" className="btn btn-primary btn-xs" onClick={commit}>
            <Check size={12} /> Apply
          </button>
        )}
      </div>
    </div>
  );
}
