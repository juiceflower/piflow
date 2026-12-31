import { useEffect, useMemo, useRef, useState } from "react";
import {
  Blocks,
  BookOpen,
  Brain,
  Code2,
  Columns2,
  FileJson,
  FileText,
  Plug,
  Plus,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Wand2,
} from "lucide-react";
import type {
  McpServerConfig,
  McpTransport,
  RuntimeSnapshot,
  SettingsScope,
} from "@piflow/core/types";
import {
  addMemoryEntry,
  deleteMcpServer,
  deleteMemoryEntry,
  deleteSkillFile,
  reloadPlugins,
  saveMcpServer,
  saveRawMcpConfig,
  saveRawMemory,
  saveSkillFile,
  togglePromptLayer,
} from "../api";
import type { Messages } from "../i18n";
import { MonacoEditor, type MonacoEditorHandle } from "./MonacoEditor";
import { PluginsInspector } from "./PluginsInspector";

type ExtTab = "memory" | "skills" | "mcp" | "plugins";
type ViewMode = "form" | "split" | "json";

interface ExtensionsViewProps {
  snapshot: RuntimeSnapshot;
  theme: "light" | "dark";
  t: Messages;
  onSnapshot: (next: RuntimeSnapshot) => void;
  onToast: (msg: string, kind?: "success" | "error" | "info") => void;
}

const DEFAULT_MEMORY_CATEGORIES = ["Preferences", "Architecture", "Conventions", "Commands"];

