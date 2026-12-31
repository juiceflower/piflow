import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { PiflowPlugin } from "@piflow/core";
import {
  applyAtomicEditsToText,
  buildStructuredDiff,
  type EditSpec,
  resolveWorkspacePath,
} from "./diff.js";
import { FileMutationQueue } from "./mutex.js";

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  ".venv",
  "__pycache__",
  ".pytest_cache",
  ".pytest_tmp",
  "coverage",
]);

function walkWorkspaceFiles(root: string, maxFiles = 500): string[] {
  const results: string[] = [];
  const stack: string[] = [root];

  while (stack.length > 0 && results.length < maxFiles) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          stack.push(path.join(dir, entry.name));
        }
      } else if (entry.isFile()) {
        results.push(path.join(dir, entry.name));
      }
    }
  }
  return results;
}

function runShellCommand(
  command: string,
  cwd: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve, reject) => {
    const isWin = process.platform === "win32";
    const child = isWin
      ? spawn("powershell.exe", ["-NoProfile", "-Command", command], { cwd, windowsHide: true })
      : spawn("sh", ["-c", command], { cwd });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      fn();
    };

    const onAbort = () => {
      child.kill("SIGTERM");
      finish(() => reject(new Error("Command aborted by user")));
    };

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      finish(() =>
        resolve({
          stdout,
          stderr: `${stderr}\n[Timed out after ${timeoutMs}ms]`.trim(),
          exitCode: 124,
        }),
      );
    }, timeoutMs);

    signal.addEventListener("abort", onAbort, { once: true });

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf-8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf-8");
    });
    child.on("error", (err) => finish(() => reject(err)));
    child.on("close", (code) => {
      finish(() => resolve({ stdout, stderr, exitCode: code ?? 0 }));
    });
  });
}

/**
 * Built-in Workspace Tools Plugin: read, write, edit (with structured diff & per-file mutex),
 * bash, grep, and find.
 */
