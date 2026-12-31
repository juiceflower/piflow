import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AgentEngine,
  AgentPaths,
  assemblePrompt,
  exportSettingsSchema,
  inspectSettings,
  type LLMProviderAdapter,
  PluginHost,
  savePromptFile,
  saveRawSettingsLayer,
  SessionDAG,
  SettingsValidationError,
  updateSettingsField,
} from "@piflow/core";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe("@piflow/core — PluginHost, Waterfall Hooks & Disposable Cleanup", () => {
  it("runs waterfall hooks in priority order and cleanly disposes plugin resources on disable", async () => {
    const host = new PluginHost();
    const order: string[] = [];
    let cleanedUp = false;

    await host.register({
      id: "plugin.alpha",
      name: "Alpha",
      version: "1.0.0",
      description: "First plugin",
      setup(ctx) {
        ctx.registerTool({
          name: "ping",
          description: "Ping tool",
          isParallelSafe: true,
          parameters: { type: "object", properties: {} },
          async execute() {
            return { ok: true, output: "pong" };
          },
        });
        ctx.registerHook(
          "beforeStep",
          async (_payload, next) => {
            order.push("alpha:before");
            await next();
            order.push("alpha:after");
          },
          { priority: 20, label: "Alpha Step Hook" },
        );
        ctx.onDispose(() => {
          cleanedUp = true;
        });
      },
    });

    await host.register({
      id: "plugin.beta",
      name: "Beta",
      version: "1.0.0",
      description: "Higher priority hook",
      setup(ctx) {
        ctx.registerHook(
          "beforeStep",
          async (_payload, next) => {
            order.push("beta:before");
            await next();
            order.push("beta:after");
          },
          { priority: 5, label: "Beta High Priority" },
        );
      },
    });

    await host.runWaterfall(
      "beforeStep",
      { iteration: 1, sessionId: "s1", messages: [] },
      async () => {
        order.push("terminal");
      },
    );

    expect(order).toEqual(["beta:before", "alpha:before", "terminal", "alpha:after", "beta:after"]);
    expect(host.getTool("ping")).toBeDefined();
    expect(host.getSnapshot().find((p) => p.id === "plugin.alpha")?.tools).toEqual(["ping"]);

    // Disabling Alpha must tear down its tool, hook, and custom disposable cleanly
    await host.disable("plugin.alpha");
    expect(cleanedUp).toBe(true);
    expect(host.getTool("ping")).toBeUndefined();

    order.length = 0;
    await host.runWaterfall("beforeStep", { iteration: 2, sessionId: "s1", messages: [] });
    expect(order).toEqual(["beta:before", "beta:after"]);
  });
});

describe("@piflow/core — Layered Settings & JSON Schema", () => {
  it("writes sparse overrides, tracks provenance, enforces privileged keys, and reports syntax diagnostics", () => {
    const tmp = makeTempDir("piflow-settings-");
    const paths = new AgentPaths(path.join(tmp, "home"));
    const ws = path.join(tmp, "repo");
    fs.mkdirSync(ws, { recursive: true });

    const schema = exportSettingsSchema("http://127.0.0.1:8765/api/schema/settings.json");
    expect(schema.title).toBe("Piflow Settings");
    expect(schema["x-piflow-privileged-keys"]).toEqual(["httpProxy", "projectTrust"]);

    // Sparse User update
    const s1 = updateSettingsField(paths, ws, { scope: "global", fieldPath: "theme", value: "dark" });
    expect(JSON.parse(fs.readFileSync(paths.settingsPath, "utf-8"))).toEqual({ theme: "dark" });
    expect(s1.effective.theme).toBe("dark");
    expect(s1.sources.theme).toBe("global");

    // Sparse Workspace nested update
    const s2 = updateSettingsField(paths, ws, {
      scope: "project",
      fieldPath: "compaction.reserveTokens",
      value: 4096,
    });
    expect(JSON.parse(fs.readFileSync(paths.projectSettingsPath(ws), "utf-8"))).toEqual({
      compaction: { reserveTokens: 4096 },
    });
    expect(s2.sources["compaction.reserveTokens"]).toBe("project");
    expect(s2.effective.compaction.reserveTokens).toBe(4096);

    // Privileged key blocked in workspace scope
    expect(() =>
      updateSettingsField(paths, ws, {
        scope: "project",
        fieldPath: "httpProxy",
        value: "http://evil:9999",
      }),
    ).toThrow(SettingsValidationError);

    // Unset prunes empty compaction object
    const s3 = updateSettingsField(paths, ws, {
      scope: "project",
      fieldPath: "compaction.reserveTokens",
      unset: true,
    });
    expect(JSON.parse(fs.readFileSync(paths.projectSettingsPath(ws), "utf-8"))).toEqual({});
    expect(s3.sources["compaction.reserveTokens"]).toBe("default");

    // Raw syntax error returns diagnostic
    try {
      saveRawSettingsLayer(paths, ws, { scope: "global", rawText: '{"theme": ' });
      throw new Error("Expected syntax error");
    } catch (err) {
      expect(err).toBeInstanceOf(SettingsValidationError);
      expect((err as SettingsValidationError).diagnostics[0].code).toBe("JSON_SYNTAX_ERROR");
    }

    expect(inspectSettings(paths, ws).effective.theme).toBe("dark");
  });
});

