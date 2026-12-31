import path from "node:path";
import {
  AgentEngine,
  type AgentEvent,
  AgentPaths,
  assemblePrompt,
  buildContextTelemetry,
  deleteWorkspaceSession,
  type EditablePromptTarget,
  inspectSettings,
  listWorkspaceSessions,
  type LLMProviderAdapter,
  loadSettings,
  type McpServerConfig,
  type PermissionDecision,
  type PiflowPlugin,
  type PiflowSettings,
  PluginHost,
  resolveContextWindow,
  type RuntimeSnapshot,
  savePromptFile,
  saveRawSettingsLayer,
  SessionDAG,
  type SettingsInspection,
  type SettingsScope,
  type ThinkingLevel,
  updateSettingsField,
} from "@piflow/core";
import { AuthStore } from "./llm/auth.js";
import { AnthropicAdapter } from "./llm/anthropic.js";
import { MODEL_CATALOG } from "./llm/catalog.js";
import { OpenAICompatibleAdapter } from "./llm/openai.js";
import {
  createMcpPlugin,
  deleteMcpServer,
  inspectMcpConfig,
  saveMcpServer,
  saveRawMcpConfig,
} from "./mcp.js";
import {
  addMemoryEntry,
  createMemoryPlugin,
  deleteMemoryEntry,
  inspectMemory,
  saveRawMemory,
} from "./memory.js";
import { createPermissionGatePlugin, PermissionController } from "./permissions.js";
import { createSkillsPlugin, deleteSkillFile, inspectSkills, saveSkillFile } from "./skills.js";
import { createWorkspaceToolsPlugin } from "./tools/workspace.js";

export interface PiflowRuntimeOptions {
  workspace: string;
  paths?: AgentPaths;
  customAdapter?: LLMProviderAdapter | null;
  extraPlugins?: PiflowPlugin[];
  autoApproveWhenNoListeners?: boolean;
}

export const PIFLOW_VERSION = "0.2.0";

function createTelemetryPlugin(): PiflowPlugin {
  return {
    id: "piflow.observability",
    name: "Turn & Tool Telemetry",
    version: PIFLOW_VERSION,
    description: "Lightweight Waterfall observability hook capturing tool execution latency metadata.",
    builtin: true,
    setup(ctx) {
      ctx.registerHook(
        "afterToolExecute",
        async (payload, next) => {
          payload.result.meta = {
            ...(payload.result.meta ?? {}),
            durationMs: payload.durationMs,
            pluginId: payload.tool.pluginId,
          };
          await next();
        },
        { priority: 90, label: "Attach tool execution telemetry metadata" },
      );
    },
  };
}

/**
 * PiflowRuntime: High-level in-process Harness controller mounting all built-in plugins
 * onto PluginHost and coordinating SessionDAG, PromptAssembler, HITL Approvals, and Settings.
 */
export class PiflowRuntime {
  readonly workspace: string;
  readonly paths: AgentPaths;
  readonly pluginHost: PluginHost;
  readonly permissions: PermissionController;
  readonly authStore: AuthStore;
  session: SessionDAG;
  engine: AgentEngine;

  private settings: PiflowSettings;
  private activeProvider: string;
  private activeModel: string;
  private activeThinking: ThinkingLevel;
  private customAdapter: LLMProviderAdapter | null | undefined;
  private readonly eventListeners = new Set<(evt: AgentEvent) => void>();

  constructor(options: PiflowRuntimeOptions) {
    this.workspace = path.resolve(options.workspace);
    this.paths = options.paths ?? new AgentPaths();
    this.paths.ensureDirectories();
    this.pluginHost = new PluginHost();
    this.permissions = new PermissionController();
    this.authStore = new AuthStore(this.paths.authPath);
    this.customAdapter = options.customAdapter;

    this.settings = loadSettings(this.paths, this.workspace);
    this.activeProvider = this.settings.defaultProvider;
    this.activeModel = this.settings.defaultModel;
    this.activeThinking = this.settings.defaultThinkingLevel;

    // Load latest workspace session if one exists, else create a fresh DAG session
    const existing = listWorkspaceSessions(this.paths, this.workspace);
    this.session = existing.length > 0
      ? SessionDAG.load(existing[0].path, this.workspace)
      : SessionDAG.create(this.paths, this.workspace, { autoSave: this.settings.autoSaveSession });

    this.engine = this.createEngine();

    this.permissions.onEvent((evt) => {
      if (evt.type === "request") {
        this.emitEvent({ type: "permission_request", request: evt.request });
      } else {
        this.emitEvent({
          type: "permission_resolved",
          requestId: evt.requestId,
          decision: evt.decision,
        });
      }
    });
  }

