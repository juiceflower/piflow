import type {
  ChatMessage,
  HookRegistrationInfo,
  HookStage,
  PluginDescriptor,
  PromptLayerInfo,
  ToolCall,
  ToolResult,
  ToolSchemaInfo,
} from "./types.js";

export interface Disposable {
  dispose: () => void | Promise<void>;
}

export interface ToolExecutionContext {
  workspace: string;
  sessionId: string;
  toolCallId: string;
  signal: AbortSignal;
}

export interface RegisteredTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  isParallelSafe?: boolean;
  mutatesFiles?: boolean;
  pluginId: string;
  execute: (args: Record<string, unknown>, ctx: ToolExecutionContext) => Promise<ToolResult>;
}

export interface BeforeStepPayload {
  iteration: number;
  sessionId: string;
  messages: ChatMessage[];
  cancel?: boolean;
  cancelReason?: string;
}

export interface BeforeModelCallPayload {
  iteration: number;
  model: string;
  provider: string;
  systemPrompt: string;
  messages: ChatMessage[];
  tools: ToolSchemaInfo[];
}

export interface BeforeToolExecutePayload {
  toolCall: ToolCall;
  tool: RegisteredTool;
  ctx: ToolExecutionContext;
  blocked?: boolean;
  blockReason?: string;
  overrideResult?: ToolResult;
}

export interface AfterToolExecutePayload {
  toolCall: ToolCall;
  tool: RegisteredTool;
  ctx: ToolExecutionContext;
  result: ToolResult;
  durationMs: number;
}

export interface AfterTurnPayload {
  iterations: number;
  stopReason: string;
  sessionId: string;
}

export interface HookPayloadMap {
  beforeStep: BeforeStepPayload;
  beforeModelCall: BeforeModelCallPayload;
  beforeToolExecute: BeforeToolExecutePayload;
  afterToolExecute: AfterToolExecutePayload;
  afterTurn: AfterTurnPayload;
}

export type WaterfallHookHandler<S extends HookStage> = (
  payload: HookPayloadMap[S],
  next: () => Promise<void>,
) => Promise<void>;

export interface PromptLayerContribution {
  id: string;
  layer: () => Omit<PromptLayerInfo, "enabled" | "tokens" | "charCount"> | null;
}

export interface PluginContext {
  readonly pluginId: string;
  registerTool: (tool: Omit<RegisteredTool, "pluginId">) => Disposable;
  registerHook: <S extends HookStage>(
    stage: S,
    handler: WaterfallHookHandler<S>,
    options?: { priority?: number; label?: string },
  ) => Disposable;
  registerPromptLayer: (contribution: PromptLayerContribution) => Disposable;
  provideService: <T>(key: string, value: T) => Disposable;
  getService: <T>(key: string) => T | undefined;
  onDispose: (fn: () => void | Promise<void>) => void;
}

export interface PiflowPlugin {
  id: string;
  name: string;
  version: string;
  description: string;
  builtin?: boolean;
  setup: (ctx: PluginContext) => void | Promise<void>;
}

interface InternalHookEntry<S extends HookStage = HookStage> {
  info: HookRegistrationInfo;
  handler: WaterfallHookHandler<S>;
}

interface InternalPluginRecord {
  plugin: PiflowPlugin;
  enabled: boolean;
  disposables: Disposable[];
  toolNames: Set<string>;
  hookIds: Set<string>;
  promptLayerIds: Set<string>;
}

/**
 * PluginHost: Lightweight DeepSeek-Harness-inspired IoC & reversible-side-effect plugin container.
 * Every capability (tools, waterfall hooks, prompt layers, services) is owned by a plugin
 * and automatically torn down on disable/reload.
 */
export class PluginHost {
  private readonly plugins = new Map<string, InternalPluginRecord>();
  private readonly tools = new Map<string, RegisteredTool>();
  private readonly hooks = new Map<HookStage, InternalHookEntry[]>();
  private readonly promptLayers = new Map<
    string,
    { pluginId: string; contribution: PromptLayerContribution }
  >();
  private readonly services = new Map<string, { pluginId: string; value: unknown }>();
  private hookSeq = 0;

  async register(plugin: PiflowPlugin, options?: { enabled?: boolean }): Promise<void> {
    if (this.plugins.has(plugin.id)) {
      await this.unregister(plugin.id);
    }

    const record: InternalPluginRecord = {
      plugin,
      enabled: false,
      disposables: [],
      toolNames: new Set(),
      hookIds: new Set(),
      promptLayerIds: new Set(),
    };
    this.plugins.set(plugin.id, record);

    if (options?.enabled !== false) {
      await this.enable(plugin.id);
    }
  }

  async enable(pluginId: string): Promise<void> {
    const record = this.plugins.get(pluginId);
    if (!record) {
      throw new Error(`Plugin '${pluginId}' is not registered`);
    }
    if (record.enabled) return;

    const ctx = this.createPluginContext(record);
    try {
      await record.plugin.setup(ctx);
      record.enabled = true;
    } catch (err) {
      await this.disposeRecord(record);
      throw err;
    }
  }

  async disable(pluginId: string): Promise<void> {
    const record = this.plugins.get(pluginId);
    if (!record || !record.enabled) return;
    await this.disposeRecord(record);
    record.enabled = false;
  }

  async reload(pluginId: string): Promise<void> {
    const record = this.plugins.get(pluginId);
    if (!record) {
      throw new Error(`Plugin '${pluginId}' is not registered`);
    }
    const wasEnabled = record.enabled;
    if (wasEnabled) {
      await this.disable(pluginId);
    }
    await this.enable(pluginId);
  }

