import fs from "node:fs";
import path from "node:path";
import {
  type AgentPaths,
  estimateTokens,
  type MemoryDocumentSnapshot,
  type MemoryEntry,
  type MemorySnapshot,
  type PiflowPlugin,
  type SettingsScope,
} from "@piflow/core";

function resolveMemoryPath(paths: AgentPaths, workspace: string, scope: SettingsScope): string {
  return scope === "global" ? paths.memoryPath : paths.projectMemoryPath(workspace);
}

function readRawText(filePath: string): { exists: boolean; rawText: string } {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return { exists: false, rawText: "" };
  }
  return { exists: true, rawText: fs.readFileSync(filePath, "utf-8") };
}

function atomicWrite(filePath: string, content: string): void {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const tmp = `${resolved}.tmp`;
  fs.writeFileSync(tmp, content, "utf-8");
  fs.renameSync(tmp, resolved);
}

export function parseMemoryMarkdown(rawText: string, scope: SettingsScope): MemoryEntry[] {
  const entries: MemoryEntry[] = [];
  const lines = rawText.replace(/\r\n/g, "\n").split("\n");
  let currentCategory = "General";

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const heading = /^#{1,3}\s+(.+)$/.exec(trimmed);
    if (heading) {
      currentCategory = heading[1].trim();
      continue;
    }
    const bullet = /^[-*+]\s+(.+)$/.exec(trimmed);
    if (bullet) {
      const text = bullet[1].trim();
      if (text) {
        entries.push({
          id: `${scope}:${i}`,
          category: currentCategory,
          text,
          scope,
        });
      }
    }
  }
  return entries;
}

export function inspectMemoryDocument(
  paths: AgentPaths,
  workspace: string,
  scope: SettingsScope,
): MemoryDocumentSnapshot {
  const filePath = resolveMemoryPath(paths, workspace, scope);
  const { exists, rawText } = readRawText(filePath);
  const entries = parseMemoryMarkdown(rawText, scope);
  const tokens = rawText.trim() ? estimateTokens(rawText) : 0;
  return {
    scope,
    path: filePath,
    exists,
    rawText,
    tokens,
    entries,
  };
}

export function inspectMemory(paths: AgentPaths, workspace: string): MemorySnapshot {
  const globalDoc = inspectMemoryDocument(paths, workspace, "global");
  const projectDoc = inspectMemoryDocument(paths, workspace, "project");
  return {
    global: globalDoc,
    project: projectDoc,
    totalTokens: globalDoc.tokens + projectDoc.tokens,
  };
}

export function saveRawMemory(
  paths: AgentPaths,
  workspace: string,
  scope: SettingsScope,
  rawText: string,
): MemorySnapshot {
  const filePath = resolveMemoryPath(paths, workspace, scope);
  const normalized = rawText.endsWith("\n") || rawText === "" ? rawText : `${rawText}\n`;
  atomicWrite(filePath, normalized);
  return inspectMemory(paths, workspace);
}

export function addMemoryEntry(
  paths: AgentPaths,
  workspace: string,
  scope: SettingsScope,
  category: string,
  text: string,
): MemorySnapshot {
  const cleanCat = category.trim() || "General";
  const cleanText = text.replace(/\r?\n/g, " ").trim();
  if (!cleanText) {
    throw new Error("Memory entry text cannot be empty");
  }

  const filePath = resolveMemoryPath(paths, workspace, scope);
  const { rawText } = readRawText(filePath);
  const lines = rawText ? rawText.replace(/\r\n/g, "\n").split("\n") : [];
  while (lines.length > 0 && !lines[lines.length - 1].trim()) {
    lines.pop();
  }

  // Try inserting under matching ## heading
  let targetHeaderIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = /^##\s+(.+)$/.exec(lines[i].trim());
    if (m && m[1].trim().toLowerCase() === cleanCat.toLowerCase()) {
      targetHeaderIdx = i;
      break;
    }
  }

  if (targetHeaderIdx >= 0) {
    let insertAt = targetHeaderIdx + 1;
    while (insertAt < lines.length && !/^#{1,3}\s+/.test(lines[insertAt].trim())) {
      insertAt += 1;
    }
    while (insertAt > targetHeaderIdx + 1 && !lines[insertAt - 1].trim()) {
      insertAt -= 1;
    }
    lines.splice(insertAt, 0, `- ${cleanText}`);
  } else {
    if (lines.length > 0) lines.push("");
    lines.push(`## ${cleanCat}`, `- ${cleanText}`);
  }

  atomicWrite(filePath, `${lines.join("\n")}\n`);
  return inspectMemory(paths, workspace);
}