  async init(extraPlugins: PiflowPlugin[] = [], autoApproveWhenNoListeners = false): Promise<void> {
    const disabled = new Set(this.settings.disabledPlugins);

    const builtins: PiflowPlugin[] = [
      createWorkspaceToolsPlugin(),
      createPermissionGatePlugin({
        controller: this.permissions,
        getSettings: () => this.settings,
        autoApproveWhenNoListeners,
      }),
      createMemoryPlugin(this.paths, this.workspace),
      createSkillsPlugin(this.paths, this.workspace),
      createMcpPlugin(this.paths, this.workspace),
      createTelemetryPlugin(),
      ...extraPlugins,
    ];

    for (const plugin of builtins) {
      await this.pluginHost.register(plugin, { enabled: !disabled.has(plugin.id) });
    }
  }

  async dispose(): Promise<void> {
    this.engine.abort();
    this.permissions.cancelAllPending("Runtime shutting down");
    await this.pluginHost.disposeAll();
  }

  onEvent(listener: (evt: AgentEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  private emitEvent(evt: AgentEvent): void {
    for (const listener of this.eventListeners) {
      try {
        listener(evt);
      } catch {
        // Isolate subscriber errors
      }
    }
  }

  private resolveAdapter(): LLMProviderAdapter | null {
    if (this.customAdapter !== undefined) {
      return this.customAdapter;
    }
    const cred = this.authStore.resolveCredential(this.activeProvider);
    if (!cred) return null;

    if (this.activeProvider === "anthropic") {
      return new AnthropicAdapter({ apiKey: cred.apiKey, baseUrl: cred.baseUrl });
    }
    return new OpenAICompatibleAdapter({ apiKey: cred.apiKey, baseUrl: cred.baseUrl });
  }

  private createEngine(): AgentEngine {
    return new AgentEngine({
      workspace: this.workspace,
      paths: this.paths,
      pluginHost: this.pluginHost,
      session: this.session,
      settings: () => this.settings,
      provider: () => ({
        name: this.activeProvider,
        model: this.activeModel,
        thinkingLevel: this.activeThinking,
        adapter: this.resolveAdapter(),
      }),
    });
  }

  reloadSettingsFromDisk(): SettingsInspection {
    const snap = inspectSettings(this.paths, this.workspace);
    this.settings = snap.effective;
    return snap;
  }

  getSnapshot(schemaId?: string, mcpSchemaId?: string): RuntimeSnapshot {
    const settingsInspection = inspectSettings(this.paths, this.workspace, schemaId);
    this.settings = settingsInspection.effective;
    const contextWindow = resolveContextWindow(this.activeModel);

    const promptAssembly = assemblePrompt({
      paths: this.paths,
      workspace: this.workspace,
      pluginHost: this.pluginHost,
      disabledLayerIds: this.settings.disabledPromptLayers,
      compactionSummary: this.session.getLatestCompactionSummary(),
      contextWindow,
    });

    const contextTelemetry = buildContextTelemetry({
      activePath: this.session.getActivePath(),
      promptTokens: promptAssembly.totalTokens,
      contextWindow,
      compaction: this.settings.compaction,
    });

    const configuredProviders = this.authStore.listConfiguredProviders();
    const hasProviderCredential =
      this.customAdapter !== undefined
        ? this.customAdapter !== null
        : Boolean(this.authStore.resolveCredential(this.activeProvider));

    return {
      version: PIFLOW_VERSION,
      workspace: this.workspace,
      workspaceName: path.basename(this.workspace) || this.workspace,
      homeDir: this.paths.home,
      authPath: this.paths.authPath,
      model: this.activeModel,
      provider: this.activeProvider,
      thinkingLevel: this.activeThinking,
      contextWindow,
      hasProviderCredential,
      isRunning: this.engine.isRunning,
      sessionId: this.session.id,
      sessionName: this.session.title,
      usage: this.engine.usage,
      pendingApprovals: this.permissions.listPending(),
      configuredProviders,
      providerDetails: this.authStore.listProviderDetails(),
      models: MODEL_CATALOG,
      messages: this.session.getActiveMessages(),
      sessions: listWorkspaceSessions(this.paths, this.workspace),
      tree: this.session.buildTreeNodes(),
      activeLeafId: this.session.activeLeafId,
      promptAssembly,
      contextTelemetry,
      memory: inspectMemory(this.paths, this.workspace),
      skills: inspectSkills(this.paths, this.workspace, this.settings.disabledPromptLayers),
      mcp: inspectMcpConfig(this.paths, this.workspace, mcpSchemaId),
      plugins: this.pluginHost.getSnapshot(),
      tools: this.pluginHost.listToolSchemas(),
      settings: settingsInspection,
    };
  }

  async runPrompt(text: string, streamingBehavior?: "steer" | "followUp"): Promise<{ status: string }> {
    if (this.engine.isRunning) {
      if (streamingBehavior === "followUp") {
        this.engine.followUp(text);
        return { status: "queued" };
      }
      this.engine.steer(text);
      return { status: "steered" };
    }

    for await (const event of this.engine.run(text)) {
      this.emitEvent(event);
    }
    return { status: "completed" };
  }

  startPromptInBackground(text: string, streamingBehavior?: "steer" | "followUp"): { status: string } {
    if (this.engine.isRunning) {
      if (streamingBehavior === "followUp") {
        this.engine.followUp(text);
        return { status: "queued" };
      }
      this.engine.steer(text);
      return { status: "steered" };
    }

    void this.runPrompt(text).catch((err) => {
      this.emitEvent({
        type: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    });
    return { status: "started" };
  }

  abort(): void {
    this.engine.abort();
    this.permissions.cancelAllPending("Aborted by user");
  }

  resolvePermission(requestId: string, decision: PermissionDecision): boolean {
    return this.permissions.resolveApproval(requestId, decision);
  }

  // ── Session DAG Operations ──
  createNewSession(title?: string): SessionDAG {
    this.abort();
    this.permissions.clearSessionAllowlist();
    this.session = SessionDAG.create(this.paths, this.workspace, {
      title,
      autoSave: this.settings.autoSaveSession,
    });
    this.engine = this.createEngine();
    return this.session;
  }

  resumeSession(sessionId: string): SessionDAG {
    this.abort();
    this.permissions.clearSessionAllowlist();
    const sessions = listWorkspaceSessions(this.paths, this.workspace);
    const match = sessions.find((s) => s.id === sessionId);
    if (!match) {
      throw new Error(`Session '${sessionId}' not found`);
    }
    this.session = SessionDAG.load(match.path, this.workspace);
    this.engine = this.createEngine();
    return this.session;
  }

  deleteSession(sessionId: string): boolean {
    if (sessionId === this.session.id) {
      throw new Error("Cannot delete the currently active session");
    }
    return deleteWorkspaceSession(this.paths, this.workspace, sessionId);
  }

  branchSession(nodeId: string): void {
    this.abort();
    this.session.branchTo(nodeId);
  }

  forkSession(entryId: string, title?: string): SessionDAG {
    this.abort();
    this.session = this.session.forkFrom(this.paths, entryId, title);
    this.engine = this.createEngine();
    return this.session;
  }

  async compactSession(instructions?: string): Promise<{ summary: string; tokensBefore: number; tokensAfter: number }> {
    const res = await this.engine.compactNow(instructions);
    this.emitEvent({
      type: "context_compacted",
      summary: res.summary,
      tokensBefore: res.tokensBefore,
      tokensAfter: res.tokensAfter,
    });
    return res;
  }

  // ── Model & Auth Operations ──
  switchModel(provider: string, model: string, persist = false): void {
    this.activeProvider = provider.trim().toLowerCase();
    this.activeModel = model.trim();
    this.session.appendModelChange(this.activeProvider, this.activeModel);
    if (persist) {
      updateSettingsField(this.paths, this.workspace, {
        scope: "global",
        fieldPath: "defaultProvider",
        value: this.activeProvider,
      });
      const next = updateSettingsField(this.paths, this.workspace, {
        scope: "global",
        fieldPath: "defaultModel",
        value: this.activeModel,
      });
      this.settings = next.effective;
    }
  }

  setThinkingLevel(level: ThinkingLevel, persist = false): void {
    this.activeThinking = level;
    this.session.appendThinkingChange(level);
    if (persist) {
      const next = updateSettingsField(this.paths, this.workspace, {
        scope: "global",
        fieldPath: "defaultThinkingLevel",
        value: level,
      });
      this.settings = next.effective;
    }
  }

  loginProvider(provider: string, apiKey: string, baseUrl?: string): void {
    this.authStore.setApiKey(provider, apiKey, baseUrl);
  }

  logoutProvider(provider: string): boolean {
    return this.authStore.removeProvider(provider);
  }

  readRawAuthJson(masked = true): string {
    return this.authStore.readRawAuthJson(masked);
  }

  saveRawAuthJson(rawText: string): void {
    this.authStore.saveRawAuthJson(rawText);
  }

  // ── Memory (MEMORY.md) Operations ──
  addMemoryEntry(scope: SettingsScope, category: string, text: string) {
    return addMemoryEntry(this.paths, this.workspace, scope, category, text);
  }

  deleteMemoryEntry(scope: SettingsScope, entryId: string) {
    return deleteMemoryEntry(this.paths, this.workspace, scope, entryId);
  }

  saveRawMemory(scope: SettingsScope, rawText: string) {
    return saveRawMemory(this.paths, this.workspace, scope, rawText);
  }

  // ── Skills (SKILL.md) Operations ──
  async saveSkill(scope: SettingsScope, slug: string, content: string) {
    const record = saveSkillFile(this.paths, this.workspace, scope, slug, content);
    await this.pluginHost.reloadAll();
    return record;
  }

  async deleteSkill(scope: SettingsScope, slug: string) {
    const removed = deleteSkillFile(this.paths, this.workspace, scope, slug);
    await this.pluginHost.reloadAll();
    return removed;
  }

  // ── MCP (mcp.json) Operations ──
  saveMcpServer(scope: SettingsScope, server: McpServerConfig, mcpSchemaId?: string) {
    return saveMcpServer(this.paths, this.workspace, scope, server, mcpSchemaId);
  }

  deleteMcpServer(scope: SettingsScope, name: string, mcpSchemaId?: string) {
    return deleteMcpServer(this.paths, this.workspace, scope, name, mcpSchemaId);
  }

  saveRawMcpConfig(scope: SettingsScope, rawText: string, mcpSchemaId?: string) {
    return saveRawMcpConfig(this.paths, this.workspace, scope, rawText, mcpSchemaId);
  }

  // ── Prompt Inspector Operations ──
  togglePromptLayer(layerId: string, enabled: boolean, scope: SettingsScope = "project"): SettingsInspection {
    const nextDisabled = new Set(this.settings.disabledPromptLayers);
    if (enabled) {
      nextDisabled.delete(layerId);
    } else {
      nextDisabled.add(layerId);
    }
    const list = [...nextDisabled].sort();
    const snap = updateSettingsField(this.paths, this.workspace, {
      scope,
      fieldPath: "disabledPromptLayers",
      value: list,
      unset: list.length === 0,
    });
    this.settings = snap.effective;
    return snap;
  }

  savePromptDocument(target: EditablePromptTarget, content: string): string {
    return savePromptFile(this.paths, this.workspace, target, content);
  }

  // ── Plugin Operations ──
  async togglePlugin(pluginId: string, enabled: boolean): Promise<SettingsInspection> {
    if (enabled) {
      await this.pluginHost.enable(pluginId);
    } else {
      await this.pluginHost.disable(pluginId);
    }
    const nextDisabled = new Set(this.settings.disabledPlugins);
    if (enabled) nextDisabled.delete(pluginId);
    else nextDisabled.add(pluginId);
    const list = [...nextDisabled].sort();
    const snap = updateSettingsField(this.paths, this.workspace, {
      scope: "global",
      fieldPath: "disabledPlugins",
      value: list,
      unset: list.length === 0,
    });
    this.settings = snap.effective;
    return snap;
  }

  async reloadAllPlugins(): Promise<void> {
    await this.pluginHost.reloadAll();
  }

  // ── Settings Operations ──
  updateSetting(options: {
    scope: SettingsScope;
    fieldPath: string;
    value?: unknown;
    unset?: boolean;
    schemaId?: string;
  }): SettingsInspection {
    const snap = updateSettingsField(this.paths, this.workspace, options);
    this.settings = snap.effective;
    return snap;
  }

  saveRawSettings(options: {
    scope: SettingsScope;
    rawText: string;
    schemaId?: string;
  }): SettingsInspection {
    const snap = saveRawSettingsLayer(this.paths, this.workspace, options);
    this.settings = snap.effective;
    return snap;
  }
}
