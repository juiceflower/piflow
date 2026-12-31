import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Code2,
  Columns2,
  Cpu,
  Eye,
  EyeOff,
  FileJson,
  KeyRound,
  LogOut,
  Save,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  Wand2,
} from "lucide-react";
import type { RuntimeSnapshot, ThinkingLevel } from "@piflow/core/types";
import {
  fetchRawAuthJson,
  loginProvider,
  logoutProvider,
  saveRawAuthJson,
  setThinkingLevel,
  switchModel,
} from "../api";
import type { Messages } from "../i18n";
import { MonacoEditor, type MonacoEditorHandle } from "./MonacoEditor";

const THINKING_LEVELS: ThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const PROVIDERS = ["deepseek", "anthropic", "openai", "gemini", "openrouter", "ollama"] as const;

type ViewMode = "form" | "split" | "json";

interface ModelsAuthViewProps {
  snapshot: RuntimeSnapshot;
  theme: "light" | "dark";
  t: Messages;
  onSnapshot: (snap: RuntimeSnapshot) => void;
  onToast: (msg: string, kind?: "success" | "error" | "info") => void;
}

export function ModelsAuthView({
  snapshot,
  theme,
  t,
  onSnapshot,
  onToast,
}: ModelsAuthViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>("form");
  const [providerInput, setProviderInput] = useState(snapshot.provider || "deepseek");
  const [catalogFilter, setCatalogFilter] = useState<string>("all");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [baseUrlInput, setBaseUrlInput] = useState("");
  const [customModel, setCustomModel] = useState("");
  const [persistModel, setPersistModel] = useState(true);
  const [busy, setBusy] = useState(false);

  // Raw auth.json dual-mode state
  const [revealKeys, setRevealKeys] = useState(false);
  const [authServerRaw, setAuthServerRaw] = useState('{\n  "version": 1,\n  "providers": {}\n}\n');
  const [authDraft, setAuthDraft] = useState('{\n  "version": 1,\n  "providers": {}\n}\n');
  const [authDirty, setAuthDirty] = useState(false);
  const editorRef = useRef<MonacoEditorHandle | null>(null);

  const configured = new Set(snapshot.configuredProviders);

  async function loadAuthRaw(reveal: boolean) {
    try {
      const res = await fetchRawAuthJson(reveal);
      setAuthServerRaw(res.rawText);
      setAuthDraft(res.rawText);
      setAuthDirty(false);
    } catch (err) {
      onToast(String(err), "error");
    }
  }

  useEffect(() => {
    if (viewMode === "split" || viewMode === "json") {
      void loadAuthRaw(revealKeys);
    }
  }, [viewMode, revealKeys, snapshot.configuredProviders.join(",")]);

  const visibleModels = useMemo(() => {
    if (catalogFilter === "all") return snapshot.models;
    return snapshot.models.filter((m) => m.provider === catalogFilter);
  }, [snapshot.models, catalogFilter]);

  async function handleBindKey() {
    if (!providerInput.trim() || !apiKeyInput.trim()) return;
    setBusy(true);
    try {
      const next = await loginProvider(
        providerInput.trim(),
        apiKeyInput.trim(),
        baseUrlInput.trim() || undefined,
      );
      onSnapshot(next);
      setApiKeyInput("");
      setBaseUrlInput("");
      onToast(`${t.toastSaved} (${providerInput})`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout(prov: string) {
    setBusy(true);
    try {
      const next = await logoutProvider(prov);
      onSnapshot(next);
      onToast(`${t.toastReset} (${prov})`, "info");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRawAuth() {
    setBusy(true);
    try {
      const next = await saveRawAuthJson(authDraft);
      onSnapshot(next);
      await loadAuthRaw(revealKeys);
      onToast(`${t.toastSaved}: auth.json`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSelectModel(provider: string, model: string) {
    setBusy(true);
    try {
      const next = await switchModel(provider, model, persistModel);
      onSnapshot(next);
      onToast(`${provider}/${model}`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleThinking(level: ThinkingLevel) {
    setBusy(true);
    try {
      const next = await setThinkingLevel(level, persistModel);
      onSnapshot(next);
      onToast(`${t.thinkingSectionTitle} → ${level}`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="studio-container">
      <header className="view-header">
        <div>
          <h1 className="view-title">
            <Cpu size={18} /> {t.modelsPageTitle}
          </h1>
          <p className="view-subtitle">{t.modelsPageSub}</p>
        </div>

        <div className="studio-controls">
          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={persistModel}
              onChange={(e) => setPersistModel(e.target.checked)}
            />
            <span>{t.persistToSettings}</span>
          </label>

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
              <Code2 size={13} /> auth.json
            </button>
          </div>
        </div>
      </header>

      <div className={`studio-body mode-${viewMode}`}>
        {(viewMode === "form" || viewMode === "split") && (
          <div className="page-scroll">
            <div className="models-page-inner">
              {/* Credentials Card */}
              <section className="surface-card">
                <div className="card-head">
                  <h3>
                    <KeyRound size={15} /> {t.credentialsSectionTitle}
                  </h3>
                  <p className="card-sub">{t.credentialsHint}</p>
                </div>

                <div className="pill-row">
                  {snapshot.providerDetails.length === 0 ? (
                    <span className="pill pill-warn">{t.noKeysYet}</span>
                  ) : (
                    snapshot.providerDetails.map((info) => (
                      <span
                        key={info.provider}
                        className="pill pill-project provider-chip"
                        title={`${info.source} · ${info.maskedKey}${info.baseUrl ? ` · ${info.baseUrl}` : ""}`}
                      >
                        <Check size={11} /> {info.provider}{" "}
                        <code style={{ fontSize: 10 }}>{info.maskedKey}</code>
                        {info.source === "auth.json" && (
                          <button
                            type="button"
                            className="chip-remove"
                            disabled={busy}
                            onClick={() => void handleLogout(info.provider)}
                          >
                            <LogOut size={11} />
                          </button>
                        )}
                      </span>
                    ))
                  )}
                </div>

                <div className="form-row">
                  <select
                    className="input-select"
                    value={providerInput}
                    onChange={(e) => setProviderInput(e.target.value)}
                  >
                    {PROVIDERS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                  <input
                    type="password"
                    className="input-text"
                    placeholder={t.apiKeyPlaceholder}
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                  />
                  <input
                    type="text"
                    className="input-text"
                    placeholder={t.baseUrlPlaceholder}
                    value={baseUrlInput}
                    onChange={(e) => setBaseUrlInput(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || !apiKeyInput.trim()}
                    onClick={() => void handleBindKey()}
                  >
                    {t.saveKeyBtn}
                  </button>
                </div>
              </section>

              {/* Thinking Level Card */}
              <section className="surface-card">
                <div className="card-head">
                  <h3>{t.thinkingSectionTitle}</h3>
                </div>
                <div className="pill-row">
                  {THINKING_LEVELS.map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      disabled={busy}
                      className={`chip-btn ${snapshot.thinkingLevel === lvl ? "active" : ""}`}
                      onClick={() => void handleThinking(lvl)}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </section>

              {/* 2026 Model Catalog Card with Provider Filter */}
              <section className="surface-card">
                <div className="card-head-row">
                  <h3>
                    {t.catalogSectionTitle} ({visibleModels.length})
                  </h3>
                  <div className="pill-row">
                    <button
                      type="button"
                      className={`chip-btn chip-xs ${catalogFilter === "all" ? "active" : ""}`}
                      onClick={() => setCatalogFilter("all")}
                    >
                      {t.providerAll}
                    </button>
                    {PROVIDERS.map((p) => (
                      <button
                        key={p}
                        type="button"
                        className={`chip-btn chip-xs ${catalogFilter === p ? "active" : ""}`}
                        onClick={() => setCatalogFilter(p)}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="model-grid">
                  {visibleModels.map((m) => {
                    const isActive = m.provider === snapshot.provider && m.id === snapshot.model;
                    const hasKey = configured.has(m.provider);
                    const ctxLabel =
                      m.contextWindow >= 1_000_000
                        ? `${(m.contextWindow / 1_000_000).toFixed(0)}M ctx`
                        : `${Math.round(m.contextWindow / 1000)}k ctx`;
                    return (
                      <button
                        key={`${m.provider}/${m.id}`}
                        type="button"
                        disabled={busy}
                        className={`model-card ${isActive ? "active" : ""}`}
                        onClick={() => void handleSelectModel(m.provider, m.id)}
                      >
                        <div className="model-card-top">
                          <span className="model-name-wrap">
                            <strong>{m.name}</strong>
                            {m.reasoning && (
                              <span className="reasoning-badge" title="Reasoning / Thinking supported">
                                <Sparkles size={10} />
                              </span>
                            )}
                          </span>
                          <span className={`pill ${hasKey ? "pill-project" : "pill-muted"}`}>
                            {hasKey ? m.provider : `${m.provider} · ${t.noKeyTag}`}
                          </span>
                        </div>
                        <div className="model-card-sub">
                          <code>{m.id}</code>
                          <span className="tabular">{ctxLabel}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="form-row">
                  <input
                    type="text"
                    className="input-text"
                    placeholder={t.customModelPlaceholder}
                    value={customModel}
                    onChange={(e) => setCustomModel(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy || !customModel.trim()}
                    onClick={() => {
                      const id = customModel.trim();
                      setCustomModel("");
                      void handleSelectModel(providerInput, id);
                    }}
                  >
                    {t.useCustomModelBtn} ({providerInput})
                  </button>
                </div>
              </section>
            </div>
          </div>
        )}

        {(viewMode === "json" || viewMode === "split") && (
          <div className="json-pane">
            <div className="json-toolbar">
              <div className="json-file-info">
                <FileJson size={14} className="json-icon" />
                <span className="json-path" title={snapshot.authPath}>
                  {snapshot.authPath}
                </span>
                {authDirty && <span className="pill pill-warn">{t.unsavedBadge}</span>}
              </div>

              <div className="json-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={() => setRevealKeys((v) => !v)}
                >
                  {revealKeys ? <EyeOff size={12} /> : <Eye size={12} />}{" "}
                  {revealKeys ? t.authHideBtn : t.authRevealBtn}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={() => editorRef.current?.format()}
                >
                  <Wand2 size={12} /> {t.formatBtn}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  disabled={!authDirty}
                  onClick={() => {
                    setAuthDraft(authServerRaw);
                    setAuthDirty(false);
                  }}
                >
                  <Undo2 size={12} /> {t.revertBtn}
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-xs"
                  disabled={!authDirty || busy}
                  onClick={() => void handleSaveRawAuth()}
                >
                  <Save size={12} /> {t.saveShortcutBtn}
                </button>
              </div>
            </div>

            <div className="auth-mask-banner">{t.authRawMaskedHint}</div>

            <div className="monaco-wrapper">
              <MonacoEditor
                ref={editorRef}
                modelUri="inmemory://piflow/auth.json"
                language="json"
                value={authDraft}
                theme={theme}
                onChange={(val) => {
                  setAuthDraft(val);
                  setAuthDirty(val !== authServerRaw);
                }}
                onSave={() => void handleSaveRawAuth()}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