export function deleteMemoryEntry(
  paths: AgentPaths,
  workspace: string,
  scope: SettingsScope,
  entryId: string,
): MemorySnapshot {
  const parts = entryId.split(":");
  const lineIndex = Number(parts[1]);
  if (parts[0] !== scope || !Number.isInteger(lineIndex) || lineIndex < 0) {
    throw new Error(`Invalid memory entry ID '${entryId}'`);
  }

  const filePath = resolveMemoryPath(paths, workspace, scope);
  const { exists, rawText } = readRawText(filePath);
  if (!exists) return inspectMemory(paths, workspace);

  const lines = rawText.replace(/\r\n/g, "\n").split("\n");
  if (lineIndex < lines.length) {
    lines.splice(lineIndex, 1);
  }
  const next = lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
  atomicWrite(filePath, next ? `${next}\n` : "");
  return inspectMemory(paths, workspace);
}

/**
 * Built-in Memory Plugin: mounts ~/.piflow/MEMORY.md and <workspace>/.piflow/MEMORY.md
 * as live-editable, toggleable prompt layers and exposes a `remember` tool for the Agent.
 */
export function createMemoryPlugin(paths: AgentPaths, workspace: string): PiflowPlugin {
  return {
    id: "piflow.memory",
    name: "Persistent Markdown Memory",
    version: "0.2.0",
    description:
      "Persists long-term preferences and repository facts in ~/.piflow/MEMORY.md and .piflow/MEMORY.md, injecting them as inspectable prompt layers.",
    builtin: true,
    setup(ctx) {
      ctx.registerPromptLayer({
        id: "memory:user",
        layer: () => {
          const doc = inspectMemoryDocument(paths, workspace, "global");
          return {
            id: "memory:user",
            kind: "memory",
            title: "User MEMORY.md",
            description: "Personal long-term memory across all workspaces (~/.piflow/MEMORY.md).",
            sourcePath: doc.path,
            editableTarget: "user_memory",
            editable: true,
            content: doc.rawText.trim() ? `# User Memory\n\n${doc.rawText.trim()}` : "",
            pluginId: "piflow.memory",
          };
        },
      });

      ctx.registerPromptLayer({
        id: "memory:workspace",
        layer: () => {
          const doc = inspectMemoryDocument(paths, workspace, "project");
          return {
            id: "memory:workspace",
            kind: "memory",
            title: "Workspace .piflow/MEMORY.md",
            description: "Project-specific architectural decisions, conventions, and recurring context.",
            sourcePath: doc.path,
            editableTarget: "workspace_memory",
            editable: true,
            content: doc.rawText.trim() ? `# Workspace Memory\n\n${doc.rawText.trim()}` : "",
            pluginId: "piflow.memory",
          };
        },
      });

      ctx.registerTool({
        name: "remember",
        description:
          "Save a concise, reusable fact or decision to persistent MEMORY.md (workspace or global scope).",
        isParallelSafe: false,
        mutatesFiles: true,
        parameters: {
          type: "object",
          properties: {
            category: {
              type: "string",
              description: "Section heading, e.g. Architecture, Preferences, Commands",
            },
            fact: {
              type: "string",
              description: "Concise single-line fact to remember",
            },
            scope: {
              type: "string",
              enum: ["project", "global"],
              description: "Save to workspace .piflow/MEMORY.md (default) or user ~/.piflow/MEMORY.md",
            },
          },
          required: ["fact"],
        },
        async execute(args) {
          const fact = String(args.fact ?? "").trim();
          if (!fact) {
            return { ok: false, output: "", error: "Missing required 'fact' parameter" };
          }
          const category = String(args.category ?? "Notes").trim() || "Notes";
          const scope: SettingsScope = args.scope === "global" ? "global" : "project";
          const snap = addMemoryEntry(paths, workspace, scope, category, fact);
          const target = scope === "global" ? snap.global.path : snap.project.path;
          return {
            ok: true,
            output: `Saved memory to ${target} under [${category}]: ${fact}`,
          };
        },
      });
    },
  };
}
