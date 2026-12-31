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
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import type {
  PermissionRule,
  RuntimeSnapshot,
  SettingsDiagnostic,
  SettingsScope,
  SettingsSource,
} from "@piflow/core/types";
import { ApiError, saveRawSettings, updateSettingField } from "../api";
import type { Messages } from "../i18n";
import { MonacoEditor, type MonacoEditorHandle } from "./MonacoEditor";

type ViewScope = SettingsScope | "effective";
type ViewMode = "form" | "split" | "json";

interface SchemaProp {
  type?: string | string[];
  title?: string;
  description?: string;
  enum?: string[];
  anyOf?: SchemaProp[];
  minimum?: number;
  maximum?: number;
  properties?: Record<string, SchemaProp>;
  "x-group"?: string;
  "x-scope"?: "global" | "both";
  "x-order"?: number;
  "x-widget"?: string;
  "x-unit"?: string;
  "x-placeholder"?: string;
  "x-suggestions"?: string[];
  "x-hidden"?: boolean;
}

interface FieldDesc {
  path: string;
  group: string;
  order: number;
  title: string;
  description: string;
  kind:
    | "boolean"
    | "enum"
    | "integer"
    | "string"
    | "nullable-string"
    | "key-value"
    | "permission-rules"
    | "string-list";
  enumValues?: string[];
  suggestions?: string[];
  min?: number;
  max?: number;
  unit?: string;
  placeholder?: string;
  globalOnly: boolean;
}

const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

