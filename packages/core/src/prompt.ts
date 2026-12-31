import fs from "node:fs";
import path from "node:path";
import { estimateTokens } from "./context.js";
import { AgentPaths } from "./paths.js";
import { PluginHost } from "./plugin.js";
import type {
  PromptAssemblySnapshot,
  PromptLayerInfo,
  PromptLayerKind,
  ToolSchemaInfo,
} from "./types.js";

export const BASE_SYSTEM_PROMPT = [
  "You are Piflow, a minimalist, transparent AI coding agent harness.",
  "Follow these core engineering principles:",
  "1. Read files before modifying them and make surgical, minimal edits.",
  "2. Prefer verifiable actions (running tests, typechecks, inspecting diffs) over assumptions.",
  "3. Respect workspace boundaries and permission policies; if a tool call is denied with user feedback, adapt your plan immediately.",
  "4. Keep explanations concise, concrete, and grounded in observed file contents and command outputs.",
].join("\n");

function readFileIfExists(filePath: string): string {
  try {
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      return fs.readFileSync(filePath, "utf-8");
    }
  } catch {
    // Ignore unreadable files
  }
  return "";
}

function formatToolsSummary(tools: ToolSchemaInfo[]): string {
  if (tools.length === 0) return "";
  const lines = ["# Available Tools"];
  for (const t of tools) {
    const flags = [
      t.isParallelSafe ? "parallel-safe" : "serial",
      t.mutatesFiles ? "mutating" : "read-only",
      `plugin:${t.pluginId}`,
    ].join(", ");
    lines.push(`- **${t.name}** (${flags}): ${t.description}`);
  }
  return lines.join("\n");
}

export type EditablePromptTarget =
  | "user_system"
  | "workspace_system"
  | "workspace_agents"
  | "user_memory"
  | "workspace_memory";

export function resolveEditablePromptPath(
  paths: AgentPaths,
  workspace: string,
  target: EditablePromptTarget,
): string {
  switch (target) {
    case "user_system":
      return paths.systemPromptPath;
    case "workspace_system":
      return paths.projectSystemPromptPath(workspace);
    case "workspace_agents":
      return paths.projectAgentsMdPath(workspace);
    case "user_memory":
      return paths.memoryPath;
    case "workspace_memory":
      return paths.projectMemoryPath(workspace);
  }
}

export function savePromptFile(
  paths: AgentPaths,
  workspace: string,
  target: EditablePromptTarget,
  content: string,
): string {
  const filePath = resolveEditablePromptPath(paths, workspace, target);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf-8");
  return filePath;
}

export interface AssemblePromptOptions {
  paths: AgentPaths;
  workspace: string;
  pluginHost: PluginHost;
  disabledLayerIds?: string[];
  compactionSummary?: string | null;
  contextWindow: number;
}

/**
 * Assemble the final system prompt transparently from discrete, inspectable layers
 * with exact per-layer token accounting and toggle support.
 */
export function assemblePrompt(options: AssemblePromptOptions): PromptAssemblySnapshot {
  const {
    paths,
    workspace,
    pluginHost,
    disabledLayerIds = [],
    compactionSummary = null,
    contextWindow,
  } = options;
  const disabledSet = new Set(disabledLayerIds);

  const rawLayers: Array<Omit<PromptLayerInfo, "enabled" | "tokens" | "charCount">> = [];

  // 1. Built-in base instructions
  rawLayers.push({
    id: "core:base",
    kind: "base",
    title: "Piflow Base System Prompt",
    description: "Core minimalist agent behavior and engineering discipline.",
    editable: false,
    content: BASE_SYSTEM_PROMPT,
    pluginId: "core",
  });

  // 2. User global ~/.piflow/SYSTEM.md
  const userSystemPath = paths.systemPromptPath;
  const userSystemContent = readFileIfExists(userSystemPath);
  rawLayers.push({
    id: "file:user-system",
    kind: "system_file",
    title: "User SYSTEM.md",
    description: "Personal global instructions applied across all workspaces (~/.piflow/SYSTEM.md).",
    sourcePath: userSystemPath,
    editableTarget: "user_system",
    editable: true,
    content: userSystemContent,
  });

  // 3. Workspace .piflow/SYSTEM.md
  const wsSystemPath = paths.projectSystemPromptPath(workspace);
  const wsSystemContent = readFileIfExists(wsSystemPath);
  rawLayers.push({
    id: "file:workspace-system",
    kind: "system_file",
    title: "Workspace .piflow/SYSTEM.md",
    description: "Project-specific system prompt override committed with your repository.",
    sourcePath: wsSystemPath,
    editableTarget: "workspace_system",
    editable: true,
    content: wsSystemContent,
  });

  // 4. Workspace AGENTS.md
  const agentsMdPath = paths.projectAgentsMdPath(workspace);
  const agentsMdContent = readFileIfExists(agentsMdPath);
  rawLayers.push({
    id: "file:workspace-agents",
    kind: "project_file",
    title: "Workspace AGENTS.md",
    description: "Repository coding conventions, architecture notes, and commands.",
    sourcePath: agentsMdPath,
    editableTarget: "workspace_agents",
    editable: true,
    content: agentsMdContent,
  });

  // 5. Plugin-contributed layers (e.g., Skills, custom context providers)
  for (const { pluginId, contribution } of pluginHost.listPromptLayerContributions()) {
    const contributed = contribution.layer();
    if (contributed) {
      rawLayers.push({
        ...contributed,
        pluginId: contributed.pluginId ?? pluginId,
      });
    }
  }

  // 6. Active tools summary & schemas budget
  const toolSchemas = pluginHost.listToolSchemas();
  const toolsSummary = formatToolsSummary(toolSchemas);
  const toolSchemaTokens = estimateTokens(JSON.stringify(toolSchemas));
  rawLayers.push({
    id: "core:tools",
    kind: "tools",
    title: `Active Tools (${toolSchemas.length})`,
    description: "Registered tool guidelines and JSON parameter schemas injected into model calls.",
    editable: false,
    content: toolsSummary,
    pluginId: "core",
  });

  // 7. Compaction summary (if present in active session epoch)
  if (compactionSummary && compactionSummary.trim()) {
    rawLayers.push({
      id: "session:compaction",
      kind: "compaction",
      title: "Compacted Context Summary",
      description: "Epoch summary replacing earlier pruned conversation history.",
      editable: false,
      content: compactionSummary.trim(),
    });
  }

  const breakdown: Record<PromptLayerKind, number> = {
    base: 0,
    system_file: 0,
    project_file: 0,
    memory: 0,
    skill: 0,
    tools: 0,
    compaction: 0,
  };

  const layers: PromptLayerInfo[] = rawLayers.map((raw) => {
    const enabled = !disabledSet.has(raw.id);
    const baseTokens = raw.content.trim() ? estimateTokens(raw.content) : 0;
    const tokens = raw.id === "core:tools" ? baseTokens + toolSchemaTokens : baseTokens;
    if (enabled) {
      breakdown[raw.kind] += tokens;
    }
    return {
      ...raw,
      enabled,
      tokens,
      charCount: raw.content.length,
    };
  });

  const compiledParts = layers
    .filter((l) => l.enabled && l.content.trim().length > 0)
    .map((l) => l.content.trim());

  const compiledPrompt = compiledParts.join("\n\n");
  const totalTokens = layers
    .filter((l) => l.enabled)
    .reduce((acc, layer) => acc + layer.tokens, 0);

  return {
    layers,
    compiledPrompt,
    totalTokens,
    contextWindow,
    breakdown,
  };
}
