import { randomUUID } from "node:crypto";
import {
  accumulateUsage,
  buildCompactSummaryFallback,
  createEmptyUsage,
  estimateMessagesTokens,
  needsCompaction,
  resolveContextWindow,
  spillToolOutputIfLarge,
} from "./context.js";
import { AgentPaths } from "./paths.js";
import {
  type AfterToolExecutePayload,
  type BeforeModelCallPayload,
  type BeforeStepPayload,
  type BeforeToolExecutePayload,
  PluginHost,
  type RegisteredTool,
} from "./plugin.js";
import { assemblePrompt } from "./prompt.js";
import { SessionDAG } from "./session.js";
import type {
  AgentEvent,
  ChatMessage,
  PiflowSettings,
  ThinkingLevel,
  ToolCall,
  ToolResult,
  ToolSchemaInfo,
  UsageMetrics,
} from "./types.js";

export interface LLMStreamChunk {
  type: "text_delta" | "thinking_delta" | "tool_call" | "usage";
  delta?: string;
  toolCall?: ToolCall;
  usage?: Partial<UsageMetrics>;
}

export interface LLMCallRequest {
  model: string;
  provider: string;
  systemPrompt: string;
  messages: ChatMessage[];
  tools: ToolSchemaInfo[];
  thinkingLevel: ThinkingLevel;
  signal: AbortSignal;
}

export interface LLMProviderAdapter {
  stream(req: LLMCallRequest): AsyncIterable<LLMStreamChunk>;
}

