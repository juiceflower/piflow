import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AgentPaths, type LLMProviderAdapter } from "@piflow/core";
import { FileMutationQueue, PiflowRuntime } from "@piflow/runtime";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe("@piflow/runtime — FileMutationQueue, Structured Diff, Skills & Async HITL", () => {
  it("serializes concurrent writes to the same file via FileMutationQueue", async () => {
    const queue = new FileMutationQueue();
    const trace: string[] = [];

    await Promise.all([
      queue.runExclusive("a.txt", async () => {
        trace.push("start-1");
        await new Promise((r) => setTimeout(r, 30));
        trace.push("end-1");
      }),
      queue.runExclusive("a.txt", async () => {
        trace.push("start-2");
        trace.push("end-2");
      }),
    ]);

    expect(trace).toEqual(["start-1", "end-1", "start-2", "end-2"]);
  });

  it("suspends mutating edit on Promise HITL with pre-write diff preview and handles approve/deny feedback", async () => {
    const tmp = makeTempDir("piflow-hitl-");
    const paths = new AgentPaths(path.join(tmp, "home"));
    const ws = path.join(tmp, "repo");
    fs.mkdirSync(ws, { recursive: true });
    fs.writeFileSync(path.join(ws, "hello.ts"), 'export const msg = "old";\n', "utf-8");

    // Create a workspace skill to verify SkillsPlugin prompt layer contribution
    const skillDir = path.join(ws, ".piflow", "skills", "clean-code");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, "SKILL.md"),
      "---\nname: clean-code\ndescription: Enforce clean TypeScript\n---\nAlways use strict types.\n",
      "utf-8",
    );

    let step = 0;
    const seenToolResults: string[] = [];
    const fakeAdapter: LLMProviderAdapter = {
      async *stream(req) {
        step += 1;
        const lastTool = [...req.messages].reverse().find((m) => m.role === "tool");
        if (lastTool) seenToolResults.push(lastTool.content);

        if (step === 1) {
          // First attempt: edit hello.ts -> will be denied with feedback
          yield {
            type: "tool_call",
            toolCall: {
              id: "call_edit_1",
              name: "edit",
              arguments: {
                path: "hello.ts",
                edits: [{ oldText: '"old"', newText: '"bad"' }],
              },
            },
          };
        } else if (step === 2) {
          // Second attempt after user feedback: edit hello.ts -> will be approved
          yield {
            type: "tool_call",
            toolCall: {
              id: "call_edit_2",
              name: "edit",
              arguments: {
                path: "hello.ts",
                edits: [{ oldText: '"old"', newText: '"new"' }],
              },
            },
          };
        } else {
          yield { type: "text_delta", delta: "Updated hello.ts cleanly." };
        }
      },
    };

    const runtime = new PiflowRuntime({
      workspace: ws,
      paths,
      customAdapter: fakeAdapter,
    });
    await runtime.init();

    // Verify skill was discovered as an inspectable prompt layer
    const snap = runtime.getSnapshot();
    expect(snap.promptAssembly.layers.some((l) => l.id === "skill:clean-code")).toBe(true);

    const approvalPreviews: Array<{ requestId: string; diff?: string }> = [];
    runtime.onEvent((evt) => {
      if (evt.type === "permission_request") {
        approvalPreviews.push({
          requestId: evt.request.requestId,
          diff: evt.request.diffPreview?.unifiedDiff,
        });
        if (approvalPreviews.length === 1) {
          // File MUST NOT be modified on disk yet before approval!
          expect(fs.readFileSync(path.join(ws, "hello.ts"), "utf-8")).toContain('"old"');
          runtime.resolvePermission(evt.request.requestId, {
            action: "deny",
            feedback: 'Use "new" instead of "bad"',
          });
        } else {
          runtime.resolvePermission(evt.request.requestId, {
            action: "allow_once",
          });
        }
      }
    });

    await runtime.runPrompt("Update greeting");

    expect(approvalPreviews).toHaveLength(2);
    expect(approvalPreviews[0].diff).toContain('-"old"'.replace('"old"', 'export const msg = "old";'));
    expect(seenToolResults[0]).toContain('Use "new" instead of "bad"');
    expect(fs.readFileSync(path.join(ws, "hello.ts"), "utf-8")).toBe('export const msg = "new";\n');

    await runtime.dispose();
  });

  it("blocks .env modifications by default and honors declarative deny rules", async () => {
    const tmp = makeTempDir("piflow-rules-");
    const paths = new AgentPaths(path.join(tmp, "home"));
    const ws = path.join(tmp, "repo");
    fs.mkdirSync(ws, { recursive: true });

    const runtime = new PiflowRuntime({ workspace: ws, paths, customAdapter: null });
    await runtime.init();

    const envPolicy = runtime.permissions.evaluatePolicy(runtime.getSnapshot().settings.effective, "write", ".env");
    expect(envPolicy.effect).toBe("deny");

    runtime.updateSetting({
      scope: "project",
      fieldPath: "permissionRules",
      value: [{ effect: "allow", tool: "bash", pattern: "echo *", reason: "Allow echo commands" }],
    });

    const echoPolicy = runtime.permissions.evaluatePolicy(
      runtime.getSnapshot().settings.effective,
      "bash",
      "echo hello",
    );
    expect(echoPolicy.effect).toBe("allow");

    await runtime.dispose();
  });
});
