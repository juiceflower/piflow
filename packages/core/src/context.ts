import fs from "node:fs";
import path from "node:path";
import { AgentPaths } from "./paths.js";
import type {
  ChatMessage,
  CompactionSettings,
  ContextBreakdown,
  ContextStepPoint,
  ContextTelemetrySnapshot,
  SessionEntry,
  UsageMetrics,
} from "./types.js";

/**
 * Estimate token count with balanced handling for ASCII code and CJK characters.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjkCount += 1;
    }
  }
  const nonCjk = text.length - cjkCount;
  return Math.max(1, Math.ceil(nonCjk / 4 + cjkCount * 0.75));
}

export function estimateMessagesTokens(messages: ChatMessage[]): number {
  let total = 0;
  for (const msg of messages) {
    total += 4;
    total += estimateTokens(msg.content);
    if (msg.thinking) {
      total += estimateTokens(msg.thinking);
    }
    if (msg.toolCalls?.length) {
      total += estimateTokens(JSON.stringify(msg.toolCalls));
    }
  }
  return total;
}

export function resolveContextWindow(model: string): number {
  const m = (model || "").toLowerCase();
  if (m.includes("gemini")) return 1_000_000;
  if (m.includes("deepseek") && (m.includes("v4") || m.includes("flash"))) return 1_000_000;
  if (m.includes("deepseek")) return 128_000;
  if (m.includes("claude")) return 200_000;
  if (m.includes("gpt-6.3") || m.includes("astra")) return 400_000;
  if (m.includes("gpt-6") || m.includes("gpt-5")) return 256_000;
  if (m.includes("o1") || m.includes("o3") || m.includes("o4")) return 200_000;
  if (m.includes("gpt-4.1")) return 256_000;
  return 128_000;
}

interface PricingTier {
  inputPer1M: number;
  cacheReadPer1M: number;
  outputPer1M: number;
}

const MODEL_PRICING: Array<{ match: RegExp; tier: PricingTier }> = [
  { match: /deepseek-v4-pro/i, tier: { inputPer1M: 0.6, cacheReadPer1M: 0.15, outputPer1M: 2.4 } },
  { match: /deepseek/i, tier: { inputPer1M: 0.25, cacheReadPer1M: 0.05, outputPer1M: 1.0 } },
  { match: /gpt-6\.3|astra/i, tier: { inputPer1M: 5.0, cacheReadPer1M: 1.25, outputPer1M: 20.0 } },
  { match: /gpt-6|gpt-5/i, tier: { inputPer1M: 2.0, cacheReadPer1M: 0.5, outputPer1M: 8.0 } },
  { match: /claude.*haiku/i, tier: { inputPer1M: 0.8, cacheReadPer1M: 0.08, outputPer1M: 4.0 } },
  { match: /claude.*opus/i, tier: { inputPer1M: 15.0, cacheReadPer1M: 1.5, outputPer1M: 75.0 } },
  { match: /claude/i, tier: { inputPer1M: 3.0, cacheReadPer1M: 0.3, outputPer1M: 15.0 } },
  { match: /gemini-4-carbon/i, tier: { inputPer1M: 2.5, cacheReadPer1M: 0.6, outputPer1M: 10.0 } },
  { match: /gemini-4-neon/i, tier: { inputPer1M: 1.5, cacheReadPer1M: 0.35, outputPer1M: 6.0 } },
  { match: /gemini/i, tier: { inputPer1M: 0.3, cacheReadPer1M: 0.075, outputPer1M: 1.2 } },
];

export function estimateCostUsd(
  model: string,
  uncachedInput: number,
  output: number,
  cacheRead: number,
): number {
  const found = MODEL_PRICING.find((p) => p.match.test(model));
  const tier = found?.tier ?? { inputPer1M: 1.0, cacheReadPer1M: 0.25, outputPer1M: 4.0 };
  return (
    (uncachedInput * tier.inputPer1M +
      cacheRead * tier.cacheReadPer1M +
      output * tier.outputPer1M) /
    1_000_000
  );
}

export function createEmptyUsage(): UsageMetrics {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: 0,
    cost: 0,
    cacheHitRate: null,
    contextTokens: 0,
  };
}

export function accumulateUsage(
  base: UsageMetrics,
  delta: Partial<UsageMetrics>,
  model: string,
  contextTokens?: number,
): UsageMetrics {
  const input = base.input + (delta.input ?? 0);
  const output = base.output + (delta.output ?? 0);
  const cacheRead = base.cacheRead + (delta.cacheRead ?? 0);
  const cacheWrite = base.cacheWrite + (delta.cacheWrite ?? 0);
  const total = input + output + cacheRead + cacheWrite;

  const turnPromptTotal = (delta.input ?? 0) + (delta.cacheRead ?? 0) + (delta.cacheWrite ?? 0);
  let cacheHitRate = base.cacheHitRate;
  if (turnPromptTotal > 0 && (delta.cacheRead ?? 0) > 0) {
    cacheHitRate = Number((((delta.cacheRead ?? 0) / turnPromptTotal) * 100).toFixed(1));
  }

  const turnCost = estimateCostUsd(model, delta.input ?? 0, delta.output ?? 0, delta.cacheRead ?? 0);
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    total,
    cost: Number((base.cost + turnCost).toFixed(6)),
    cacheHitRate,
    contextTokens: contextTokens ?? base.contextTokens,
  };
}

export function needsCompaction(
  contextTokens: number,
  contextWindow: number,
  compaction: CompactionSettings,
): boolean {
  if (!compaction.enabled) return false;
  const threshold = Math.max(4096, contextWindow - compaction.reserveTokens);
  return contextTokens >= threshold;
}

/**
 * Deterministic fallback summarizer used when compacting without an active LLM
 * or alongside an LLM-produced summary.
 */
