import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AgentPaths, type LLMProviderAdapter } from "@piflow/core";
import { PiflowRuntime } from "@piflow/runtime";
import { createPiflowServer, ResumableEventBus } from "@piflow/server";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function httpRequest(
  baseUrl: string,
  reqPath: string,
  options: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<{ status: number; text: string; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const url = new URL(reqPath, baseUrl);
    const bodyStr = options.body !== undefined ? JSON.stringify(options.body) : undefined;
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method: options.method ?? "GET",
        headers: {
          ...(bodyStr ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(bodyStr) } : {}),
          ...(options.headers ?? {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf-8");
          let json: Record<string, unknown> = {};
          try {
            json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
          } catch {
            // Non-JSON response
          }
          resolve({ status: res.statusCode ?? 0, text, json });
        });
      },
    );
    req.on("error", reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

describe("@piflow/server — ResumableEventBus, Security, Prompt/Plugin APIs & Async HITL", () => {
  it("replays missed events from bounded Ring Buffer using Last-Event-ID", () => {
    const bus = new ResumableEventBus(20);
    const e1 = bus.publish("agent_event", { n: 1 });
    bus.publish("agent_event", { n: 2 });
    bus.publish("agent_event", { n: 3 });

    expect(e1.seq).toBe(1);
    const missed = bus.replaySince(1);
    expect(missed.map((e) => e.seq)).toEqual([2, 3]);
  });

  it("enforces token & Origin security, supports SSE Last-Event-ID replay, and completes HITL approval over HTTP", async () => {
    const tmp = makeTempDir("piflow-server-");
    const paths = new AgentPaths(path.join(tmp, "home"));
    const ws = path.join(tmp, "repo");
    fs.mkdirSync(ws, { recursive: true });

    let turn = 0;
    const fakeAdapter: LLMProviderAdapter = {
      async *stream() {
        turn += 1;
        if (turn === 1) {
          yield {
            type: "tool_call",
            toolCall: {
              id: "tc_write_1",
              name: "write",
              arguments: { path: "notes.txt", content: "hello from hitl\n" },
            },
          };
        } else {
          yield { type: "text_delta", delta: "File created!" };
        }
      },
    };

    const runtime = new PiflowRuntime({ workspace: ws, paths, customAdapter: fakeAdapter });
    await runtime.init();

    const token = "server-test-token-999";
    const handle = createPiflowServer({
      runtime,
      token,
      staticDir: null,
      watchIntervalMs: 60_000,
    });

    await expect(handle.listen("0.0.0.0", 0)).rejects.toThrow("loopback");
    const bound = await handle.listen("127.0.0.1", 0);
    const baseUrl = `http://${bound.host}:${bound.port}`;
    const authHeaders = { "X-Piflow-Token": token };

    try {
      // 1. Health check public; snapshot requires token; cross-origin rejected
      expect((await httpRequest(baseUrl, "/api/health")).status).toBe(200);
      expect((await httpRequest(baseUrl, "/api/snapshot")).status).toBe(401);
      expect(
        (
          await httpRequest(baseUrl, "/api/snapshot", {
            headers: { ...authHeaders, Origin: "https://evil.example" },
          })
        ).status,
      ).toBe(403);

      // 2. Prompt file editing & layer toggling via API
      const savePrompt = await httpRequest(baseUrl, "/api/prompt/file", {
        method: "PUT",
        headers: authHeaders,
        body: { target: "workspace_agents", content: "# AGENTS\nShip clean TS." },
      });
      expect(savePrompt.status).toBe(200);
      expect(fs.readFileSync(path.join(ws, "AGENTS.md"), "utf-8")).toContain("Ship clean TS.");

      const toggleLayer = await httpRequest(baseUrl, "/api/prompt/toggle", {
        method: "PUT",
        headers: authHeaders,
        body: { layerId: "file:workspace-agents", enabled: false, scope: "project" },
      });
      expect(toggleLayer.status).toBe(200);

      // 3. Plugin disable & re-enable via API
      const disableTelemetry = await httpRequest(baseUrl, "/api/plugins/piflow.observability/toggle", {
        method: "PUT",
        headers: authHeaders,
        body: { enabled: false },
      });
      expect(disableTelemetry.status).toBe(200);

      // 4. Async HITL flow over HTTP: trigger prompt -> wait for pending approval -> approve via HTTP -> verify file written
      const startRes = await httpRequest(baseUrl, "/api/chat/prompt", {
        method: "POST",
        headers: authHeaders,
        body: { text: "Create notes.txt" },
      });
      expect(startRes.status).toBe(200);

      // Poll snapshot briefly until HITL request appears
      let pendingId = "";
      for (let i = 0; i < 40; i++) {
        const snap = await httpRequest(baseUrl, "/api/snapshot", { headers: authHeaders });
        const pending = (snap.json.snapshot as { pendingApprovals: Array<{ requestId: string }> })
          .pendingApprovals;
        if (pending.length > 0) {
          pendingId = pending[0].requestId;
          break;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(pendingId).toBeTruthy();

      const approveRes = await httpRequest(baseUrl, `/api/permissions/${pendingId}`, {
        method: "POST",
        headers: authHeaders,
        body: { action: "allow_once" },
      });
      expect(approveRes.status).toBe(200);

      // Wait for turn completion
      for (let i = 0; i < 40; i++) {
        if (fs.existsSync(path.join(ws, "notes.txt"))) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(fs.readFileSync(path.join(ws, "notes.txt"), "utf-8")).toBe("hello from hitl\n");

      // 5. Verify /api/trace, 2026 model catalog, and Context Evolution Telemetry
      const snapCheck = await httpRequest(baseUrl, "/api/snapshot", { headers: authHeaders });
      expect(snapCheck.status).toBe(200);
      const snapObj = snapCheck.json.snapshot as {
        models: Array<{ id: string }>;
        contextTelemetry: { trajectory: Array<{ kind: string; totalTokens: number }>; breakdown: { totalActive: number } };
      };
      const modelIds = snapObj.models.map((m) => m.id);
      expect(modelIds).toContain("deepseek-flash");
      expect(modelIds).toContain("claude-sonnet-4-6");
      expect(modelIds).toContain("gpt-5.4");
      expect(modelIds).toContain("gemini-4-neon");
      expect(snapObj.contextTelemetry.trajectory.length).toBeGreaterThanOrEqual(3);
      expect(snapObj.contextTelemetry.breakdown.totalActive).toBeGreaterThan(0);

      // 5b. Verify Memory (MEMORY.md), Skills (SKILL.md), MCP (mcp.json), and Auth Raw APIs
      const memAdd = await httpRequest(baseUrl, "/api/memory/entry", {
        method: "POST",
        headers: authHeaders,
        body: { scope: "project", category: "Architecture", text: "Always keep core browser-safe." },
      });
      expect(memAdd.status).toBe(200);
      expect(fs.readFileSync(path.join(ws, ".piflow", "MEMORY.md"), "utf-8")).toContain(
        "Always keep core browser-safe.",
      );
      const memSnap = memAdd.json.snapshot as {
        memory: { project: { entries: Array<{ text: string }> } };
        promptAssembly: { layers: Array<{ kind: string; content: string }> };
      };
      expect(memSnap.memory.project.entries.length).toBe(1);
      expect(
        memSnap.promptAssembly.layers.some(
          (l) => l.kind === "memory" && l.content.includes("Always keep core browser-safe."),
        ),
      ).toBe(true);

      const skillSave = await httpRequest(baseUrl, "/api/skills/file", {
        method: "PUT",
        headers: authHeaders,
        body: {
          scope: "project",
          slug: "ts-review",
          content: "---\nname: TS Review\ndescription: Review TypeScript safety\n---\nCheck strict types.",
        },
      });
      expect(skillSave.status).toBe(200);
      expect(
        (skillSave.json.snapshot as { skills: Array<{ slug: string }> }).skills.some(
          (s) => s.slug === "ts-review",
        ),
      ).toBe(true);

      const mcpSave = await httpRequest(baseUrl, "/api/mcp/server", {
        method: "PUT",
        headers: authHeaders,
        body: {
          scope: "project",
          server: {
            name: "local-docs",
            transport: "http",
            url: "http://127.0.0.1:4099/mcp",
            enabled: true,
            description: "Local docs MCP endpoint",
          },
        },
      });
      expect(mcpSave.status).toBe(200);
      expect(
        (mcpSave.json.snapshot as { mcp: { effective: Array<{ name: string }> } }).mcp.effective.some(
          (s) => s.name === "local-docs",
        ),
      ).toBe(true);

      const loginRes = await httpRequest(baseUrl, "/api/auth/login", {
        method: "POST",
        headers: authHeaders,
        body: { provider: "deepseek", apiKey: "sk-test-secret-123456" },
      });
      expect(loginRes.status).toBe(200);
      const rawAuth = await httpRequest(baseUrl, "/api/auth/raw", { headers: authHeaders });
      expect(rawAuth.status).toBe(200);
      expect(String(rawAuth.json.rawText)).toContain("••••");
      expect(String(rawAuth.json.rawText)).not.toContain("sk-test-secret-123456");

      const traceRes = await httpRequest(baseUrl, "/api/trace?since=0", { headers: authHeaders });
      expect(traceRes.status).toBe(200);
      const traceEvents = traceRes.json.events as Array<{ seq: number; event: string }>;
      expect(traceEvents.length).toBeGreaterThan(0);
      expect(traceEvents.some((e) => e.event === "agent_event")).toBe(true);

      // 6. Verify SSE Last-Event-ID replays missed events
      const sseChunk = await new Promise<string>((resolve, reject) => {
        const url = new URL(`/api/events?token=${token}&lastEventId=1`, baseUrl);
        const req = http.get(url, (res) => {
          let buf = "";
          res.on("data", (chunk: Buffer) => {
            buf += chunk.toString("utf-8");
            if (buf.includes("event: agent_event")) {
              req.destroy();
              resolve(buf);
            }
          });
        });
        req.on("error", () => {});
        setTimeout(() => reject(new Error("Timed out waiting for SSE replay")), 3000);
      });
      expect(sseChunk).toContain("event: connected");
      expect(sseChunk).toContain("event: agent_event");
    } finally {
      await handle.close();
    }
  });
});