export function createWorkspaceToolsPlugin(): PiflowPlugin {
  const mutex = new FileMutationQueue();

  return {
    id: "piflow.workspace-tools",
    name: "Workspace Tools",
    version: "0.2.0",
    description: "Core Pi-minimal workspace primitives (read, write, edit, bash, grep, find) with per-file mutation mutex and structured diffs.",
    builtin: true,
    setup(ctx) {
      ctx.provideService("fileMutationQueue", mutex);

      ctx.registerTool({
        name: "read",
        description: "Read a UTF-8 file from the workspace with optional line range.",
        isParallelSafe: true,
        mutatesFiles: false,
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "Relative path inside the workspace." },
            startLine: { type: "integer", minimum: 1, description: "Optional 1-indexed start line." },
            endLine: { type: "integer", minimum: 1, description: "Optional 1-indexed end line." },
          },
          required: ["path"],
        },
        async execute(args, execCtx) {
          const relPath = String(args.path ?? "");
          const target = resolveWorkspacePath(execCtx.workspace, relPath);
          if (!fs.existsSync(target)) {
            return { ok: false, output: "", error: `File not found: ${relPath}` };
          }
          if (fs.statSync(target).isDirectory()) {
            return { ok: false, output: "", error: `Path is a directory: ${relPath}` };
          }
          const lines = fs.readFileSync(target, "utf-8").split(/\r?\n/);
          const start = Math.max(1, Number(args.startLine ?? 1));
          const end = Math.min(lines.length, Number(args.endLine ?? Math.min(lines.length, start + 399)));
          const numbered = lines
            .slice(start - 1, end)
            .map((line, i) => `${start + i}: ${line}`)
            .join("\n");
          return {
            ok: true,
            output: `File: ${relPath} (lines ${start}-${end} of ${lines.length})\n${numbered}`,
          };
        },
      });

      ctx.registerTool({
        name: "write",
        description: "Create or overwrite a file in the workspace and return a structured unified diff.",
        isParallelSafe: false,
        mutatesFiles: true,
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "Relative path inside the workspace." },
            content: { type: "string", description: "Full UTF-8 file content to write." },
          },
          required: ["path", "content"],
        },
        async execute(args, execCtx) {
          const relPath = String(args.path ?? "");
          const content = String(args.content ?? "");
          const target = resolveWorkspacePath(execCtx.workspace, relPath);

          return mutex.runExclusive(target, async () => {
            const exists = fs.existsSync(target) && fs.statSync(target).isFile();
            const before = exists ? fs.readFileSync(target, "utf-8").replace(/\r\n/g, "\n") : "";
            const after = content.replace(/\r\n/g, "\n");
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, content, "utf-8");
            const diff = buildStructuredDiff(relPath, before, after, !exists);
            return {
              ok: true,
              output: `Wrote ${relPath} (+${diff.additions}/-${diff.deletions} lines).`,
              diff,
            };
          });
        },
      });

      ctx.registerTool({
        name: "edit",
        description: "Apply atomic exact-match edits to a workspace file and return a structured unified diff.",
        isParallelSafe: false,
        mutatesFiles: true,
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "Relative path inside the workspace." },
            edits: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  oldText: { type: "string", description: "Exact unique text to replace." },
                  newText: { type: "string", description: "Replacement text." },
                },
                required: ["oldText", "newText"],
              },
            },
          },
          required: ["path", "edits"],
        },
        async execute(args, execCtx) {
          const relPath = String(args.path ?? "");
          const rawEdits = Array.isArray(args.edits) ? args.edits : [];
          const specs: EditSpec[] = rawEdits
            .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === "object"))
            .map((e) => ({ oldText: String(e.oldText ?? ""), newText: String(e.newText ?? "") }));
          const target = resolveWorkspacePath(execCtx.workspace, relPath);

          return mutex.runExclusive(target, async () => {
            if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
              return { ok: false, output: "", error: `File not found: ${relPath}` };
            }
            const original = fs.readFileSync(target, "utf-8");
            const applied = applyAtomicEditsToText(original, specs, relPath);
            if (!applied.ok) {
              return { ok: false, output: "", error: applied.error };
            }
            fs.writeFileSync(target, applied.nextText, "utf-8");
            return {
              ok: true,
              output: `Applied ${specs.length} edit(s) to ${relPath} (+${applied.diff.additions}/-${applied.diff.deletions}).\n${applied.diff.unifiedDiff}`,
              diff: applied.diff,
            };
          });
        },
      });

      ctx.registerTool({
        name: "bash",
        description: "Execute a shell command inside the workspace with timeout and cancellation support.",
        isParallelSafe: false,
        mutatesFiles: true,
        parameters: {
          type: "object",
          properties: {
            command: { type: "string", description: "Shell command to run." },
            timeoutMs: { type: "integer", minimum: 1000, maximum: 120000 },
          },
          required: ["command"],
        },
        async execute(args, execCtx) {
          const command = String(args.command ?? "").trim();
          if (!command) {
            return { ok: false, output: "", error: "Missing 'command' argument." };
          }
          const timeoutMs = Math.min(120_000, Math.max(1000, Number(args.timeoutMs ?? 30_000)));
          const res = await runShellCommand(command, execCtx.workspace, timeoutMs, execCtx.signal);
          const combined = [res.stdout, res.stderr].filter(Boolean).join("\n").trim();
          return {
            ok: res.exitCode === 0,
            output: combined || `(exit code ${res.exitCode})`,
            ...(res.exitCode !== 0 ? { error: combined || `Command exited with code ${res.exitCode}` } : {}),
            meta: { exitCode: res.exitCode },
          };
        },
      });

      ctx.registerTool({
        name: "grep",
        description: "Search for a text or regex pattern across workspace files.",
        isParallelSafe: true,
        mutatesFiles: false,
        parameters: {
          type: "object",
          properties: {
            pattern: { type: "string", description: "Substring or regular expression to search for." },
            maxResults: { type: "integer", minimum: 1, maximum: 200 },
          },
          required: ["pattern"],
        },
        async execute(args, execCtx) {
          const pattern = String(args.pattern ?? "");
          if (!pattern) return { ok: false, output: "", error: "Missing 'pattern' argument." };
          const maxResults = Math.min(200, Math.max(1, Number(args.maxResults ?? 50)));
          let regex: RegExp;
          try {
            regex = new RegExp(pattern, "i");
          } catch {
            regex = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
          }

          const files = walkWorkspaceFiles(execCtx.workspace);
          const hits: string[] = [];
          for (const file of files) {
            if (hits.length >= maxResults) break;
            try {
              const content = fs.readFileSync(file, "utf-8");
              const rel = path.relative(execCtx.workspace, file).replace(/\\/g, "/");
              const lines = content.split(/\r?\n/);
              for (let i = 0; i < lines.length; i++) {
                if (regex.test(lines[i])) {
                  hits.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 160)}`);
                  if (hits.length >= maxResults) break;
                }
              }
            } catch {
              continue;
            }
          }
          return {
            ok: true,
            output: hits.length > 0 ? hits.join("\n") : `No matches found for '${pattern}'.`,
          };
        },
      });

      ctx.registerTool({
        name: "find",
        description: "List workspace files optionally filtered by a substring or extension.",
        isParallelSafe: true,
        mutatesFiles: false,
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "Optional substring filter (e.g. '.ts' or 'settings')." },
            limit: { type: "integer", minimum: 1, maximum: 300 },
          },
        },
        async execute(args, execCtx) {
          const query = String(args.query ?? "").toLowerCase().trim();
          const limit = Math.min(300, Math.max(1, Number(args.limit ?? 100)));
          const files = walkWorkspaceFiles(execCtx.workspace, 800)
            .map((f) => path.relative(execCtx.workspace, f).replace(/\\/g, "/"))
            .filter((rel) => (!query ? true : rel.toLowerCase().includes(query)))
            .slice(0, limit);
          return {
            ok: true,
            output: files.length > 0 ? files.join("\n") : "No files matched.",
          };
        },
      });
    },
  };
}