  async reloadAll(): Promise<void> {
    for (const [id, rec] of this.plugins.entries()) {
      if (rec.enabled) {
        await this.reload(id);
      }
    }
  }

  async unregister(pluginId: string): Promise<void> {
    const record = this.plugins.get(pluginId);
    if (!record) return;
    await this.disposeRecord(record);
    this.plugins.delete(pluginId);
  }

  async disposeAll(): Promise<void> {
    const ids = [...this.plugins.keys()].reverse();
    for (const id of ids) {
      await this.disable(id);
    }
  }

  getTool(name: string): RegisteredTool | undefined {
    return this.tools.get(name);
  }

  listTools(): RegisteredTool[] {
    return [...this.tools.values()];
  }

  listToolSchemas(): ToolSchemaInfo[] {
    return this.listTools().map((t) => ({
      name: t.name,
      description: t.description,
      pluginId: t.pluginId,
      isParallelSafe: Boolean(t.isParallelSafe),
      mutatesFiles: Boolean(t.mutatesFiles),
      parameters: t.parameters,
    }));
  }

  listPromptLayerContributions(): Array<{ pluginId: string; contribution: PromptLayerContribution }> {
    return [...this.promptLayers.values()];
  }

  getService<T>(key: string): T | undefined {
    return this.services.get(key)?.value as T | undefined;
  }

  async runWaterfall<S extends HookStage>(
    stage: S,
    payload: HookPayloadMap[S],
    terminal?: () => Promise<void>,
  ): Promise<void> {
    const entries = [...(this.hooks.get(stage) ?? [])].sort(
      (a, b) => a.info.priority - b.info.priority,
    );

    let index = -1;
    const dispatch = async (i: number): Promise<void> => {
      if (i <= index) {
        throw new Error(`Waterfall hook for '${stage}' called next() multiple times`);
      }
      index = i;
      const entry = entries[i];
      if (!entry) {
        if (terminal) await terminal();
        return;
      }
      await (entry.handler as WaterfallHookHandler<S>)(payload, () => dispatch(i + 1));
    };

    await dispatch(0);
  }

  getSnapshot(): PluginDescriptor[] {
    const allHooks: HookRegistrationInfo[] = [];
    for (const list of this.hooks.values()) {
      for (const item of list) {
        allHooks.push(item.info);
      }
    }

    return [...this.plugins.values()].map((rec) => ({
      id: rec.plugin.id,
      name: rec.plugin.name,
      version: rec.plugin.version,
      description: rec.plugin.description,
      enabled: rec.enabled,
      builtin: Boolean(rec.plugin.builtin),
      tools: [...rec.toolNames].sort(),
      hooks: allHooks
        .filter((h) => h.pluginId === rec.plugin.id)
        .sort((a, b) => a.stage.localeCompare(b.stage) || a.priority - b.priority),
      promptLayers: [...rec.promptLayerIds].sort(),
    }));
  }

  private createPluginContext(record: InternalPluginRecord): PluginContext {
    const pluginId = record.plugin.id;

    const track = (disposable: Disposable): Disposable => {
      record.disposables.push(disposable);
      return disposable;
    };

    return {
      pluginId,

      registerTool: (toolInput) => {
        const tool: RegisteredTool = { ...toolInput, pluginId };
        this.tools.set(tool.name, tool);
        record.toolNames.add(tool.name);
        return track({
          dispose: () => {
            if (this.tools.get(tool.name) === tool) {
              this.tools.delete(tool.name);
            }
            record.toolNames.delete(tool.name);
          },
        });
      },

      registerHook: <S extends HookStage>(
        stage: S,
        handler: WaterfallHookHandler<S>,
        options?: { priority?: number; label?: string },
      ) => {
        const id = `${pluginId}:${stage}:${++this.hookSeq}`;
        const entry: InternalHookEntry<S> = {
          info: {
            id,
            pluginId,
            stage,
            priority: options?.priority ?? 100,
            label: options?.label ?? `${pluginId} (${stage})`,
          },
          handler,
        };
        const list = this.hooks.get(stage) ?? [];
        list.push(entry as unknown as InternalHookEntry);
        this.hooks.set(stage, list);
        record.hookIds.add(id);

        return track({
          dispose: () => {
            const cur = this.hooks.get(stage);
            if (cur) {
              const filtered = cur.filter((h) => h.info.id !== id);
              if (filtered.length > 0) {
                this.hooks.set(stage, filtered);
              } else {
                this.hooks.delete(stage);
              }
            }
            record.hookIds.delete(id);
          },
        });
      },

      registerPromptLayer: (contribution) => {
        this.promptLayers.set(contribution.id, { pluginId, contribution });
        record.promptLayerIds.add(contribution.id);
        return track({
          dispose: () => {
            this.promptLayers.delete(contribution.id);
            record.promptLayerIds.delete(contribution.id);
          },
        });
      },

      provideService: <T>(key: string, value: T) => {
        this.services.set(key, { pluginId, value });
        return track({
          dispose: () => {
            if (this.services.get(key)?.pluginId === pluginId) {
              this.services.delete(key);
            }
          },
        });
      },

      getService: <T>(key: string) => this.getService<T>(key),

      onDispose: (fn) => {
        track({ dispose: fn });
      },
    };
  }

  private async disposeRecord(record: InternalPluginRecord): Promise<void> {
    const toDispose = [...record.disposables].reverse();
    record.disposables.length = 0;
    for (const d of toDispose) {
      try {
        await d.dispose();
      } catch {
        // Best-effort cleanup so remaining disposables still run
      }
    }
    record.toolNames.clear();
    record.hookIds.clear();
    record.promptLayerIds.clear();
  }
}