describe("@piflow/core — Layered Prompt Assembly & Session DAG", () => {
  it("assembles inspectable layers with token breakdown and respects layer toggles", async () => {
    const tmp = makeTempDir("piflow-prompt-");
    const paths = new AgentPaths(path.join(tmp, "home"));
    const ws = path.join(tmp, "repo");
    fs.mkdirSync(ws, { recursive: true });

    savePromptFile(paths, ws, "workspace_agents", "# Repo Guidelines\nAlways run vitest.");
    const host = new PluginHost();

    const full = assemblePrompt({
      paths,
      workspace: ws,
      pluginHost: host,
      contextWindow: 128_000,
    });
    expect(full.compiledPrompt).toContain("Always run vitest.");
    expect(full.breakdown.project_file).toBeGreaterThan(0);

    const toggled = assemblePrompt({
      paths,
      workspace: ws,
      pluginHost: host,
      disabledLayerIds: ["file:workspace-agents"],
      contextWindow: 128_000,
    });
    expect(toggled.compiledPrompt).not.toContain("Always run vitest.");
    expect(toggled.breakdown.project_file).toBe(0);
    expect(toggled.totalTokens).toBeLessThan(full.totalTokens);
  });

  it("supports JSONL persistence, DAG branching, forking, and compaction epochs", () => {
    const tmp = makeTempDir("piflow-dag-");
    const paths = new AgentPaths(path.join(tmp, "home"));
    const ws = path.join(tmp, "repo");
    fs.mkdirSync(ws, { recursive: true });

    const session = SessionDAG.create(paths, ws, { title: "Main Experiment" });
    const e1 = session.appendMessage({ role: "user", content: "Root question" });
    const e2 = session.appendMessage({ role: "assistant", content: "Branch A reply" });
    session.branchTo(e1.id);
    const e3 = session.appendMessage({ role: "assistant", content: "Branch B reply" });

    const tree = session.buildTreeNodes();
    expect(tree.length).toBe(3);
    expect(tree.find((n) => n.id === e3.id)?.isActive).toBe(true);
    expect(tree.find((n) => n.id === e2.id)?.isOnActivePath).toBe(false);

    // Compaction prunes prior epoch for model projection while preserving full DAG
    session.appendCompaction("Summary of branch B", 5000, 400);
    session.appendMessage({ role: "user", content: "Follow-up after compaction" });
    expect(session.getActiveMessages({ sinceLastCompaction: true })).toHaveLength(1);
    expect(session.getActiveMessages()).toHaveLength(3);

    // Fork from e2 creates independent session file
    const forked = session.forkFrom(paths, e2.id, "Forked A");
    expect(forked.id).not.toBe(session.id);
    expect(forked.getActiveMessages().map((m) => m.content)).toEqual([
      "Root question",
      "Branch A reply",
    ]);
  });
});

describe("@piflow/core — ReAct Loop, Parallel Tools, Cache Hit Rate & Spillover", () => {
  it("runs parallel-safe tools concurrently, spills large output, and computes CH%", async () => {
    const tmp = makeTempDir("piflow-loop-");
    const paths = new AgentPaths(path.join(tmp, "home"));
    paths.ensureDirectories();
    const ws = path.join(tmp, "repo");
    fs.mkdirSync(ws, { recursive: true });

    const host = new PluginHost();
    let maxConcurrent = 0;
    let inFlight = 0;

    await host.register({
      id: "test.tools",
      name: "Test Tools",
      version: "1.0.0",
      description: "Parallel + big output test",
      setup(ctx) {
        ctx.registerTool({
          name: "fast_read",
          description: "Parallel safe reader",
          isParallelSafe: true,
          parameters: { type: "object", properties: { label: { type: "string" } } },
          async execute(args) {
            inFlight += 1;
            maxConcurrent = Math.max(maxConcurrent, inFlight);
            await new Promise((r) => setTimeout(r, 30));
            inFlight -= 1;
            return {
              ok: true,
              output: args.big ? "X".repeat(15_000) : `read:${String(args.label)}`,
            };
          },
        });
      },
    });

    let callNum = 0;
    const fakeAdapter: LLMProviderAdapter = {
      async *stream() {
        callNum += 1;
        if (callNum === 1) {
          yield { type: "thinking_delta", delta: "Checking files in parallel" };
          yield {
            type: "tool_call",
            toolCall: { id: "tc1", name: "fast_read", arguments: { label: "a", big: true } },
          };
          yield {
            type: "tool_call",
            toolCall: { id: "tc2", name: "fast_read", arguments: { label: "b" } },
          };
          yield { type: "usage", usage: { input: 200, cacheRead: 800, output: 100 } };
        } else {
          yield { type: "text_delta", delta: "Done inspecting." };
          yield { type: "usage", usage: { input: 100, cacheRead: 900, output: 50 } };
        }
      },
    };

    const session = SessionDAG.create(paths, ws);
    const settings = inspectSettings(paths, ws).effective;
    const engine = new AgentEngine({
      workspace: ws,
      paths,
      pluginHost: host,
      session,
      settings: () => settings,
      provider: () => ({
        name: "deepseek",
        model: "deepseek-chat",
        thinkingLevel: "low",
        adapter: fakeAdapter,
      }),
    });

    const events = [];
    for await (const evt of engine.run("Inspect files")) {
      events.push(evt);
    }

    expect(maxConcurrent).toBe(2);
    expect(engine.usage.cacheHitRate).toBe(90);
    const toolEnds = events.filter((e) => e.type === "tool_end");
    expect(toolEnds).toHaveLength(2);
    const bigEnd = toolEnds.find((e) => e.type === "tool_end" && e.toolCallId === "tc1");
    expect(bigEnd?.type === "tool_end" && bigEnd.result.spilledPath).toBeTruthy();
    expect(events.some((e) => e.type === "agent_end" && e.stopReason === "completed")).toBe(true);
  });
});