export interface AgentLoopConfig {
  workspace: string;
  paths: AgentPaths;
  pluginHost: PluginHost;
  session: SessionDAG;
  settings: () => PiflowSettings;
  provider: () => { name: string; model: string; thinkingLevel: ThinkingLevel; adapter: LLMProviderAdapter | null };
  maxIterations?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b(429|500|502|503|504|rate.?limit|overloaded|timeout|econnreset)\b/i.test(msg);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("Aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * AgentEngine: Pure AsyncGenerator ReAct loop driven by PluginHost Waterfall Hooks,
 * supporting streaming deltas, cooperative abort, steer/followUp queues,
 * parallel read-only tools, automatic compaction, and tool-output disk spillover.
 */
export class AgentEngine {
  private readonly cfg: AgentLoopConfig;
  private readonly steerQueue: string[] = [];
  private readonly followUpQueue: string[] = [];
  private abortController: AbortController | null = null;
  private running = false;
  usage: UsageMetrics = createEmptyUsage();

  constructor(cfg: AgentLoopConfig) {
    this.cfg = cfg;
  }

  get isRunning(): boolean {
    return this.running;
  }

  steer(text: string): void {
    const clean = text.trim();
    if (clean) this.steerQueue.push(clean);
  }

  followUp(text: string): void {
    const clean = text.trim();
    if (clean) this.followUpQueue.push(clean);
  }

  clearQueues(): number {
    const count = this.steerQueue.length + this.followUpQueue.length;
    this.steerQueue.length = 0;
    this.followUpQueue.length = 0;
    return count;
  }

  abort(): void {
    this.abortController?.abort();
  }

  resetUsage(): void {
    this.usage = createEmptyUsage();
  }

  async compactNow(instructions?: string): Promise<{ summary: string; tokensBefore: number; tokensAfter: number }> {
    const messages = this.cfg.session.getActiveMessages({ sinceLastCompaction: true });
    const tokensBefore = estimateMessagesTokens(messages);
    const fallback = buildCompactSummaryFallback(messages);
    const summary = instructions?.trim()
      ? `${fallback}\n- **Focus**: ${instructions.trim()}`
      : fallback;
    const tokensAfter = estimateMessagesTokens([{ role: "system", content: summary }]);
    this.cfg.session.appendCompaction(summary, tokensBefore, tokensAfter);
    this.usage.contextTokens = tokensAfter;
    return { summary, tokensBefore, tokensAfter };
  }

  async *run(userInput: string): AsyncGenerator<AgentEvent> {
    if (this.running) {
      throw new Error("Agent is already running; use steer() or followUp() instead.");
    }

    const providerState = this.cfg.provider();
    if (!providerState.adapter) {
      yield {
        type: "error",
        message: `No API credential configured for provider '${providerState.name}'. Bind an API key in Resources or set environment variables.`,
      };
      return;
    }

    this.running = true;
    this.abortController = new AbortController();
    const signal = this.abortController.signal;
    const maxIterations = this.cfg.maxIterations ?? 24;
    const maxRetries = this.cfg.maxRetries ?? 2;
    const retryBaseDelayMs = this.cfg.retryBaseDelayMs ?? 600;

    let iterations = 0;
    let stopReason = "completed";

    try {
      yield { type: "agent_start", sessionId: this.cfg.session.id, userInput };

      if (userInput.trim()) {
        this.cfg.session.appendMessage({ role: "user", content: userInput });
      }

      while (iterations < maxIterations) {
        if (signal.aborted) {
          stopReason = "aborted";
          break;
        }

        // Inject queued steering messages at step boundary
        while (this.steerQueue.length > 0) {
          const steered = this.steerQueue.shift()!;
          this.cfg.session.appendMessage({ role: "user", content: steered });
        }

        iterations += 1;
        yield { type: "turn_start", iteration: iterations };

        const currentSettings = this.cfg.settings();
        const activeProvider = this.cfg.provider();
        if (!activeProvider.adapter) {
          stopReason = "no_provider";
          yield { type: "error", message: "Active provider adapter became unavailable." };
          break;
        }

        const contextWindow = resolveContextWindow(activeProvider.model);
        let activeMessages = this.cfg.session.getActiveMessages({ sinceLastCompaction: true });
        let promptSnapshot = assemblePrompt({
          paths: this.cfg.paths,
          workspace: this.cfg.workspace,
          pluginHost: this.cfg.pluginHost,
          disabledLayerIds: currentSettings.disabledPromptLayers,
          compactionSummary: this.cfg.session.getLatestCompactionSummary(),
          contextWindow,
        });

        const estimatedCtx = promptSnapshot.totalTokens + estimateMessagesTokens(activeMessages);
        if (needsCompaction(estimatedCtx, contextWindow, currentSettings.compaction)) {
          const compacted = await this.compactNow();
          yield {
            type: "context_compacted",
            summary: compacted.summary,
            tokensBefore: compacted.tokensBefore,
            tokensAfter: compacted.tokensAfter,
          };
          activeMessages = this.cfg.session.getActiveMessages({ sinceLastCompaction: true });
          promptSnapshot = assemblePrompt({
            paths: this.cfg.paths,
            workspace: this.cfg.workspace,
            pluginHost: this.cfg.pluginHost,
            disabledLayerIds: currentSettings.disabledPromptLayers,
            compactionSummary: compacted.summary,
            contextWindow,
          });
        }

        // Waterfall Hook: beforeStep
        const beforeStepPayload: BeforeStepPayload = {
          iteration: iterations,
          sessionId: this.cfg.session.id,
          messages: activeMessages,
        };
        await this.cfg.pluginHost.runWaterfall("beforeStep", beforeStepPayload);
        if (beforeStepPayload.cancel) {
          stopReason = beforeStepPayload.cancelReason ?? "cancelled_by_hook";
          break;
        }

        // Waterfall Hook: beforeModelCall
        const modelPayload: BeforeModelCallPayload = {
          iteration: iterations,
          model: activeProvider.model,
          provider: activeProvider.name,
          systemPrompt: promptSnapshot.compiledPrompt,
          messages: beforeStepPayload.messages,
          tools: this.cfg.pluginHost.listToolSchemas(),
        };
        await this.cfg.pluginHost.runWaterfall("beforeModelCall", modelPayload);

        const messageId = randomUUID().replace(/-/g, "").slice(0, 12);
        yield { type: "message_start", messageId, role: "assistant" };

        let contentText = "";
        let thinkingText = "";
        const toolCalls: ToolCall[] = [];
        let turnUsage: Partial<UsageMetrics> = {};

        // Retry loop for transient provider failures
        let attempt = 0;
        while (true) {
          attempt += 1;
          contentText = "";
          thinkingText = "";
          toolCalls.length = 0;
          turnUsage = {};
          try {
            const stream = activeProvider.adapter.stream({
              model: modelPayload.model,
              provider: modelPayload.provider,
              systemPrompt: modelPayload.systemPrompt,
              messages: modelPayload.messages,
              tools: modelPayload.tools,
              thinkingLevel: activeProvider.thinkingLevel,
              signal,
            });

            for await (const chunk of stream) {
              if (signal.aborted) break;
              if (chunk.type === "text_delta" && chunk.delta) {
                contentText += chunk.delta;
                yield { type: "message_delta", messageId, delta: chunk.delta };
              } else if (chunk.type === "thinking_delta" && chunk.delta) {
                thinkingText += chunk.delta;
                yield { type: "thinking_delta", messageId, delta: chunk.delta };
              } else if (chunk.type === "tool_call" && chunk.toolCall) {
                toolCalls.push(chunk.toolCall);
              } else if (chunk.type === "usage" && chunk.usage) {
                turnUsage = { ...turnUsage, ...chunk.usage };
              }
            }
            break;
          } catch (err) {
            if (signal.aborted) {
              stopReason = "aborted";
              break;
            }
            if (attempt <= maxRetries && isTransientError(err)) {
              const delayMs = retryBaseDelayMs * 2 ** (attempt - 1);
              yield {
                type: "retry_scheduled",
                attempt,
                maxAttempts: maxRetries,
                delayMs,
                error: err instanceof Error ? err.message : String(err),
              };
              await sleep(delayMs, signal);
              continue;
            }
            throw err;
          }
        }

        if (signal.aborted) {
          stopReason = "aborted";
          break;
        }

        const assistantMsg: ChatMessage = {
          id: messageId,
          role: "assistant",
          content: contentText,
          ...(thinkingText ? { thinking: thinkingText } : {}),
          ...(toolCalls.length > 0 ? { toolCalls } : {}),
          usage: turnUsage,
          timestamp: new Date().toISOString(),
        };

        this.cfg.session.appendMessage(assistantMsg);

        const nextCtxTokens =
          promptSnapshot.totalTokens +
          estimateMessagesTokens(this.cfg.session.getActiveMessages({ sinceLastCompaction: true }));

        this.usage = accumulateUsage(this.usage, turnUsage, modelPayload.model, nextCtxTokens);

        yield {
          type: "message_end",
          message: assistantMsg,
          usage: this.usage,
          contextWindow,
        };

        // If no tool calls, check follow-up queue or finish cleanly
        if (toolCalls.length === 0) {
          if (this.followUpQueue.length > 0) {
            const nextFollow = this.followUpQueue.shift()!;
            this.cfg.session.appendMessage({ role: "user", content: nextFollow });
            continue;
          }
          stopReason = "completed";
          break;
        }

        // Group consecutive parallel-safe tool calls vs serial tool calls
        const batches = this.partitionToolBatches(toolCalls);
        for (const batch of batches) {
          if (signal.aborted) {
            stopReason = "aborted";
            break;
          }
          const isParallel = batch.length > 1;
          for (const tc of batch) {
            yield {
              type: "tool_start",
              toolCallId: tc.id,
              toolName: tc.name,
              args: tc.arguments,
              parallel: isParallel,
            };
          }

          const executed = await Promise.all(
            batch.map((tc) => this.executeSingleTool(tc, signal)),
          );

          for (const item of executed) {
            this.cfg.session.appendMessage({
              role: "tool",
              toolCallId: item.toolCall.id,
              toolName: item.toolCall.name,
              content: item.result.ok
                ? item.result.output
                : `Error: ${item.result.error ?? item.result.output}`,
              isError: !item.result.ok,
              ...(item.result.diff ? { diff: item.result.diff } : {}),
            });

            yield {
              type: "tool_end",
              toolCallId: item.toolCall.id,
              toolName: item.toolCall.name,
              result: item.result,
              durationMs: item.durationMs,
            };
          }
        }
      }

      if (iterations >= maxIterations && stopReason === "completed") {
        stopReason = "max_iterations";
      }

      await this.cfg.pluginHost.runWaterfall("afterTurn", {
        iterations,
        stopReason,
        sessionId: this.cfg.session.id,
      });

      yield {
        type: "agent_end",
        stopReason,
        iterations,
        usage: this.usage,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (signal.aborted) {
        yield { type: "agent_end", stopReason: "aborted", iterations, usage: this.usage };
      } else {
        yield { type: "error", message: msg };
        yield { type: "agent_end", stopReason: "error", iterations, usage: this.usage };
      }
    } finally {
      this.running = false;
      this.abortController = null;
    }
  }

  private partitionToolBatches(toolCalls: ToolCall[]): ToolCall[][] {
    const batches: ToolCall[][] = [];
    let currentParallel: ToolCall[] = [];

    for (const tc of toolCalls) {
      const tool = this.cfg.pluginHost.getTool(tc.name);
      if (tool?.isParallelSafe) {
        currentParallel.push(tc);
      } else {
        if (currentParallel.length > 0) {
          batches.push(currentParallel);
          currentParallel = [];
        }
        batches.push([tc]);
      }
    }
    if (currentParallel.length > 0) {
      batches.push(currentParallel);
    }
    return batches;
  }

  private async executeSingleTool(
    toolCall: ToolCall,
    signal: AbortSignal,
  ): Promise<{ toolCall: ToolCall; result: ToolResult; durationMs: number }> {
    const started = Date.now();
    const tool: RegisteredTool | undefined = this.cfg.pluginHost.getTool(toolCall.name);
    if (!tool) {
      return {
        toolCall,
        result: { ok: false, output: "", error: `Unknown tool '${toolCall.name}'.` },
        durationMs: Date.now() - started,
      };
    }

    const execCtx = {
      workspace: this.cfg.workspace,
      sessionId: this.cfg.session.id,
      toolCallId: toolCall.id,
      signal,
    };

    const beforePayload: BeforeToolExecutePayload = {
      toolCall,
      tool,
      ctx: execCtx,
    };

    let result: ToolResult = { ok: false, output: "", error: "Tool did not execute" };

    await this.cfg.pluginHost.runWaterfall("beforeToolExecute", beforePayload, async () => {
      if (beforePayload.overrideResult) {
        result = beforePayload.overrideResult;
        return;
      }
      if (beforePayload.blocked) {
        result = {
          ok: false,
          output: "",
          error: beforePayload.blockReason ?? `Tool '${toolCall.name}' was blocked.`,
        };
        return;
      }
      try {
        result = await tool.execute(toolCall.arguments, execCtx);
      } catch (err) {
        result = {
          ok: false,
          output: "",
          error: err instanceof Error ? err.message : String(err),
        };
      }
    });

    if (beforePayload.overrideResult) {
      result = beforePayload.overrideResult;
    } else if (beforePayload.blocked) {
      result = {
        ok: false,
        output: "",
        error: beforePayload.blockReason ?? `Tool '${toolCall.name}' was blocked.`,
      };
    }

    // Persist huge tool outputs to disk to protect context window
    if (result.output) {
      const spilled = spillToolOutputIfLarge(result.output, {
        paths: this.cfg.paths,
        sessionId: this.cfg.session.id,
        toolCallId: toolCall.id,
        toolName: toolCall.name,
      });
      result = {
        ...result,
        output: spilled.output,
        ...(spilled.spilledPath ? { spilledPath: spilled.spilledPath } : {}),
      };
    }

    const durationMs = Date.now() - started;
    result.durationMs = durationMs;

    const afterPayload: AfterToolExecutePayload = {
      toolCall,
      tool,
      ctx: execCtx,
      result,
      durationMs,
    };
    await this.cfg.pluginHost.runWaterfall("afterToolExecute", afterPayload);

    return { toolCall, result: afterPayload.result, durationMs };
  }
}