export function ExtensionsView({
  snapshot,
  theme,
  t,
  onSnapshot,
  onToast,
}: ExtensionsViewProps) {
  const [tab, setTab] = useState<ExtTab>("memory");
  const [viewMode, setViewMode] = useState<ViewMode>("split");

  // ── Memory State ──
  const [memScope, setMemScope] = useState<SettingsScope>("project");
  const [memCategory, setMemCategory] = useState("Architecture");
  const [memText, setMemText] = useState("");
  const [memDraft, setMemDraft] = useState("");
  const [memDirty, setMemDirty] = useState(false);

  // ── Skills State ──
  const [selectedSkillId, setSelectedSkillId] = useState<string>("");
  const [skillDraft, setSkillDraft] = useState("");
  const [skillDirty, setSkillDirty] = useState(false);
  const [showNewSkill, setShowNewSkill] = useState(false);
  const [newSkillScope, setNewSkillScope] = useState<SettingsScope>("project");
  const [newSkillSlug, setNewSkillSlug] = useState("");
  const [newSkillName, setNewSkillName] = useState("");
  const [newSkillDesc, setNewSkillDesc] = useState("");

  // ── MCP State ──
  const [mcpScope, setMcpScope] = useState<SettingsScope>("project");
  const [mcpDraft, setMcpDraft] = useState("");
  const [mcpDirty, setMcpDirty] = useState(false);
  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<McpTransport>("stdio");
  const [mcpCommand, setMcpCommand] = useState("npx");
  const [mcpArgs, setMcpArgs] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpDesc, setMcpDesc] = useState("");
  const mcpEditorRef = useRef<MonacoEditorHandle | null>(null);

  const [busy, setBusy] = useState(false);

  const activeMemDoc = memScope === "global" ? snapshot.memory.global : snapshot.memory.project;
  const activeMcpLayer = mcpScope === "global" ? snapshot.mcp.global : snapshot.mcp.project;

  const selectedSkill = useMemo(() => {
    return (
      snapshot.skills.find((s) => s.id === selectedSkillId) ?? snapshot.skills[0] ?? null
    );
  }, [snapshot.skills, selectedSkillId]);

  useEffect(() => {
    if (!memDirty) setMemDraft(activeMemDoc.rawText);
  }, [activeMemDoc.rawText, memScope]);

  useEffect(() => {
    if (!mcpDirty) setMcpDraft(activeMcpLayer.rawText);
  }, [activeMcpLayer.rawText, mcpScope]);

  useEffect(() => {
    if (selectedSkill && !skillDirty) {
      setSkillDraft(selectedSkill.content);
    } else if (!selectedSkill) {
      setSkillDraft("");
    }
  }, [selectedSkill?.id, selectedSkill?.content]);

  // ── Memory Handlers ──
  async function handleAddMemory() {
    if (!memText.trim()) return;
    setBusy(true);
    try {
      const next = await addMemoryEntry(memScope, memCategory.trim() || "General", memText.trim());
      onSnapshot(next);
      setMemText("");
      setMemDirty(false);
      onToast(`${t.toastSaved}: MEMORY.md`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteMemory(entryId: string) {
    setBusy(true);
    try {
      const next = await deleteMemoryEntry(memScope, entryId);
      onSnapshot(next);
      setMemDirty(false);
      onToast(t.toastReset, "info");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRawMemory() {
    setBusy(true);
    try {
      const next = await saveRawMemory(memScope, memDraft);
      onSnapshot(next);
      setMemDirty(false);
      onToast(`${t.toastSaved}: MEMORY.md`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  // ── Skills Handlers ──
  async function handleCreateSkill() {
    const slug = newSkillSlug.trim().toLowerCase();
    if (!slug) return;
    const title = newSkillName.trim() || slug;
    const desc = newSkillDesc.trim() || `Custom skill ${title}`;
    const template = [
      "---",
      `name: ${title}`,
      `description: ${desc}`,
      "---",
      "",
      `# ${title}`,
      "",
      "## When to use",
      `- ${desc}`,
      "",
      "## Instructions",
      "1. Inspect the relevant files before making changes.",
      "2. Keep modifications minimal, typed, and verified with tests.",
      "",
    ].join("\n");

    setBusy(true);
    try {
      const next = await saveSkillFile(newSkillScope, slug, template);
      onSnapshot(next);
      const created = next.skills.find((s) => s.slug === slug && s.scope === newSkillScope);
      if (created) setSelectedSkillId(created.id);
      setShowNewSkill(false);
      setNewSkillSlug("");
      setNewSkillName("");
      setNewSkillDesc("");
      setSkillDirty(false);
      onToast(`${t.toastSaved}: ${slug}/SKILL.md`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSkillContent() {
    if (!selectedSkill || !selectedSkill.editable || selectedSkill.scope === "agents") return;
    setBusy(true);
    try {
      const next = await saveSkillFile(selectedSkill.scope, selectedSkill.slug, skillDraft);
      onSnapshot(next);
      setSkillDirty(false);
      onToast(`${t.toastSaved}: ${selectedSkill.slug}/SKILL.md`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleSkill(skillId: string, enabled: boolean) {
    setBusy(true);
    try {
      const next = await togglePromptLayer(skillId, enabled, "project");
      onSnapshot(next);
      onToast(`${enabled ? t.enabledLabel : t.disabledLabel}: ${skillId}`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSkill(scope: SettingsScope, slug: string) {
    setBusy(true);
    try {
      const next = await deleteSkillFile(scope, slug);
      onSnapshot(next);
      setSkillDirty(false);
      onToast(`${t.skillDeleteConfirm}: ${slug}`, "info");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  // ── MCP Handlers ──
  async function handleSaveMcpServer() {
    if (!mcpName.trim()) return;
    const argsList = mcpArgs
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const server: McpServerConfig = {
      name: mcpName.trim(),
      transport: mcpTransport,
      enabled: true,
      ...(mcpTransport === "stdio"
        ? { command: mcpCommand.trim(), ...(argsList.length ? { args: argsList } : {}) }
        : { url: mcpUrl.trim() }),
      ...(mcpDesc.trim() ? { description: mcpDesc.trim() } : {}),
    };
    setBusy(true);
    try {
      const next = await saveMcpServer(mcpScope, server);
      onSnapshot(next);
      setMcpName("");
      setMcpArgs("");
      setMcpUrl("");
      setMcpDesc("");
      setMcpDirty(false);
      onToast(`${t.toastSaved}: MCP ${server.name}`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleMcpServer(srv: McpServerConfig) {
    setBusy(true);
    try {
      const next = await saveMcpServer(mcpScope, { ...srv, enabled: !srv.enabled });
      onSnapshot(next);
      setMcpDirty(false);
      onToast(`${!srv.enabled ? t.enabledLabel : t.disabledLabel}: ${srv.name}`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteMcpServer(name: string) {
    setBusy(true);
    try {
      const next = await deleteMcpServer(mcpScope, name);
      onSnapshot(next);
      setMcpDirty(false);
      onToast(`${t.toastReset}: MCP ${name}`, "info");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRawMcp() {
    setBusy(true);
    try {
      const next = await saveRawMcpConfig(mcpScope, mcpDraft);
      onSnapshot(next);
      setMcpDirty(false);
      onToast(`${t.toastSaved}: mcp.json`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleReloadPlugins() {
    setBusy(true);
    try {
      const next = await reloadPlugins();
      onSnapshot(next);
      onToast(t.toastReloadedPlugins, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  const totalMemoryCount =
    snapshot.memory.global.entries.length + snapshot.memory.project.entries.length;
  const activeMcpCount = snapshot.mcp.effective.filter((s) => s.enabled).length;
  const activePluginsCount = snapshot.plugins.filter((p) => p.enabled).length;

  return (
    <div className="studio-container">
      {/* Unified Header with 4 Extension Tabs + Form | Split | Raw Switch */}
      <header className="studio-header">
        <div className="scope-tabs">
          <button
            type="button"
            className={`scope-tab ${tab === "memory" ? "active" : ""}`}
            onClick={() => setTab("memory")}
          >
            <Brain size={14} />
            <span>{t.extTabMemory}</span>
            <span className="nav-meta-pill tabular">{totalMemoryCount}</span>
          </button>

          <button
            type="button"
            className={`scope-tab ${tab === "skills" ? "active" : ""}`}
            onClick={() => setTab("skills")}
          >
            <BookOpen size={14} />
            <span>{t.extTabSkills}</span>
            <span className="nav-meta-pill tabular">{snapshot.skills.length}</span>
          </button>

          <button
            type="button"
            className={`scope-tab ${tab === "mcp" ? "active" : ""}`}
            onClick={() => setTab("mcp")}
          >
            <Plug size={14} />
            <span>{t.extTabMcp}</span>
            <span className="nav-meta-pill tabular">{activeMcpCount}</span>
          </button>

          <button
            type="button"
            className={`scope-tab ${tab === "plugins" ? "active" : ""}`}
            onClick={() => setTab("plugins")}
          >
            <Blocks size={14} />
            <span>{t.extTabPlugins}</span>
            <span className="nav-meta-pill tabular">{activePluginsCount}</span>
          </button>
        </div>

        <div className="studio-controls">
          <div className="segmented-control">
            <button
              type="button"
              className={viewMode === "form" ? "active" : ""}
              onClick={() => setViewMode("form")}
            >
              <SlidersHorizontal size={13} /> {tab === "plugins" ? t.modeVisual : t.modeForm}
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
              <Code2 size={13} />{" "}
              {tab === "memory" || tab === "skills" ? "Markdown" : t.modeJson}
            </button>
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-xs"
            disabled={busy}
            onClick={() => void handleReloadPlugins()}
          >
            <RefreshCw size={12} className={busy ? "spin" : ""} /> {t.hotReloadBtn}
          </button>
        </div>
      </header>

      {/* ── TAB 1: MEMORY (MEMORY.md) ── */}
      {tab === "memory" && (
        <div className={`studio-body mode-${viewMode}`}>
          {(viewMode === "form" || viewMode === "split") && (
            <div className="ext-form-pane">
              <div className="ext-subbar">
                <div className="segmented-control">
                  <button
                    type="button"
                    className={memScope === "project" ? "active" : ""}
                    onClick={() => {
                      setMemScope("project");
                      setMemDirty(false);
                    }}
                  >
                    {t.scopeWorkspace} (.piflow/MEMORY.md)
                  </button>
                  <button
                    type="button"
                    className={memScope === "global" ? "active" : ""}
                    onClick={() => {
                      setMemScope("global");
                      setMemDirty(false);
                    }}
                  >
                    {t.scopeUser} (~/.piflow/MEMORY.md)
                  </button>
                </div>
                <span className="pill pill-project tabular">{activeMemDoc.tokens} tok</span>
              </div>

              <div className="scope-hint-card">{t.memInjectHint}</div>

              <section className="surface-card">
                <div className="form-row">
                  <select
                    className="input-select"
                    value={memCategory}
                    onChange={(e) => setMemCategory(e.target.value)}
                  >
                    {DEFAULT_MEMORY_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    className="input-text input-flex"
                    placeholder={t.memTextPlaceholder}
                    value={memText}
                    onChange={(e) => setMemText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleAddMemory();
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || !memText.trim()}
                    onClick={() => void handleAddMemory()}
                  >
                    <Plus size={13} /> {t.memAddBtn}
                  </button>
                </div>
              </section>

              <div className="ext-list">
                {activeMemDoc.entries.length === 0 ? (
                  <div className="surface-card muted-meta">{t.memEmptyHint}</div>
                ) : (
                  activeMemDoc.entries.map((entry) => (
                    <div key={entry.id} className="ext-item-card">
                      <div className="ext-item-main">
                        <span className="pill pill-global">{entry.category}</span>
                        <span className="ext-item-text">{entry.text}</span>
                      </div>
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm"
                        disabled={busy}
                        onClick={() => void handleDeleteMemory(entry.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {(viewMode === "json" || viewMode === "split") && (
            <div className="json-pane">
              <div className="json-toolbar">
                <div className="json-file-info">
                  <FileText size={14} className="json-icon" />
                  <span className="json-path" title={activeMemDoc.path}>
                    {activeMemDoc.path}
                  </span>
                  {memDirty && <span className="pill pill-warn">{t.unsavedBadge}</span>}
                </div>
                <div className="json-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    disabled={!memDirty}
                    onClick={() => {
                      setMemDraft(activeMemDoc.rawText);
                      setMemDirty(false);
                    }}
                  >
                    <Undo2 size={12} /> {t.revertBtn}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    disabled={!memDirty || busy}
                    onClick={() => void handleSaveRawMemory()}
                  >
                    <Save size={12} /> {t.saveShortcutBtn}
                  </button>
                </div>
              </div>
              <div className="monaco-wrapper">
                <MonacoEditor
                  modelUri={`inmemory://piflow/memory-${memScope}.md`}
                  language="markdown"
                  value={memDraft}
                  theme={theme}
                  onChange={(val) => {
                    setMemDraft(val);
                    setMemDirty(val !== activeMemDoc.rawText);
                  }}
                  onSave={() => void handleSaveRawMemory()}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── TAB 2: SKILLS (SKILL.md) ── */}
      {tab === "skills" && (
        <div className={`studio-body mode-${viewMode}`}>
          {(viewMode === "form" || viewMode === "split") && (
            <div className="ext-form-pane">
              <div className="ext-subbar">
                <span className="muted-meta">
                  ~/.piflow/skills/*/SKILL.md · .piflow/skills/*/SKILL.md
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-xs"
                  onClick={() => setShowNewSkill((v) => !v)}
                >
                  <Plus size={12} /> {t.skillNewBtn}
                </button>
              </div>

              {showNewSkill && (
                <section className="surface-card">
                  <div className="form-row">
                    <select
                      className="input-select"
                      value={newSkillScope}
                      onChange={(e) => setNewSkillScope(e.target.value as SettingsScope)}
                    >
                      <option value="project">{t.scopeWorkspace} (.piflow/skills)</option>
                      <option value="global">{t.scopeUser} (~/.piflow/skills)</option>
                    </select>
                    <input
                      type="text"
                      className="input-text"
                      placeholder={t.skillSlugPlaceholder}
                      value={newSkillSlug}
                      onChange={(e) => setNewSkillSlug(e.target.value)}
                    />
                    <input
                      type="text"
                      className="input-text"
                      placeholder={t.skillNamePlaceholder}
                      value={newSkillName}
                      onChange={(e) => setNewSkillName(e.target.value)}
                    />
                  </div>
                  <div className="form-row">
                    <input
                      type="text"
                      className="input-text input-flex"
                      placeholder={t.skillDescPlaceholder}
                      value={newSkillDesc}
                      onChange={(e) => setNewSkillDesc(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy || !newSkillSlug.trim()}
                      onClick={() => void handleCreateSkill()}
                    >
                      <Plus size={13} /> {t.skillCreateBtn}
                    </button>
                  </div>
                </section>
              )}

              <div className="ext-list">
                {snapshot.skills.length === 0 ? (
                  <div className="surface-card muted-meta">{t.skillEmptyHint}</div>
                ) : (
                  snapshot.skills.map((sk) => {
                    const isSelected = selectedSkill?.id === sk.id;
                    return (
                      <div
                        key={sk.id}
                        className={`layer-card ${isSelected ? "selected" : ""} ${!sk.enabled ? "disabled" : ""}`}
                        onClick={() => {
                          setSelectedSkillId(sk.id);
                          setSkillDirty(false);
                        }}
                      >
                        <div className="layer-card-top">
                          <div className="layer-title-group">
                            <strong>{sk.name}</strong>
                            <span
                              className={`pill ${sk.scope === "project" ? "pill-project" : sk.scope === "global" ? "pill-global" : "pill-muted"}`}
                            >
                              {sk.scope}
                            </span>
                            <span className="muted-meta tabular">{sk.tokens} tok</span>
                          </div>
                          <div className="toolbar-btns" onClick={(e) => e.stopPropagation()}>
                            <label className="toggle-switch">
                              <input
                                type="checkbox"
                                checked={sk.enabled}
                                disabled={busy}
                                onChange={() => void handleToggleSkill(sk.id, !sk.enabled)}
                              />
                              <span className="toggle-track" />
                            </label>
                            {sk.editable && sk.scope !== "agents" && (
                              <button
                                type="button"
                                className="icon-btn icon-btn-sm"
                                disabled={busy}
                                title={t.skillDeleteConfirm}
                                onClick={() => void handleDeleteSkill(sk.scope as SettingsScope, sk.slug)}
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="layer-desc">{sk.description}</p>
                        <code className="layer-path" title={sk.sourcePath}>
                          {sk.sourcePath}
                        </code>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {(viewMode === "json" || viewMode === "split") && (
            <div className="json-pane">
              <div className="json-toolbar">
                <div className="json-file-info">
                  <BookOpen size={14} className="json-icon" />
                  <span className="json-path" title={selectedSkill?.sourcePath || ""}>
                    {selectedSkill ? selectedSkill.sourcePath : t.skillEmptyHint}
                  </span>
                  {skillDirty && <span className="pill pill-warn">{t.unsavedBadge}</span>}
                </div>
                {selectedSkill?.editable && (
                  <div className="json-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      disabled={!skillDirty}
                      onClick={() => {
                        setSkillDraft(selectedSkill.content);
                        setSkillDirty(false);
                      }}
                    >
                      <Undo2 size={12} /> {t.revertBtn}
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-xs"
                      disabled={!skillDirty || busy}
                      onClick={() => void handleSaveSkillContent()}
                    >
                      <Save size={12} /> {t.saveShortcutBtn}
                    </button>
                  </div>
                )}
              </div>
              <div className="monaco-wrapper">
                <MonacoEditor
                  modelUri={`inmemory://piflow/skill-${selectedSkill?.slug ?? "empty"}.md`}
                  language="markdown"
                  value={skillDraft || t.skillEmptyHint}
                  readOnly={!selectedSkill?.editable}
                  theme={theme}
                  onChange={(val) => {
                    if (!selectedSkill?.editable) return;
                    setSkillDraft(val);
                    setSkillDirty(val !== selectedSkill.content);
                  }}
                  onSave={() => void handleSaveSkillContent()}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── TAB 3: MCP SERVERS (mcp.json) ── */}
      {tab === "mcp" && (
        <div className={`studio-body mode-${viewMode}`}>
          {(viewMode === "form" || viewMode === "split") && (
            <div className="ext-form-pane">
              <div className="ext-subbar">
                <div className="segmented-control">
                  <button
                    type="button"
                    className={mcpScope === "project" ? "active" : ""}
                    onClick={() => {
                      setMcpScope("project");
                      setMcpDirty(false);
                    }}
                  >
                    {t.scopeWorkspace} (.piflow/mcp.json)
                  </button>
                  <button
                    type="button"
                    className={mcpScope === "global" ? "active" : ""}
                    onClick={() => {
                      setMcpScope("global");
                      setMcpDirty(false);
                    }}
                  >
                    {t.scopeUser} (~/.piflow/mcp.json)
                  </button>
                </div>
                <span className="pill pill-global tabular">
                  {activeMcpLayer.servers.length} servers
                </span>
              </div>

              <section className="surface-card">
                <div className="card-head">
                  <h3>
                    <Plug size={14} /> {t.mcpAddServerTitle}
                  </h3>
                </div>
                <div className="form-row">
                  <input
                    type="text"
                    className="input-text"
                    placeholder={t.mcpNamePlaceholder}
                    value={mcpName}
                    onChange={(e) => setMcpName(e.target.value)}
                  />
                  <select
                    className="input-select"
                    value={mcpTransport}
                    onChange={(e) => setMcpTransport(e.target.value as McpTransport)}
                  >
                    <option value="stdio">stdio (local process)</option>
                    <option value="http">http (JSON-RPC)</option>
                    <option value="sse">sse (remote stream)</option>
                  </select>
                </div>

                {mcpTransport === "stdio" ? (
                  <div className="form-row">
                    <input
                      type="text"
                      className="input-text"
                      style={{ maxWidth: 160 }}
                      placeholder={t.mcpCmdPlaceholder}
                      value={mcpCommand}
                      onChange={(e) => setMcpCommand(e.target.value)}
                    />
                    <input
                      type="text"
                      className="input-text input-flex"
                      placeholder={t.mcpArgsPlaceholder}
                      value={mcpArgs}
                      onChange={(e) => setMcpArgs(e.target.value)}
                    />
                  </div>
                ) : (
                  <div className="form-row">
                    <input
                      type="text"
                      className="input-text input-flex"
                      placeholder={t.mcpUrlPlaceholder}
                      value={mcpUrl}
                      onChange={(e) => setMcpUrl(e.target.value)}
                    />
                  </div>
                )}

                <div className="form-row">
                  <input
                    type="text"
                    className="input-text input-flex"
                    placeholder={t.mcpDescPlaceholder}
                    value={mcpDesc}
                    onChange={(e) => setMcpDesc(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={
                      busy ||
                      !mcpName.trim() ||
                      (mcpTransport === "stdio" ? !mcpCommand.trim() : !mcpUrl.trim())
                    }
                    onClick={() => void handleSaveMcpServer()}
                  >
                    <Plus size={13} /> {t.mcpSaveServerBtn}
                  </button>
                </div>
              </section>

              <div className="ext-list">
                {activeMcpLayer.error && (
                  <div className="locked-note">{activeMcpLayer.error}</div>
                )}
                {activeMcpLayer.servers.length === 0 ? (
                  <div className="surface-card muted-meta">{t.mcpEmptyHint}</div>
                ) : (
                  activeMcpLayer.servers.map((srv) => (
                    <div
                      key={srv.name}
                      className={`layer-card ${!srv.enabled ? "disabled" : ""}`}
                    >
                      <div className="layer-card-top">
                        <div className="layer-title-group">
                          <strong>{srv.name}</strong>
                          <span className="pill pill-global">{srv.transport}</span>
                        </div>
                        <div className="toolbar-btns">
                          <label className="toggle-switch">
                            <input
                              type="checkbox"
                              checked={srv.enabled}
                              disabled={busy}
                              onChange={() => void handleToggleMcpServer(srv)}
                            />
                            <span className="toggle-track" />
                          </label>
                          <button
                            type="button"
                            className="icon-btn icon-btn-sm"
                            disabled={busy}
                            onClick={() => void handleDeleteMcpServer(srv.name)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                      {srv.description && <p className="layer-desc">{srv.description}</p>}
                      <code className="muted-meta">
                        {srv.transport === "stdio"
                          ? `${srv.command ?? ""} ${(srv.args ?? []).join(" ")}`.trim()
                          : srv.url}
                      </code>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {(viewMode === "json" || viewMode === "split") && (
            <div className="json-pane">
              <div className="json-toolbar">
                <div className="json-file-info">
                  <FileJson size={14} className="json-icon" />
                  <span className="json-path" title={activeMcpLayer.path}>
                    {activeMcpLayer.path}
                  </span>
                  {mcpDirty && <span className="pill pill-warn">{t.unsavedBadge}</span>}
                </div>
                <div className="json-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => mcpEditorRef.current?.format()}
                  >
                    <Wand2 size={12} /> {t.formatBtn}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    disabled={!mcpDirty}
                    onClick={() => {
                      setMcpDraft(activeMcpLayer.rawText);
                      setMcpDirty(false);
                    }}
                  >
                    <Undo2 size={12} /> {t.revertBtn}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    disabled={!mcpDirty || busy}
                    onClick={() => void handleSaveRawMcp()}
                  >
                    <Save size={12} /> {t.saveShortcutBtn}
                  </button>
                </div>
              </div>
              <div className="monaco-wrapper">
                <MonacoEditor
                  ref={mcpEditorRef}
                  modelUri={`inmemory://piflow/mcp-${mcpScope}.json`}
                  language="json"
                  jsonSchema={snapshot.mcp.schema}
                  schemaMatch={["inmemory://piflow/mcp-*.json"]}
                  value={mcpDraft}
                  theme={theme}
                  onChange={(val) => {
                    setMcpDraft(val);
                    setMcpDirty(val !== activeMcpLayer.rawText);
                  }}
                  onSave={() => void handleSaveRawMcp()}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── TAB 4: PLUGINS & WATERFALL HOOK PIPELINE ── */}
      {tab === "plugins" && (
        <PluginsInspector
          snapshot={snapshot}
          theme={theme}
          t={t}
          viewMode={viewMode}
          embedded
          onSnapshot={onSnapshot}
          onToast={onToast}
        />
      )}
    </div>
  );
}
