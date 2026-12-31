import fs from "node:fs";
import path from "node:path";
import { createTwoFilesPatch } from "diff";
import type { StructuredDiff } from "@piflow/core";

export function resolveWorkspacePath(workspace: string, inputPath: string): string {
  const root = path.resolve(workspace);
  const resolved = path.resolve(root, inputPath);
  const rel = path.relative(root, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Path '${inputPath}' escapes workspace root '${root}'.`);
  }
  return resolved;
}

export function buildStructuredDiff(
  displayPath: string,
  beforeText: string,
  afterText: string,
  isNewFile: boolean,
): StructuredDiff {
  const normPath = displayPath.replace(/\\/g, "/");
  const unifiedDiff = createTwoFilesPatch(
    isNewFile ? "/dev/null" : `a/${normPath}`,
    `b/${normPath}`,
    beforeText,
    afterText,
    "",
    "",
    { context: 3 },
  );

  let additions = 0;
  let deletions = 0;
  for (const line of unifiedDiff.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) additions += 1;
    else if (line.startsWith("-")) deletions += 1;
  }

  return {
    path: normPath,
    unifiedDiff,
    additions,
    deletions,
    isNewFile,
  };
}

export interface EditSpec {
  oldText: string;
  newText: string;
}

export function applyAtomicEditsToText(
  originalText: string,
  edits: EditSpec[],
  displayPath: string,
): { ok: true; nextText: string; diff: StructuredDiff } | { ok: false; error: string } {
  if (!edits.length) {
    return { ok: false, error: "At least one edit block is required." };
  }

  const isCrlf = originalText.includes("\r\n");
  const normOrig = originalText.replace(/\r\n/g, "\n");
  const matches: Array<{ start: number; end: number; newText: string; idx: number }> = [];

  for (let i = 0; i < edits.length; i++) {
    const oldNorm = edits[i].oldText.replace(/\r\n/g, "\n");
    const newNorm = edits[i].newText.replace(/\r\n/g, "\n");
    if (!oldNorm) {
      return { ok: false, error: `Edit #${i + 1}: oldText cannot be empty.` };
    }

    const first = normOrig.indexOf(oldNorm);
    if (first === -1) {
      return {
        ok: false,
        error: `Edit #${i + 1}: oldText not found in ${displayPath}. Read the file first to verify exact text.`,
      };
    }
    const second = normOrig.indexOf(oldNorm, first + 1);
    if (second !== -1) {
      return {
        ok: false,
        error: `Edit #${i + 1}: oldText matched multiple locations in ${displayPath}. Provide more surrounding context.`,
      };
    }

    matches.push({ start: first, end: first + oldNorm.length, newText: newNorm, idx: i + 1 });
  }

  matches.sort((a, b) => a.start - b.start);
  for (let i = 0; i < matches.length - 1; i++) {
    if (matches[i].end > matches[i + 1].start) {
      return {
        ok: false,
        error: `Overlapping edit ranges between edit #${matches[i].idx} and edit #${matches[i + 1].idx}.`,
      };
    }
  }

  let modified = normOrig;
  for (const m of [...matches].sort((a, b) => b.start - a.start)) {
    modified = modified.slice(0, m.start) + m.newText + modified.slice(m.end);
  }

  const diff = buildStructuredDiff(displayPath, normOrig, modified, false);
  const finalText = isCrlf ? modified.replace(/\n/g, "\r\n") : modified;
  return { ok: true, nextText: finalText, diff };
}

/**
 * Compute a pre-write StructuredDiff preview for `write` or `edit` tool calls
 * BEFORE touching the filesystem (used by the async HITL approval card).
 */
export function computePreWriteDiffPreview(
  workspace: string,
  toolName: string,
  args: Record<string, unknown>,
): StructuredDiff | undefined {
  const relPath = typeof args.path === "string" ? args.path : "";
  if (!relPath) return undefined;

  let resolved: string;
  try {
    resolved = resolveWorkspacePath(workspace, relPath);
  } catch {
    return undefined;
  }

  if (toolName === "write") {
    const content = typeof args.content === "string" ? args.content : "";
    const exists = fs.existsSync(resolved) && fs.statSync(resolved).isFile();
    const before = exists ? fs.readFileSync(resolved, "utf-8").replace(/\r\n/g, "\n") : "";
    const after = content.replace(/\r\n/g, "\n");
    return buildStructuredDiff(relPath, before, after, !exists);
  }

  if (toolName === "edit") {
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return undefined;
    const rawEdits = Array.isArray(args.edits) ? args.edits : [];
    const specs: EditSpec[] = [];
    for (const item of rawEdits) {
      if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        const oldText = typeof rec.oldText === "string" ? rec.oldText : "";
        const newText = typeof rec.newText === "string" ? rec.newText : "";
        specs.push({ oldText, newText });
      }
    }
    const before = fs.readFileSync(resolved, "utf-8");
    const applied = applyAtomicEditsToText(before, specs, relPath);
    return applied.ok ? applied.diff : undefined;
  }

  return undefined;
}