function getNested(obj: Record<string, unknown>, dotted: string): unknown {
  let cur: unknown = obj;
  for (const seg of dotted.split(".")) {
    if (!cur || typeof cur !== "object" || !(seg in (cur as Record<string, unknown>))) {
      return undefined;
    }
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

function resolveKind(prop: SchemaProp): FieldDesc["kind"] {
  if (prop["x-widget"] === "permission-rules") return "permission-rules";
  if (prop["x-widget"] === "key-value") return "key-value";
  if (prop["x-widget"] === "string-list") return "string-list";
  if (prop.enum?.length) return "enum";
  if (prop.type === "boolean") return "boolean";
  if (prop.type === "integer" || prop.type === "number") return "integer";
  if (
    (Array.isArray(prop.type) && prop.type.includes("null")) ||
    prop.anyOf?.some((b) => b.type === "null")
  ) {
    return "nullable-string";
  }
  return "string";
}

function extractFields(snapshot: RuntimeSnapshot, t: Messages): FieldDesc[] {
  const { schema, privilegedKeys } = snapshot.settings;
  const privSet = new Set(privilegedKeys);
  const props = (schema.properties ?? {}) as Record<string, SchemaProp>;
  const out: FieldDesc[] = [];

  for (const [key, prop] of Object.entries(props)) {
    if (key === "$schema" || prop["x-hidden"]) continue;
    if (key === "compaction" && prop.properties) {
      for (const [ck, cprop] of Object.entries(prop.properties)) {
        const pathKey = `compaction.${ck}`;
        const loc = t.settingsFields[pathKey];
        out.push({
          path: pathKey,
          group: cprop["x-group"] || "compaction",
          order: cprop["x-order"] ?? 25,
          title: loc?.title || cprop.title || ck,
          description: loc?.description || cprop.description || "",
          kind: resolveKind(cprop),
          min: cprop.minimum,
          max: cprop.maximum,
          unit: cprop["x-unit"],
          globalOnly: false,
        });
      }
      continue;
    }

    const loc = t.settingsFields[key];
    out.push({
      path: key,
      group: prop["x-group"] || "general",
      order: prop["x-order"] ?? 100,
      title: loc?.title || prop.title || key,
      description: loc?.description || prop.description || "",
      kind: resolveKind(prop),
      enumValues: prop.enum,
      suggestions: prop["x-suggestions"],
      min: prop.minimum,
      max: prop.maximum,
      unit: prop["x-unit"],
      placeholder: prop["x-placeholder"],
      globalOnly: privSet.has(key) || prop["x-scope"] === "global",
    });
  }

  return out.sort((a, b) => a.order - b.order);
}

interface SettingsStudioProps {
  snapshot: RuntimeSnapshot;
  theme: "light" | "dark";
  t: Messages;
  onSnapshot: (next: RuntimeSnapshot) => void;
  onToast: (msg: string, kind?: "success" | "error" | "info") => void;
}

export function SettingsStudio({ snapshot, theme, t, onSnapshot, onToast }: SettingsStudioProps) {
  const inspection = snapshot.settings;
  const [viewScope, setViewScope] = useState<ViewScope>("global");
  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [search, setSearch] = useState("");
  const [activeGroup, setActiveGroup] = useState("all");
  const [modifiedOnly, setModifiedOnly] = useState(false);
  const [savingPath, setSavingPath] = useState<string | null>(null);

  const [drafts, setDrafts] = useState<Record<SettingsScope, string>>({
    global: inspection.layers.global.rawText,
    project: inspection.layers.project.rawText,
  });
  const [dirty, setDirty] = useState<Record<SettingsScope, boolean>>({
    global: false,
    project: false,
  });
  const [saveDiags, setSaveDiags] = useState<SettingsDiagnostic[]>([]);
  const [savingRaw, setSavingRaw] = useState(false);

  const [newRuleEffect, setNewRuleEffect] = useState<"allow" | "ask" | "deny">("deny");
  const [newRuleTool, setNewRuleTool] = useState("bash");
  const [newRulePattern, setNewRulePattern] = useState("");
  const [newRuleReason, setNewRuleReason] = useState("");
  const [newMapKey, setNewMapKey] = useState("");
  const [newMapVal, setNewMapVal] = useState("high");

  const editorRef = useRef<MonacoEditorHandle | null>(null);

  useEffect(() => {
    for (const sc of ["global", "project"] as const) {
      const serverRaw = inspection.layers[sc].rawText;
      setDrafts((prev) => {
        if (dirty[sc] || prev[sc] === serverRaw) return prev;
        return { ...prev, [sc]: serverRaw };
      });
    }
  }, [inspection.layers.global.rawText, inspection.layers.project.rawText]);

  const fields = useMemo(() => extractFields(snapshot, t), [snapshot.settings.schema, t]);
  const groups = useMemo(
    () =>
      [...inspection.groups]
        .sort((a, b) => a.order - b.order)
        .map((g) => ({
          ...g,
          title: t.settingsGroups[g.id]?.title || g.title,
          description: t.settingsGroups[g.id]?.description || g.description,
        })),
    [inspection.groups, t],
  );

  const editableScope: SettingsScope | null = viewScope === "effective" ? null : viewScope;
  const activeLayer = editableScope ? inspection.layers[editableScope] : null;

  const filteredFields = useMemo(() => {
    const q = search.trim().toLowerCase();
    return fields.filter((f) => {
      if (activeGroup !== "all" && f.group !== activeGroup) return false;
      if (modifiedOnly) {
        if (viewScope === "effective") {
          if (inspection.sources[f.path] === "default") return false;
        } else if (getNested(inspection.layers[viewScope].data, f.path) === undefined) {
          return false;
        }
      }
      if (!q) return true;
      return (
        f.title.toLowerCase().includes(q) ||
        f.path.toLowerCase().includes(q) ||
        f.description.toLowerCase().includes(q)
      );
    });
  }, [fields, activeGroup, modifiedOnly, search, viewScope, inspection]);

  const groupedFields = useMemo(() => {
    const map = new Map<string, FieldDesc[]>();
    for (const f of filteredFields) {
      const list = map.get(f.group) ?? [];
      list.push(f);
      map.set(f.group, list);
    }
    return map;
  }, [filteredFields]);

  const effectiveRaw = useMemo(
    () => `${JSON.stringify(inspection.effective, null, 2)}\n`,
    [inspection.effective],
  );

  const editorValue = viewScope === "effective" ? effectiveRaw : drafts[viewScope];
  const isDirty = editableScope ? dirty[editableScope] : false;
  const diagnostics = saveDiags.length > 0 ? saveDiags : activeLayer?.diagnostics ?? [];

  async function commitField(fieldPath: string, value: unknown, unset = false) {
    if (!editableScope) return;
    setSavingPath(fieldPath);
    setSaveDiags([]);
    try {
      const nextSnap = await updateSettingField(editableScope, fieldPath, value, unset);
      onSnapshot(nextSnap);
      setDrafts((prev) => ({
        ...prev,
        [editableScope]: nextSnap.settings.layers[editableScope].rawText,
      }));
      setDirty((prev) => ({ ...prev, [editableScope]: false }));
      onToast(`${unset ? t.toastReset : t.toastSaved}: ${fieldPath}`, "success");
    } catch (err) {
      if (err instanceof ApiError && err.payload.diagnostics) {
        setSaveDiags(err.payload.diagnostics);
      }
      onToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSavingPath(null);
    }
  }

  async function commitRaw() {
    if (!editableScope) return;
    setSavingRaw(true);
    setSaveDiags([]);
    try {
      const nextSnap = await saveRawSettings(editableScope, drafts[editableScope]);
      onSnapshot(nextSnap);
      setDrafts((prev) => ({
        ...prev,
        [editableScope]: nextSnap.settings.layers[editableScope].rawText,
      }));
      setDirty((prev) => ({ ...prev, [editableScope]: false }));
      onToast(
        `${t.toastSaved}: ${editableScope === "global" ? t.scopeUser : t.scopeWorkspace} settings.json`,
        "success",
      );
    } catch (err) {
      if (err instanceof ApiError && err.payload.diagnostics) {
        setSaveDiags(err.payload.diagnostics);
      }
      onToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSavingRaw(false);
    }
  }

  function renderSource(src: SettingsSource) {
    if (src === "project") return <span className="pill pill-project">{t.sourceWorkspace}</span>;
    if (src === "global") return <span className="pill pill-global">{t.sourceUser}</span>;
    return <span className="pill pill-default">{t.sourceDefault}</span>;
  }

  function renderControl(field: FieldDesc) {
    const readOnly = viewScope === "effective" || (viewScope === "project" && field.globalOnly);
    const effectiveVal = getNested(
      inspection.effective as unknown as Record<string, unknown>,
      field.path,
    );
    const layerVal = editableScope
      ? getNested(inspection.layers[editableScope].data, field.path)
      : effectiveVal;
    const val = layerVal !== undefined ? layerVal : effectiveVal;
    const busy = savingPath === field.path;

    if (field.kind === "boolean") {
      const checked = Boolean(val);
      return (
        <label className={`toggle-switch ${readOnly ? "is-disabled" : ""}`}>
          <input
            type="checkbox"
            checked={checked}
            disabled={readOnly || busy}
            onChange={(e) => void commitField(field.path, e.target.checked)}
          />
          <span className="toggle-track" />
          <span className="toggle-label">{checked ? t.enabledLabel : t.disabledLabel}</span>
        </label>
      );
    }

    if (field.kind === "enum" && field.enumValues) {
      return (
        <select
          className="input-select"
          value={String(val ?? "")}
          disabled={readOnly || busy}
          onChange={(e) => void commitField(field.path, e.target.value)}
        >
          {field.enumValues.map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      );
    }

    if (field.kind === "integer") {
      return (
        <NumberInput
          value={Number(val ?? 0)}
          min={field.min}
          max={field.max}
          unit={field.unit}
          applyLabel={t.applyBtn}
          disabled={readOnly || busy}
          onCommit={(n) => void commitField(field.path, n)}
        />
      );
    }

    if (field.kind === "permission-rules") {
      const rules = Array.isArray(val) ? (val as PermissionRule[]) : [];
      return (
        <div className="kv-editor">
          {rules.length === 0 ? (
            <div className="kv-empty">{t.noRulesHint}</div>
          ) : (
            <div className="kv-list">
              {rules.map((r, i) => (
                <div key={i} className="kv-row">
                  <span
                    className={`pill ${r.effect === "deny" ? "pill-error" : r.effect === "allow" ? "pill-project" : "pill-warn"}`}
                  >
                    {r.effect.toUpperCase()}
                  </span>
                  <code>{r.tool}</code>
                  {r.pattern && <code className="muted-meta">{r.pattern}</code>}
                  {r.reason && <span className="muted-meta">{r.reason}</span>}
                  {!readOnly && (
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      onClick={() => {
                        const next = rules.filter((_, idx) => idx !== i);
                        void commitField(field.path, next, next.length === 0);
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {!readOnly && (
            <div className="kv-add-row">
              <select
                className="input-select input-compact"
                value={newRuleEffect}
                onChange={(e) => setNewRuleEffect(e.target.value as "allow" | "ask" | "deny")}
              >
                <option value="deny">deny</option>
                <option value="ask">ask</option>
                <option value="allow">allow</option>
              </select>
              <select
                className="input-select input-compact"
                value={newRuleTool}
                onChange={(e) => setNewRuleTool(e.target.value)}
              >
                <option value="bash">bash</option>
                <option value="edit">edit</option>
                <option value="write">write</option>
                <option value="*">* (any)</option>
              </select>
              <input
                type="text"
                className="input-text"
                placeholder={t.rulePatternPlaceholder}
                value={newRulePattern}
                onChange={(e) => setNewRulePattern(e.target.value)}
              />
              <input
                type="text"
                className="input-text"
                placeholder={t.ruleReasonPlaceholder}
                value={newRuleReason}
                onChange={(e) => setNewRuleReason(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-secondary btn-xs"
                onClick={() => {
                  const rule: PermissionRule = {
                    effect: newRuleEffect,
                    tool: newRuleTool,
                    ...(newRulePattern.trim() ? { pattern: newRulePattern.trim() } : {}),
                    ...(newRuleReason.trim() ? { reason: newRuleReason.trim() } : {}),
                  };
                  setNewRulePattern("");
                  setNewRuleReason("");
                  void commitField(field.path, [...rules, rule]);
                }}
              >
                <Plus size={12} /> {t.addRuleBtn}
              </button>
            </div>
          )}
        </div>
      );
    }

    if (field.kind === "key-value") {
      const record =
        val && typeof val === "object" && !Array.isArray(val)
          ? (val as Record<string, string>)
          : {};
      const entries = Object.entries(record);
      return (
        <div className="kv-editor">
          {entries.length === 0 ? (
            <div className="kv-empty">{t.noOverridesHint}</div>
          ) : (
            <div className="kv-list">
              {entries.map(([k, v]) => (
                <div key={k} className="kv-row">
                  <code className="kv-key">{k}</code>
                  <select
                    className="input-select input-compact"
                    value={String(v)}
                    disabled={readOnly || busy}
                    onChange={(e) =>
                      void commitField(field.path, { ...record, [k]: e.target.value })
                    }
                  >
                    {THINKING_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    ))}
                  </select>
                  {!readOnly && (
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      onClick={() => {
                        const next = { ...record };
                        delete next[k];
                        void commitField(field.path, next, Object.keys(next).length === 0);
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {!readOnly && (
            <div className="kv-add-row">
              <input
                type="text"
                className="input-text"
                placeholder={t.modelOverridePlaceholder}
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
                className="btn btn-secondary btn-xs"
                disabled={!newMapKey.trim() || busy}
                onClick={() => {
                  const k = newMapKey.trim();
                  setNewMapKey("");
                  void commitField(field.path, { ...record, [k]: newMapVal });
                }}
              >
                <Plus size={12} /> {t.addBtn}
              </button>
            </div>
          )}
        </div>
      );
    }

    if (field.kind === "string-list") {
      const items = Array.isArray(val) ? (val as string[]) : [];
      return (
        <div className="pill-row">
          {items.length === 0 ? (
            <span className="muted-meta">{t.noneAllEnabled}</span>
          ) : (
            items.map((item) => (
              <span key={item} className="pill pill-warn provider-chip">
                <code>{item}</code>
                {!readOnly && (
                  <button
                    type="button"
                    className="chip-remove"
                    onClick={() => {
                      const next = items.filter((x) => x !== item);
                      void commitField(field.path, next, next.length === 0);
                    }}
                  >
                    <X size={11} />
                  </button>
                )}
              </span>
            ))
          )}
        </div>
      );
    }

    return (
      <StringInput
        value={val === null || val === undefined ? "" : String(val)}
        nullable={field.kind === "nullable-string"}
        placeholder={field.placeholder}
        suggestions={field.suggestions}
        applyLabel={t.applyBtn}
        disabled={readOnly || busy}
        onCommit={(v) => void commitField(field.path, v)}
      />
    );
  }

  return (
    <div className="studio-container">
      <div className="studio-header">
        <div className="scope-tabs">
          <button
            type="button"
            className={`scope-tab ${viewScope === "global" ? "active" : ""}`}
            onClick={() => {
              setViewScope("global");
              setSaveDiags([]);
            }}
          >
            <span>{t.scopeUser}</span>
            <span className="scope-sub">~/.piflow</span>
            {dirty.global && <span className="dirty-dot" />}
          </button>
          <button
            type="button"
            className={`scope-tab ${viewScope === "project" ? "active" : ""}`}
            onClick={() => {
              setViewScope("project");
              setSaveDiags([]);
            }}
          >
            <span>{t.scopeWorkspace}</span>
            <span className="scope-sub">.piflow</span>
            {dirty.project && <span className="dirty-dot" />}
          </button>
          <button
            type="button"
            className={`scope-tab ${viewScope === "effective" ? "active" : ""}`}
            onClick={() => {
              setViewScope("effective");
              setSaveDiags([]);
            }}
          >
            <span>{t.scopeEffective}</span>
            <span className="scope-sub">{t.scopeMergedSub}</span>
          </button>
        </div>

        <div className="studio-controls">
          <div className="search-box">
            <Search size={13} className="search-icon" />
            <input
              type="text"
              placeholder={t.searchSettingsPlaceholder}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button
            type="button"
            className={`chip-btn ${modifiedOnly ? "active" : ""}`}
            onClick={() => setModifiedOnly((v) => !v)}
          >
            {t.modifiedFilter}
          </button>
          <div className="segmented-control">
            <button
              type="button"
              className={viewMode === "form" ? "active" : ""}
              onClick={() => setViewMode("form")}
            >
              <SlidersHorizontal size={13} /> {t.modeForm}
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
        </div>
      </div>

      <div className={`studio-body mode-${viewMode}`}>
        {(viewMode === "form" || viewMode === "split") && (
          <div className="form-pane">
            <div className="toc-rail">
              <button
                type="button"
                className={`toc-item ${activeGroup === "all" ? "active" : ""}`}
                onClick={() => setActiveGroup("all")}
              >
                <span>{t.allSettingsToc}</span>
                <span className="toc-count">{fields.length}</span>
              </button>
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className={`toc-item ${activeGroup === g.id ? "active" : ""}`}
                  onClick={() => setActiveGroup(g.id)}
                >
                  <span>{g.title}</span>
                </button>
              ))}
            </div>

            <div className="form-scroll">
              {viewScope === "effective" && (
                <div className="scope-hint-card">{t.effectiveBanner}</div>
              )}

              {groups.map((grp) => {
                const list = groupedFields.get(grp.id);
                if (!list?.length) return null;
                return (
                  <section key={grp.id} className="settings-section">
                    <header className="section-header">
                      <h2>{grp.title}</h2>
                      <p>{grp.description}</p>
                    </header>
                    <div className="field-list">
                      {list.map((field) => {
                        const src = inspection.sources[field.path] ?? "default";
                        const setInScope =
                          editableScope !== null &&
                          getNested(inspection.layers[editableScope].data, field.path) !==
                            undefined;
                        const locked = viewScope === "project" && field.globalOnly;
                        return (
                          <div
                            key={field.path}
                            className={`setting-card ${setInScope ? `modified-${viewScope}` : ""} ${locked ? "is-locked" : ""}`}
                          >
                            <div className="setting-card-top">
                              <div className="setting-title-row">
                                <span className="setting-title">{field.title}</span>
                                <button
                                  type="button"
                                  className="key-chip"
                                  onClick={() => {
                                    if (viewMode === "form") setViewMode("split");
                                    setTimeout(() => editorRef.current?.focusKey(field.path), 60);
                                  }}
                                >
                                  {field.path}
                                </button>
                              </div>
                              <div className="setting-badges">
                                {field.globalOnly && (
                                  <span className="pill pill-lock">
                                    <Lock size={11} /> {t.userOnlyBadge}
                                  </span>
                                )}
                                {renderSource(src)}
                                {setInScope && editableScope && (
                                  <button
                                    type="button"
                                    className="reset-btn"
                                    onClick={() => void commitField(field.path, null, true)}
                                  >
                                    <RotateCcw size={11} /> {t.resetBtn}
                                  </button>
                                )}
                              </div>
                            </div>
                            <p className="setting-desc">{field.description}</p>
                            {locked ? (
                              <div className="locked-note">
                                <Lock size={13} />
                                <span>
                                  {t.privilegedLockNotice}{" "}
                                  <button
                                    type="button"
                                    className="inline-link"
                                    onClick={() => setViewScope("global")}
                                  >
                                    {t.switchToUserLink}
                                  </button>
                                </span>
                              </div>
                            ) : (
                              renderControl(field)
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        )}

        {(viewMode === "json" || viewMode === "split") && (
          <div className="json-pane">
            <div className="json-toolbar">
              <div className="json-file-info">
                <FileJson size={14} className="json-icon" />
                <span className="json-path" title={activeLayer?.path || t.effectiveReadOnlyTitle}>
                  {activeLayer ? activeLayer.path : t.effectiveReadOnlyTitle}
                </span>
                {isDirty && <span className="pill pill-warn">{t.unsavedBadge}</span>}
              </div>

              {editableScope && (
                <div className="json-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => editorRef.current?.format()}
                  >
                    {t.formatBtn}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    disabled={!isDirty}
                    onClick={() => {
                      setDrafts((p) => ({
                        ...p,
                        [editableScope]: inspection.layers[editableScope].rawText,
                      }));
                      setDirty((p) => ({ ...p, [editableScope]: false }));
                      setSaveDiags([]);
                    }}
                  >
                    <Undo2 size={12} /> {t.revertBtn}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    disabled={!isDirty || savingRaw}
                    onClick={() => void commitRaw()}
                  >
                    <Save size={12} /> {savingRaw ? t.savingBtn : t.saveShortcutBtn}
                  </button>
                </div>
              )}
            </div>

            <div className="monaco-wrapper">
              <MonacoEditor
                ref={editorRef}
                modelUri={`inmemory://piflow/settings-${viewScope}.json`}
                language="json"
                value={editorValue}
                jsonSchema={inspection.schema}
                schemaMatch={["inmemory://piflow/settings-*.json"]}
                readOnly={viewScope === "effective"}
                theme={theme}
                onChange={(next) => {
                  if (!editableScope) return;
                  setDrafts((p) => ({ ...p, [editableScope]: next }));
                  setDirty((p) => ({
                    ...p,
                    [editableScope]: next !== inspection.layers[editableScope].rawText,
                  }));
                }}
                onSave={() => void commitRaw()}
              />
            </div>

            {diagnostics.length > 0 && (
              <div className="diagnostics-panel">
                <div className="diagnostics-header">
                  <AlertTriangle size={13} /> {diagnostics.length} {t.diagnosticsCount}
                </div>
                <ul className="diagnostics-list">
                  {diagnostics.map((d, i) => (
                    <li
                      key={i}
                      className={`diag-item diag-${d.severity}`}
                      onClick={() => {
                        if (d.line) editorRef.current?.revealLine(d.line, d.column || 1);
                        else if (d.path) editorRef.current?.focusKey(d.path);
                      }}
                    >
                      <span className="diag-code">{d.code}</span>
                      {d.path && <code className="diag-path">{d.path}</code>}
                      <span className="diag-msg">{d.message}</span>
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

function NumberInput({
  value,
  min,
  max,
  unit,
  applyLabel,
  disabled,
  onCommit,
}: {
  value: number;
  min?: number;
  max?: number;
  unit?: string;
  applyLabel: string;
  disabled: boolean;
  onCommit: (v: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const num = Number(draft);
  const changed = draft.trim() !== "" && !Number.isNaN(num) && num !== value;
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
        onBlur={() => changed && onCommit(Math.trunc(num))}
        onKeyDown={(e) => e.key === "Enter" && changed && onCommit(Math.trunc(num))}
      />
      {unit && <span className="input-unit">{unit}</span>}
      {changed && !disabled && (
        <button
          type="button"
          className="btn btn-primary btn-xs"
          onClick={() => onCommit(Math.trunc(num))}
        >
          <Check size={12} /> {applyLabel}
        </button>
      )}
    </div>
  );
}

function StringInput({
  value,
  nullable,
  placeholder,
  suggestions,
  applyLabel,
  disabled,
  onCommit,
}: {
  value: string;
  nullable: boolean;
  placeholder?: string;
  suggestions?: string[];
  applyLabel: string;
  disabled: boolean;
  onCommit: (v: string | null) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const changed = draft !== value;
  const apply = () => {
    if (!changed) return;
    const t = draft.trim();
    onCommit(nullable && !t ? null : t);
  };
  return (
    <div className="string-setting-wrap">
      {suggestions?.length ? (
        <div className="suggestion-pills">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              disabled={disabled}
              className={`chip-btn ${value === s ? "active" : ""}`}
              onClick={() => onCommit(s)}
            >
              {s}
            </button>
          ))}
        </div>
      ) : null}
      <div className="input-inline">
        <input
          type="text"
          className="input-text"
          value={draft}
          placeholder={placeholder || (nullable ? "(unset)" : "")}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={apply}
          onKeyDown={(e) => e.key === "Enter" && apply()}
        />
        {changed && !disabled && (
          <button type="button" className="btn btn-primary btn-xs" onClick={apply}>
            <Check size={12} /> {applyLabel}
          </button>
        )}
      </div>
    </div>
  );
}
