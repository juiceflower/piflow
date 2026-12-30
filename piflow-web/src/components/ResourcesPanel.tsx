import { useState } from "react";
import {
  Cpu,
  FolderOpen,
  KeyRound,
  LogOut,
  Puzzle,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { callRpc } from "../api";
import type { BootstrapPayload } from "../types";

interface ResourcesPanelProps {
  bootstrap: BootstrapPayload;
  onRefreshBootstrap: () => Promise<void>;
  onToast: (message: string, kind?: "success" | "error" | "info") => void;
}

export function ResourcesPanel({
  bootstrap,
  onRefreshBootstrap,
  onToast,
}: ResourcesPanelProps) {
  const [providerInput, setProviderInput] = useState("deepseek");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [reloading, setReloading] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  const { models, resources, runtime } = bootstrap;
  const configuredSet = new Set(models.configuredProviders);

  async function handleReloadResources() {
    setReloading(true);
    try {
      const res = await callRpc<{ summary?: string }>("resource_reload");
      await onRefreshBootstrap();
      onToast(res.summary || "Reloaded settings, skills, prompts, and credentials", "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setReloading(false);
    }
  }

  async function handleBindKey() {
    if (!providerInput.trim() || !apiKeyInput.trim()) return;
    setBusyAction(true);
    try {
      const res = await callRpc<{ message?: string }>("login", {
        provider: providerInput.trim().toLowerCase(),
        key: apiKeyInput.trim(),
      });
      setApiKeyInput("");
      await onRefreshBootstrap();
      onToast(res.message || `Saved credential for ${providerInput}`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusyAction(false);
    }
  }

  async function handleLogout(provider: string) {
    setBusyAction(true);
    try {
      await callRpc("auth_logout", { provider });
      await onRefreshBootstrap();
      onToast(`Removed credential for ${provider}`, "info");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSwitchModel(modelId: string, provider: string) {
    setBusyAction(true);
    try {
      await callRpc("model_switch", { model: modelId, provider, persist: false });
      await onRefreshBootstrap();
      onToast(`Switched active model to ${provider}/${modelId}`, "success");
    } catch (err) {
      onToast(String(err), "error");
    } finally {
      setBusyAction(false);
    }
  }

  const skills = resources.skills || [];
  const prompts = resources.prompts || [];
  const extensions = resources.extensions || [];

  return (
    <div className="resources-layout">
      <div className="panel-toolbar">
        <div className="toolbar-title-group">
          <h3>Models, Credentials &amp; Loaded Resources</h3>
          <span className="muted-meta">
            Home: <code>{bootstrap.homeDir}</code>
          </span>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={reloading}
          onClick={() => void handleReloadResources()}
        >
          <RefreshCw size={13} className={reloading ? "spin" : ""} /> Reload Resources
        </button>
      </div>

      <div className="resources-grid">
        {/* Auth & Provider Credentials Card */}
        <section className="info-card">
          <h4>
            <KeyRound size={15} /> Provider Credentials (~/.piflow/auth.json)
          </h4>
          <p className="card-sub">
            API keys are stored locally with <code>0600</code> permissions and never written into
            your workspace repository.
          </p>

          <div className="provider-pills">
            {models.configuredProviders.length === 0 ? (
              <span className="pill pill-warn">No provider credentials detected</span>
            ) : (
              models.configuredProviders.map((prov) => (
                <span key={prov} className="pill pill-global provider-chip">
                  {prov}
                  <button
                    type="button"
                    className="chip-remove"
                    title={`Logout ${prov}`}
                    disabled={busyAction}
                    onClick={() => void handleLogout(prov)}
                  >
                    <LogOut size={11} />
                  </button>
                </span>
              ))
            )}
          </div>

          <div className="auth-form">
            <select
              className="input-select"
              value={providerInput}
              onChange={(e) => setProviderInput(e.target.value)}
            >
              <option value="deepseek">deepseek</option>
              <option value="openai">openai</option>
              <option value="anthropic">anthropic</option>
              <option value="antigravity">antigravity</option>
            </select>
            <input
              type="password"
              className="input-text"
              placeholder="Paste API key (stored in ~/.piflow/auth.json)"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={!apiKeyInput.trim() || busyAction}
              onClick={() => void handleBindKey()}
            >
              Bind Key
            </button>
          </div>
        </section>

        {/* Model Catalog Card */}
        <section className="info-card">
          <h4>
            <Cpu size={15} /> Model Catalog ({models.catalog.length})
          </h4>
          <p className="card-sub">
            Active runtime model: <code>{runtime.provider}/{runtime.model}</code>
          </p>
          <div className="model-list">
            {models.catalog.slice(0, 24).map((m) => {
              const isCurrent = m.id === runtime.model;
              const isConfigured = configuredSet.has(m.provider);
              return (
                <div key={`${m.provider}/${m.id}`} className={`model-row ${isCurrent ? "active" : ""}`}>
                  <div className="model-meta">
                    <span className="model-id">{m.id}</span>
                    <span className="pill pill-default">{m.provider}</span>
                    {m.contextWindow && (
                      <span className="muted-meta">{Math.round(m.contextWindow / 1000)}k ctx</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className={`btn btn-xs ${isCurrent ? "btn-primary" : "btn-secondary"}`}
                    disabled={!isConfigured || isCurrent || busyAction}
                    title={
                      isConfigured
                        ? "Switch active session model"
                        : `Configure ${m.provider} API key first`
                    }
                    onClick={() => void handleSwitchModel(m.id, m.provider)}
                  >
                    {isCurrent ? "Active" : isConfigured ? "Use" : "No Key"}
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Skills & Prompt Templates Card */}
        <section className="info-card">
          <h4>
            <Sparkles size={15} /> Skills ({skills.length}) &amp; Prompt Templates ({prompts.length})
          </h4>
          <div className="resource-list">
            {skills.length === 0 && prompts.length === 0 ? (
              <div className="empty-state-sm">
                No custom skills or prompt templates found in <code>~/.piflow/</code> or{" "}
                <code>.piflow/</code>.
              </div>
            ) : (
              <>
                {skills.map((sk) => (
                  <div key={sk.path} className="resource-row">
                    <span className="pill pill-global">skill</span>
                    <strong>{sk.name}</strong>
                    <span className="resource-path">{sk.path}</span>
                  </div>
                ))}
                {prompts.map((pr) => (
                  <div key={pr.path} className="resource-row">
                    <span className="pill pill-project">prompt</span>
                    <strong>{pr.name}</strong>
                    <span className="resource-path">{pr.path}</span>
                  </div>
                ))}
              </>
            )}
          </div>
        </section>

        {/* Extensions & Paths Card */}
        <section className="info-card">
          <h4>
            <Puzzle size={15} /> Extensions ({extensions.length}) &amp; Workspace Paths
          </h4>
          <div className="paths-table">
            <div className="path-row">
              <span><FolderOpen size={13} /> Workspace</span>
              <code>{bootstrap.workspace}</code>
            </div>
            <div className="path-row">
              <span>User Settings</span>
              <code>{bootstrap.settings.layers.global.path}</code>
            </div>
            <div className="path-row">
              <span>Project Settings</span>
              <code>{bootstrap.settings.layers.project.path}</code>
            </div>
          </div>
          {extensions.length > 0 && (
            <div className="resource-list">
              {extensions.map((ext) => (
                <div key={ext.path} className="resource-row">
                  <span className="pill pill-default">ext</span>
                  <strong>{ext.name}</strong>
                  <span className="resource-path">{ext.path}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
