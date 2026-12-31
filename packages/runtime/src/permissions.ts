import { randomUUID } from "node:crypto";
import type {
  PermissionDecision,
  PermissionRequestPayload,
  PermissionRule,
  PiflowPlugin,
  PiflowSettings,
  RiskLevel,
} from "@piflow/core";
import { computePreWriteDiffPreview } from "./tools/diff.js";

const READONLY_TOOLS = new Set(["read", "grep", "find"]);

const SAFE_BASH_PREFIXES = [
  "git status",
  "git diff",
  "git log",
  "npm test",
  "npx vitest",
  "vitest",
  "node -v",
  "ls",
];

const SENSITIVE_FILE_PATTERNS = [
  /(^|\/)\.env(\.|$)/i,
  /\.pem$/i,
  /\.key$/i,
  /id_rsa/i,
];

function wildcardToRegex(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, "i");
}

function matchesRule(rule: PermissionRule, toolName: string, target: string): boolean {
  if (rule.tool !== "*" && rule.tool !== toolName) {
    return false;
  }
  if (!rule.pattern) return true;
  const rx = wildcardToRegex(rule.pattern);
  return rx.test(target) || target.toLowerCase().includes(rule.pattern.toLowerCase());
}

function isSafeBashCommand(command: string): boolean {
  const clean = command.trim();
  const hasChaining = /[;&|\n`$]/.test(clean) || clean.includes("&&") || clean.includes("||");
  if (hasChaining) return false;
  return SAFE_BASH_PREFIXES.some((prefix) => clean === prefix || clean.startsWith(`${prefix} `));
}

function classifyRisk(toolName: string, target: string): RiskLevel {
  if (READONLY_TOOLS.has(toolName)) return "low";
  if (toolName === "bash") {
    if (/\b(rm|del|rmdir|git\s+push|git\s+reset|curl|wget|format|shutdown)\b/i.test(target)) {
      return "high";
    }
    return "medium";
  }
  if (SENSITIVE_FILE_PATTERNS.some((rx) => rx.test(target))) {
    return "high";
  }
  return "medium";
}

interface PendingApprovalEntry {
  payload: PermissionRequestPayload;
  resolve: (decision: PermissionDecision) => void;
  reject: (err: Error) => void;
}

/**
 * PermissionController: Evaluates declarative allow/ask/deny rules and suspends
 * risky tool calls via Promise-based async HITL approvals with pre-write diff previews.
 */
export class PermissionController {
  private readonly pending = new Map<string, PendingApprovalEntry>();
  private readonly sessionAllowlist = new Set<string>();
  private readonly listeners = new Set<(event: { type: "request"; request: PermissionRequestPayload } | { type: "resolved"; requestId: string; decision: PermissionDecision }) => void>();

  onEvent(
    listener: (
      event:
        | { type: "request"; request: PermissionRequestPayload }
        | { type: "resolved"; requestId: string; decision: PermissionDecision },
    ) => void,
  ): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  listPending(): PermissionRequestPayload[] {
    return [...this.pending.values()].map((entry) => entry.payload);
  }

  clearSessionAllowlist(): void {
    this.sessionAllowlist.clear();
  }

  resolveApproval(requestId: string, decision: PermissionDecision): boolean {
    const entry = this.pending.get(requestId);
    if (!entry) return false;
    this.pending.delete(requestId);

    if (decision.action === "allow_session") {
      this.sessionAllowlist.add(this.allowKey(entry.payload.toolName, entry.payload.target));
    }

    for (const listener of this.listeners) {
      listener({ type: "resolved", requestId, decision });
    }
    entry.resolve(decision);
    return true;
  }

  cancelAllPending(reason = "Aborted"): void {
    for (const [id, entry] of this.pending.entries()) {
      this.pending.delete(id);
      entry.reject(new Error(reason));
    }
  }

  evaluatePolicy(
    settings: PiflowSettings,
    toolName: string,
    target: string,
  ): { effect: "allow" | "ask" | "deny"; reason: string } {
    // 1. Declarative user/workspace rules win in declared order
    for (const rule of settings.permissionRules) {
      if (matchesRule(rule, toolName, target)) {
        return {
          effect: rule.effect,
          reason: rule.reason || `Matched declarative ${rule.effect} rule for '${rule.tool}'`,
        };
      }
    }

    // 2. Built-in sensitive file guard (e.g. .env, private keys)
    if ((toolName === "write" || toolName === "edit") && SENSITIVE_FILE_PATTERNS.some((rx) => rx.test(target))) {
      return {
        effect: settings.defaultPermissionMode === "yolo" ? "ask" : "deny",
        reason: `Protected sensitive file '${target}'. Add an explicit permissionRule if you intend to modify it.`,
      };
    }

    // 3. Mode-based fallback
    if (settings.defaultPermissionMode === "yolo") {
      return { effect: "allow", reason: "Auto-approved (yolo mode)" };
    }

    if (settings.defaultPermissionMode === "review") {
      if (READONLY_TOOLS.has(toolName)) {
        return { effect: "allow", reason: "Read-only tool auto-approved" };
      }
      if (toolName === "bash" && isSafeBashCommand(target)) {
        return { effect: "allow", reason: "Safe read-only shell command auto-approved" };
      }
    }

    if (this.sessionAllowlist.has(this.allowKey(toolName, target))) {
      return { effect: "allow", reason: "Previously approved for this session" };
    }

    return {
      effect: "ask",
      reason:
        toolName === "bash"
          ? `Execute shell command: ${target}`
          : `Modify workspace file: ${target}`,
    };
  }

  requestApproval(
    payload: Omit<PermissionRequestPayload, "requestId" | "createdAt">,
    signal: AbortSignal,
  ): Promise<PermissionDecision> {
    const requestId = randomUUID().replace(/-/g, "").slice(0, 12);
    const fullPayload: PermissionRequestPayload = {
      ...payload,
      requestId,
      createdAt: new Date().toISOString(),
    };

    return new Promise<PermissionDecision>((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error("Tool approval aborted"));
        return;
      }

      const onAbort = () => {
        if (this.pending.delete(requestId)) {
          reject(new Error("Tool approval aborted"));
        }
      };
      signal.addEventListener("abort", onAbort, { once: true });

      this.pending.set(requestId, {
        payload: fullPayload,
        resolve: (decision) => {
          signal.removeEventListener("abort", onAbort);
          resolve(decision);
        },
        reject: (err) => {
          signal.removeEventListener("abort", onAbort);
          reject(err);
        },
      });

      for (const listener of this.listeners) {
        listener({ type: "request", request: fullPayload });
      }
    });
  }

  private allowKey(toolName: string, target: string): string {
    return `${toolName}:${target.trim()}`;
  }
}

/**
 * Built-in Permission & Async HITL Approval Plugin mounted on `beforeToolExecute` (priority 10).
 */
export function createPermissionGatePlugin(options: {
  controller: PermissionController;
  getSettings: () => PiflowSettings;
  autoApproveWhenNoListeners?: boolean;
}): PiflowPlugin {
  return {
    id: "piflow.permission-gate",
    name: "Permission Gate & HITL",
    version: "0.2.0",
    description: "Declarative allow/ask/deny rules with Promise-suspended HITL approval and pre-write diff previews.",
    builtin: true,
    setup(ctx) {
      ctx.provideService("permissionController", options.controller);

      ctx.registerHook(
        "beforeToolExecute",
        async (payload, next) => {
          const settings = options.getSettings();
          const toolName = payload.toolCall.name;
          const args = payload.toolCall.arguments;
          const target = String(args.path ?? args.command ?? toolName);

          const policy = options.controller.evaluatePolicy(settings, toolName, target);
          if (policy.effect === "allow") {
            await next();
            return;
          }

          if (policy.effect === "deny") {
            payload.blocked = true;
            payload.blockReason = `Permission denied by rule: ${policy.reason}`;
            return;
          }

          // policy.effect === "ask"
          if (options.autoApproveWhenNoListeners) {
            await next();
            return;
          }

          const diffPreview = computePreWriteDiffPreview(payload.ctx.workspace, toolName, args);
          const decision = await options.controller.requestApproval(
            {
              toolCallId: payload.toolCall.id,
              toolName,
              args,
              target,
              riskLevel: classifyRisk(toolName, target),
              reason: policy.reason,
              ...(diffPreview ? { diffPreview } : {}),
            },
            payload.ctx.signal,
          );

          if (decision.action === "deny") {
            payload.blocked = true;
            const fb = decision.feedback?.trim();
            payload.blockReason = fb
              ? `User denied '${toolName}' (${target}). User feedback: ${fb}`
              : `User denied '${toolName}' (${target}). Please adjust your approach.`;
            return;
          }

          await next();
        },
        { priority: 10, label: "Declarative Policy & HITL Approval Gate" },
      );

      ctx.onDispose(() => {
        options.controller.cancelAllPending("Permission gate plugin unloaded");
      });
    },
  };
}