export function buildCompactSummaryFallback(messages: ChatMessage[]): string {
  const lines: string[] = ["### Compacted Conversation Epoch"];
  const userPrompts = messages.filter((m) => m.role === "user").slice(-6);
  if (userPrompts.length > 0) {
    lines.push("- **User Goals**:");
    for (const u of userPrompts) {
      lines.push(`  - ${u.content.replace(/\s+/g, " ").slice(0, 180)}`);
    }
  }
  const toolsUsed = new Set<string>();
  const touchedFiles = new Set<string>();
  for (const m of messages) {
    if (m.toolName) toolsUsed.add(m.toolName);
    if (m.diff?.path) touchedFiles.add(m.diff.path);
  }
  if (toolsUsed.size > 0) {
    lines.push(`- **Tools Exercised**: ${[...toolsUsed].join(", ")}`);
  }
  if (touchedFiles.size > 0) {
    lines.push(`- **Modified Files**: ${[...touchedFiles].join(", ")}`);
  }
  return lines.join("\n");
}

const DEFAULT_SPILL_CHAR_LIMIT = 12_000;

/**
 * Persist oversized tool outputs to ~/.piflow/spillover/ so context stays lean
 * while keeping full output inspectable via `read`.
 */
export function spillToolOutputIfLarge(
  output: string,
  options: {
    paths: AgentPaths;
    sessionId: string;
    toolCallId: string;
    toolName: string;
    maxChars?: number;
  },
): { output: string; spilledPath?: string } {
  const limit = options.maxChars ?? DEFAULT_SPILL_CHAR_LIMIT;
  if (output.length <= limit) {
    return { output };
  }

  const spillDir = path.join(options.paths.spilloverDir, options.sessionId);
  fs.mkdirSync(spillDir, { recursive: true });
  const safeId = options.toolCallId.replace(/[^a-zA-Z0-9_-]+/g, "_");
  const filePath = path.join(spillDir, `${options.toolName}_${safeId}.txt`);
  fs.writeFileSync(filePath, output, "utf-8");

  const headSize = Math.floor(limit * 0.6);
  const tailSize = Math.floor(limit * 0.25);
  const omitted = output.length - headSize - tailSize;
  const compacted = [
    output.slice(0, headSize),
    `\n\n...[truncated ${omitted} chars; full output saved to ${filePath}]...\n\n`,
    output.slice(-tailSize),
  ].join("");

  return { output: compacted, spilledPath: filePath };
}

/**
 * Compute deterministic context budget breakdown and step-by-step token trajectory
 * along the active SessionDAG path so users can observe how context evolves over time.
 */
export function buildContextTelemetry(options: {
  activePath: SessionEntry[];
  promptTokens: number;
  contextWindow: number;
  compaction: CompactionSettings;
}): ContextTelemetrySnapshot {
  const { activePath, promptTokens, contextWindow, compaction } = options;
  const safeWindow = Math.max(1, contextWindow);
  const compactionThreshold = Math.max(4096, safeWindow - compaction.reserveTokens);

  const trajectory: ContextStepPoint[] = [
    {
      step: 0,
      nodeId: "system-baseline",
      kind: "system",
      label: "System Prompt Baseline",
      timestamp: activePath[0]?.timestamp ?? new Date().toISOString(),
      deltaTokens: promptTokens,
      totalTokens: promptTokens,
      pctOfWindow: Number(((promptTokens / safeWindow) * 100).toFixed(2)),
    },
  ];

  let runningTotal = promptTokens;
  let compactionCount = 0;
  let spilloverCount = 0;

  let activeUser = 0;
  let activeAssistant = 0;
  let activeTool = 0;

  let stepIdx = 0;
  for (const entry of activePath) {
    if (entry.kind === "compaction") {
      stepIdx += 1;
      compactionCount += 1;
      const before = runningTotal;
      const summaryTok = estimateTokens(entry.summary ?? "");
      const after = entry.tokensAfter
        ? Math.max(promptTokens, entry.tokensAfter)
        : promptTokens + summaryTok;
      const delta = after - before;
      runningTotal = after;
      // Reset active turn breakdown on compaction epoch boundary
      activeUser = 0;
      activeAssistant = 0;
      activeTool = 0;

      trajectory.push({
        step: stepIdx,
        nodeId: entry.id,
        kind: "compaction",
        label: `Compaction Epoch #${compactionCount} (${before.toLocaleString()} → ${after.toLocaleString()} tok)`,
        timestamp: entry.timestamp,
        deltaTokens: delta,
        totalTokens: runningTotal,
        pctOfWindow: Number(((runningTotal / safeWindow) * 100).toFixed(2)),
        isCompaction: true,
      });
      continue;
    }

    if (entry.kind === "message" && entry.message) {
      const msg = entry.message;
      if (msg.role === "system") continue;
      stepIdx += 1;
      const msgTokens = estimateMessagesTokens([msg]);
      runningTotal += msgTokens;

      const isSpilled =
        msg.role === "tool" &&
        (msg.content.includes("full output saved to") || msg.content.length > 12_000);
      if (isSpilled) spilloverCount += 1;

      if (msg.role === "user") activeUser += msgTokens;
      else if (msg.role === "assistant") activeAssistant += msgTokens;
      else if (msg.role === "tool") activeTool += msgTokens;

      const preview = (msg.content || "").replace(/\s+/g, " ").trim().slice(0, 72);
      const label =
        msg.role === "tool"
          ? `${msg.toolName || "tool"}${msg.isError ? " (error)" : ""}: ${preview || "done"}`
          : msg.role === "assistant" && !preview && msg.toolCalls?.length
            ? `Plan tools: ${msg.toolCalls.map((tc) => tc.name).join(", ")}`
            : preview || `(${msg.role})`;

      trajectory.push({
        step: stepIdx,
        nodeId: entry.id,
        kind: msg.role,
        label,
        toolName: msg.toolName ?? msg.toolCalls?.[0]?.name,
        timestamp: entry.timestamp,
        deltaTokens: msgTokens,
        totalTokens: runningTotal,
        pctOfWindow: Number(((runningTotal / safeWindow) * 100).toFixed(2)),
        isError: msg.isError,
        isSpilled,
      });
    }
  }

  const totalActive = promptTokens + activeUser + activeAssistant + activeTool;
  const breakdown: ContextBreakdown = {
    systemPrompt: promptTokens,
    user: activeUser,
    assistant: activeAssistant,
    tool: activeTool,
    available: Math.max(0, safeWindow - totalActive),
    compactionThreshold,
    totalActive,
  };

  return {
    contextWindow: safeWindow,
    reserveTokens: compaction.reserveTokens,
    keepRecentTokens: compaction.keepRecentTokens,
    compactionEnabled: compaction.enabled,
    compactionCount,
    spilloverCount,
    breakdown,
    trajectory,
  };
}
