import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { AgentPaths } from "./paths.js";
import type {
  PiflowSettings,
  SettingsDiagnostic,
  SettingsGroupMeta,
  SettingsInspection,
  SettingsLayerSnapshot,
  SettingsScope,
  SettingsSource,
} from "./types.js";

export const PRIVILEGED_GLOBAL_KEYS = new Set<string>(["httpProxy", "projectTrust"]);
export const CANONICAL_PRIVILEGED_KEYS: readonly string[] = ["httpProxy", "projectTrust"];

export const SETTINGS_GROUPS: readonly SettingsGroupMeta[] = [
  {
    id: "model",
    title: "Model & Thinking",
    description: "Default provider, model selection, and per-model reasoning depth overrides.",
    order: 1,
  },
  {
    id: "permissions",
    title: "Permissions & HITL",
    description: "Approval mode, declarative allow/ask/deny rules, and workspace trust policy.",
    order: 2,
  },
  {
    id: "compaction",
    title: "Session & Compaction",
    description: "Session auto-save and context window compaction thresholds.",
    order: 3,
  },
  {
    id: "transparency",
    title: "Prompt & Plugins",
    description: "Disabled prompt layers and plugin toggles persisted cleanly to settings.json.",
    order: 4,
  },
  {
    id: "appearance",
    title: "Appearance",
    description: "Color theme and startup presentation preferences.",
    order: 5,
  },
  {
    id: "network",
    title: "Network & Proxy",
    description: "Outbound HTTP proxy settings (restricted to User settings).",
    order: 6,
  },
];

export const PermissionRuleSchema = z.object({
  id: z.string().optional(),
  effect: z.enum(["allow", "ask", "deny"]),
  tool: z.string().min(1),
  pattern: z.string().optional(),
  reason: z.string().optional(),
});

export const CompactionSettingsSchema = z
  .object({
    enabled: z.boolean().default(true).describe("Automatically summarize older turns before exceeding context budget."),
    reserveTokens: z
      .number()
      .int()
      .min(0)
      .default(16384)
      .describe("Token headroom reserved for assistant response and tool outputs."),
    keepRecentTokens: z
      .number()
      .int()
      .min(0)
      .default(20000)
      .describe("Approximate recent conversation token budget preserved verbatim."),
  })
  .strict();

export const SettingsSchema = z
  .object({
    defaultProvider: z
      .string()
      .min(1)
      .default("deepseek")
      .describe("Default LLM provider identifier (e.g. deepseek, openai, anthropic)."),
    defaultModel: z
      .string()
      .min(1)
      .default("deepseek-flash")
      .describe("Default model ID launched for new sessions."),
    defaultThinkingLevel: z
      .enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"])
      .default("off")
      .describe("Default reasoning depth for thinking-capable models."),
    modelThinkingLevels: z
      .record(z.string(), z.string())
      .default({})
      .describe("Per-model thinking depth overrides (provider/model -> level)."),
    theme: z
      .enum(["light", "dark"])
      .default("light")
      .describe("Workbench UI and Monaco editor color theme."),
    language: z
      .enum(["zh-CN", "en"])
      .default("zh-CN")
      .describe("Workbench interface display language (zh-CN or en)."),
    quietStartup: z.boolean().default(false).describe("Reduce startup log verbosity."),
    autoSaveSession: z
      .boolean()
      .default(true)
      .describe("Incrementally persist session DAG entries to ~/.piflow/sessions/."),
    compaction: CompactionSettingsSchema.default({
      enabled: true,
      reserveTokens: 16384,
      keepRecentTokens: 20000,
    }),
    defaultPermissionMode: z
      .enum(["review", "strict", "yolo"])
      .default("review")
      .describe("HITL approval mode: review (prompt mutating/risky tools), strict (prompt all), yolo (auto-approve)."),
    permissionRules: z
      .array(PermissionRuleSchema)
      .default([])
      .describe("Declarative allow/ask/deny rules evaluated before tool execution (e.g. block .env edits or allow specific commands)."),
    disabledPromptLayers: z
      .array(z.string())
      .default([])
      .describe("Prompt layer IDs toggled off in the Prompt Assembly Inspector."),
    disabledPlugins: z
      .array(z.string())
      .default([])
      .describe("Plugin IDs disabled in the Plugins & Hook Pipeline Inspector."),
    projectTrust: z
      .enum(["ask", "always", "never"])
      .default("ask")
      .describe("Workspace trust policy (restricted to global User settings)."),
    httpProxy: z
      .string()
      .nullable()
      .default(null)
      .describe("Outbound HTTP/HTTPS proxy URL (restricted to global User settings)."),
  })
  .strict();

export const DEFAULT_SETTINGS: PiflowSettings = SettingsSchema.parse({});

const FIELD_METADATA: Record<string, Record<string, unknown>> = {
  defaultProvider: {
    title: "Default Provider",
    "x-group": "model",
    "x-order": 1,
    "x-scope": "both",
    "x-suggestions": ["deepseek", "anthropic", "openai", "gemini", "openrouter", "ollama"],
  },
  defaultModel: {
    title: "Default Model",
    "x-group": "model",
    "x-order": 2,
    "x-scope": "both",
    "x-suggestions": ["deepseek-flash", "deepseek-v4-pro", "claude-sonnet-4-6", "gpt-5.4", "gemini-4-neon"],
  },
  defaultThinkingLevel: { title: "Default Thinking Level", "x-group": "model", "x-order": 3, "x-scope": "both" },
  modelThinkingLevels: {
    title: "Per-Model Thinking Levels",
    "x-group": "model",
    "x-order": 4,
    "x-scope": "both",
    "x-widget": "key-value",
  },
  defaultPermissionMode: {
    title: "Default Permission Mode",
    "x-group": "permissions",
    "x-order": 10,
    "x-scope": "both",
  },
  permissionRules: {
    title: "Declarative Permission Rules",
    "x-group": "permissions",
    "x-order": 11,
    "x-scope": "both",
    "x-widget": "permission-rules",
  },
  projectTrust: {
    title: "Project Trust Policy",
    "x-group": "permissions",
    "x-order": 12,
    "x-scope": "global",
  },
  autoSaveSession: { title: "Auto-Save Sessions", "x-group": "compaction", "x-order": 20, "x-scope": "both" },
  compaction: { title: "Context Compaction", "x-group": "compaction", "x-order": 21, "x-scope": "both" },
  disabledPromptLayers: {
    title: "Disabled Prompt Layers",
    "x-group": "transparency",
    "x-order": 30,
    "x-scope": "both",
    "x-widget": "string-list",
  },
  disabledPlugins: {
    title: "Disabled Plugins",
    "x-group": "transparency",
    "x-order": 31,
    "x-scope": "both",
    "x-widget": "string-list",
  },
  theme: {
    title: "Color Theme",
    "x-group": "appearance",
    "x-order": 40,
    "x-scope": "both",
    "x-suggestions": ["light", "dark"],
  },
  language: {
    title: "Interface Language",
    "x-group": "appearance",
    "x-order": 41,
    "x-scope": "both",
    "x-suggestions": ["zh-CN", "en"],
  },
  quietStartup: { title: "Quiet Startup", "x-group": "appearance", "x-order": 42, "x-scope": "both" },
  httpProxy: {
    title: "HTTP Proxy URL",
    "x-group": "network",
    "x-order": 50,
    "x-scope": "global",
    "x-placeholder": "http://127.0.0.1:7890",
  },
};

const COMPACTION_FIELD_METADATA: Record<string, Record<string, unknown>> = {
  enabled: { title: "Enable Context Compaction", "x-group": "compaction", "x-order": 22 },
  reserveTokens: { title: "Reserve Tokens", "x-group": "compaction", "x-order": 23, "x-unit": "tokens" },
  keepRecentTokens: { title: "Keep Recent Tokens", "x-group": "compaction", "x-order": 24, "x-unit": "tokens" },
};

const LEAF_PATHS = [
  "defaultProvider",
  "defaultModel",
  "defaultThinkingLevel",
  "modelThinkingLevels",
  "theme",
  "language",
  "quietStartup",
  "autoSaveSession",
  "compaction.enabled",
  "compaction.reserveTokens",
  "compaction.keepRecentTokens",
  "defaultPermissionMode",
  "permissionRules",
  "disabledPromptLayers",
  "disabledPlugins",
  "projectTrust",
  "httpProxy",
] as const;

export class SettingsValidationError extends Error {
  readonly diagnostics: SettingsDiagnostic[];

  constructor(message: string, diagnostics: SettingsDiagnostic[] = []) {
    super(message);
    this.name = "SettingsValidationError";
    this.diagnostics = diagnostics;
  }
}

export function deepMergeRecord(
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [key, val] of Object.entries(override)) {
    const existing = result[key];
    if (
      existing &&
      typeof existing === "object" &&
      !Array.isArray(existing) &&
      val &&
      typeof val === "object" &&
      !Array.isArray(val)
    ) {
      result[key] = deepMergeRecord(
        existing as Record<string, unknown>,
        val as Record<string, unknown>,
      );
    } else {
      result[key] = val;
    }
  }
  return result;
}

function atomicWriteText(targetPath: string, text: string, secureMode: boolean): void {
  const resolved = path.resolve(targetPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const tmpPath = `${resolved}.tmp`;
  fs.writeFileSync(tmpPath, text, "utf-8");
  if (secureMode) {
    try {
      fs.chmodSync(tmpPath, 0o600);
    } catch {
      // Ignore chmod errors on Windows filesystems
    }
  }
  fs.renameSync(tmpPath, resolved);
}

function computeLineColFromOffset(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let col = 1;
  const max = Math.min(offset, text.length);
  for (let i = 0; i < max; i++) {
    if (text[i] === "\n") {
      line += 1;
      col = 1;
    } else {
      col += 1;
    }
  }
  return { line, column: col };
}

function parseJsonWithLocation(rawText: string): {
  ok: true;
  value: unknown;
} | {
  ok: false;
  diagnostic: SettingsDiagnostic;
} {
  try {
    return { ok: true, value: JSON.parse(rawText) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    let line = 1;
    let column = 1;
    const posMatch = /position\s+(\d+)/i.exec(msg);
    const lcMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(msg);
    if (lcMatch) {
      line = Number(lcMatch[1]);
      column = Number(lcMatch[2]);
    } else if (posMatch) {
      const loc = computeLineColFromOffset(rawText, Number(posMatch[1]));
      line = loc.line;
      column = loc.column;
    }
    return {
      ok: false,
      diagnostic: {
        severity: "error",
        code: "JSON_SYNTAX_ERROR",
        message: msg,
        line,
        column,
      },
    };
  }
}

export function exportSettingsSchema(schemaId?: string): Record<string, unknown> {
  const generated = zodToJsonSchema(SettingsSchema, {
    target: "jsonSchema7",
    $refStrategy: "none",
  }) as Record<string, unknown>;

  const properties = (generated.properties ?? {}) as Record<string, Record<string, unknown>>;
  for (const [key, meta] of Object.entries(FIELD_METADATA)) {
    if (properties[key]) {
      Object.assign(properties[key], meta);
    }
  }
  if (properties.compaction && typeof properties.compaction.properties === "object") {
    const compProps = properties.compaction.properties as Record<string, Record<string, unknown>>;
    for (const [ck, cmeta] of Object.entries(COMPACTION_FIELD_METADATA)) {
      if (compProps[ck]) {
        Object.assign(compProps[ck], cmeta);
      }
    }
  }

  properties.$schema = {
    type: "string",
    title: "JSON Schema",
    description: "Optional schema URL for editor autocomplete and validation.",
    "x-hidden": true,
  };

  return {
    $schema: "http://json-schema.org/draft-07/schema#",
    ...(schemaId ? { $id: schemaId } : {}),
    title: "Piflow Settings",
    description: "Layered configuration schema for ~/.piflow/settings.json and <workspace>/.piflow/settings.json.",
    type: "object",
    additionalProperties: false,
    properties,
    "x-piflow-groups": [...SETTINGS_GROUPS],
    "x-piflow-privileged-keys": [...CANONICAL_PRIVILEGED_KEYS],
  };
}

export function validateSettingsLayer(
  rawData: unknown,
  scope: SettingsScope,
  strictPrivileged: boolean,
): { data: Record<string, unknown>; diagnostics: SettingsDiagnostic[] } {
  const diagnostics: SettingsDiagnostic[] = [];

  if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) {
    diagnostics.push({
      severity: "error",
      code: "INVALID_ROOT",
      message: "Settings root must be a JSON object ({}).",
      line: 1,
      column: 1,
    });
    return { data: {}, diagnostics };
  }

  const record = rawData as Record<string, unknown>;
  const knownTopKeys = new Set([...Object.keys(SettingsSchema.shape), "$schema"]);
  const knownCompKeys = new Set(Object.keys(CompactionSettingsSchema.shape));

  const candidate: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(record)) {
    if (key === "$schema") {
      if (typeof val !== "string") {
        diagnostics.push({
          severity: "error",
          code: "VALIDATION_ERROR",
          message: "'$schema' must be a string URL.",
          path: "$schema",
        });
      }
      continue;
    }

    if (!knownTopKeys.has(key)) {
      diagnostics.push({
        severity: "warning",
        code: "UNKNOWN_KEY",
        message: `Unknown setting '${key}' is not part of the Piflow settings schema.`,
        path: key,
      });
      continue;
    }

    if (scope === "project" && PRIVILEGED_GLOBAL_KEYS.has(key)) {
      diagnostics.push({
        severity: strictPrivileged ? "error" : "warning",
        code: strictPrivileged ? "PRIVILEGED_KEY_FORBIDDEN" : "PRIVILEGED_KEY_IGNORED",
        message: `Setting '${key}' is restricted to global user settings (~/.piflow/settings.json).`,
        path: key,
      });
      continue;
    }

    if (key === "compaction" && val && typeof val === "object" && !Array.isArray(val)) {
      const compClean: Record<string, unknown> = {};
      for (const [ck, cv] of Object.entries(val as Record<string, unknown>)) {
        if (!knownCompKeys.has(ck)) {
          diagnostics.push({
            severity: "warning",
            code: "UNKNOWN_KEY",
            message: `Unknown compaction setting 'compaction.${ck}'.`,
            path: `compaction.${ck}`,
          });
        } else {
          compClean[ck] = cv;
        }
      }
      candidate.compaction = { ...DEFAULT_SETTINGS.compaction, ...compClean };
    } else {
      candidate[key] = val;
    }
  }

  const mergedForValidation = { ...DEFAULT_SETTINGS, ...candidate };
  const parsed = SettingsSchema.safeParse(mergedForValidation);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      diagnostics.push({
        severity: "error",
        code: "VALIDATION_ERROR",
        message: issue.message,
        path: issue.path.join("."),
      });
    }
  }

  return { data: record, diagnostics };
}

function readLayerSnapshot(filePath: string, scope: SettingsScope): SettingsLayerSnapshot {
  const resolved = path.resolve(filePath);
  const exists = fs.existsSync(resolved) && fs.statSync(resolved).isFile();

  if (!exists) {
    return {
      scope,
      path: resolved,
      exists: false,
      rawText: "{}\n",
      data: {},
      diagnostics: [],
      mtimeMs: null,
    };
  }

  const stat = fs.statSync(resolved);
  const rawText = fs.readFileSync(resolved, "utf-8");
  if (!rawText.trim()) {
    return {
      scope,
      path: resolved,
      exists: true,
      rawText,
      data: {},
      diagnostics: [],
      mtimeMs: stat.mtimeMs,
    };
  }

  const parsed = parseJsonWithLocation(rawText);
  if (!parsed.ok) {
    return {
      scope,
      path: resolved,
      exists: true,
      rawText,
      data: {},
      diagnostics: [parsed.diagnostic],
      mtimeMs: stat.mtimeMs,
    };
  }

  const { data, diagnostics } = validateSettingsLayer(parsed.value, scope, false);
  return {
    scope,
    path: resolved,
    exists: true,
    rawText,
    data,
    diagnostics,
    mtimeMs: stat.mtimeMs,
  };
}

function hasNestedKey(obj: Record<string, unknown>, dottedPath: string): boolean {
  let cur: unknown = obj;
  for (const seg of dottedPath.split(".")) {
    if (!cur || typeof cur !== "object" || !(seg in (cur as Record<string, unknown>))) {
      return false;
    }
    cur = (cur as Record<string, unknown>)[seg];
  }
  return true;
}

export function loadSettings(paths: AgentPaths, cwd: string): PiflowSettings {
  return inspectSettings(paths, cwd).effective;
}

export function inspectSettings(
  paths: AgentPaths,
  cwd: string,
  schemaId?: string,
): SettingsInspection {
  const workspace = path.resolve(cwd);
  const globalLayer = readLayerSnapshot(paths.settingsPath, "global");
  const projectLayer = readLayerSnapshot(paths.projectSettingsPath(workspace), "project");

  const globalHasErrors = globalLayer.diagnostics.some((d) => d.severity === "error");
  const projectHasErrors = projectLayer.diagnostics.some((d) => d.severity === "error");

  const globalClean: Record<string, unknown> = globalHasErrors
    ? {}
    : Object.fromEntries(
        Object.entries(globalLayer.data).filter(([k]) => k !== "$schema" && k in SettingsSchema.shape),
      );

  const projectClean: Record<string, unknown> = projectHasErrors
    ? {}
    : Object.fromEntries(
        Object.entries(projectLayer.data).filter(
          ([k]) => k !== "$schema" && k in SettingsSchema.shape && !PRIVILEGED_GLOBAL_KEYS.has(k),
        ),
      );

  const merged = deepMergeRecord(
    deepMergeRecord(DEFAULT_SETTINGS as unknown as Record<string, unknown>, globalClean),
    projectClean,
  );
  const parsed = SettingsSchema.safeParse(merged);
  const effective: PiflowSettings = parsed.success ? parsed.data : DEFAULT_SETTINGS;

  const sources: Record<string, SettingsSource> = {};
  for (const leaf of LEAF_PATHS) {
    const topKey = leaf.split(".")[0];
    if (!PRIVILEGED_GLOBAL_KEYS.has(topKey) && hasNestedKey(projectClean, leaf)) {
      sources[leaf] = "project";
    } else if (hasNestedKey(globalClean, leaf)) {
      sources[leaf] = "global";
    } else {
      sources[leaf] = "default";
    }
  }

  return {
    workspace,
    effective,
    defaults: DEFAULT_SETTINGS,
    layers: {
      global: globalLayer,
      project: projectLayer,
    },
    sources,
    privilegedKeys: [...CANONICAL_PRIVILEGED_KEYS],
    groups: [...SETTINGS_GROUPS],
    schema: exportSettingsSchema(schemaId),
  };
}

function resolveScopeFilePath(paths: AgentPaths, cwd: string, scope: SettingsScope): string {
  return scope === "global" ? paths.settingsPath : paths.projectSettingsPath(cwd);
}

export function updateSettingsField(
  paths: AgentPaths,
  cwd: string,
  options: {
    scope: SettingsScope;
    fieldPath: string;
    value?: unknown;
    unset?: boolean;
    schemaId?: string;
  },
): SettingsInspection {
  const { scope, fieldPath, value, unset = false, schemaId } = options;
  const segments = fieldPath.split(".").filter(Boolean);
  if (segments.length === 0 || segments.length > 2) {
    throw new SettingsValidationError(`Invalid settings path '${fieldPath}'.`, [
      { severity: "error", code: "INVALID_PATH", message: `Invalid settings path '${fieldPath}'.`, path: fieldPath },
    ]);
  }

  const [topKey, childKey] = segments;
  if (!(topKey in SettingsSchema.shape)) {
    throw new SettingsValidationError(`Unknown setting '${topKey}'.`, [
      { severity: "error", code: "UNKNOWN_KEY", message: `Unknown setting '${topKey}'.`, path: fieldPath },
    ]);
  }
  if (childKey && (topKey !== "compaction" || !(childKey in CompactionSettingsSchema.shape))) {
    throw new SettingsValidationError(`Unknown nested setting '${fieldPath}'.`, [
      { severity: "error", code: "UNKNOWN_KEY", message: `Unknown nested setting '${fieldPath}'.`, path: fieldPath },
    ]);
  }

  if (scope === "project" && PRIVILEGED_GLOBAL_KEYS.has(topKey) && !unset) {
    const diag: SettingsDiagnostic = {
      severity: "error",
      code: "PRIVILEGED_KEY_FORBIDDEN",
      message: `Setting '${topKey}' is restricted to global user settings (~/.piflow/settings.json).`,
      path: topKey,
    };
    throw new SettingsValidationError(diag.message, [diag]);
  }

  const targetPath = resolveScopeFilePath(paths, cwd, scope);
  let currentData: Record<string, unknown> = {};
  if (fs.existsSync(targetPath)) {
    const rawText = fs.readFileSync(targetPath, "utf-8");
    if (rawText.trim()) {
      const parsed = parseJsonWithLocation(rawText);
      if (!parsed.ok) {
        throw new SettingsValidationError(parsed.diagnostic.message, [parsed.diagnostic]);
      }
      if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
        const diag: SettingsDiagnostic = {
          severity: "error",
          code: "INVALID_ROOT",
          message: `Existing ${scope} settings.json root must be a JSON object.`,
        };
        throw new SettingsValidationError(diag.message, [diag]);
      }
      currentData = { ...(parsed.value as Record<string, unknown>) };
    }
  }

  if (!childKey) {
    if (unset) {
      delete currentData[topKey];
    } else {
      currentData[topKey] = value;
    }
  } else {
    const parentObj =
      currentData[topKey] && typeof currentData[topKey] === "object" && !Array.isArray(currentData[topKey])
        ? { ...(currentData[topKey] as Record<string, unknown>) }
        : {};
    if (unset) {
      delete parentObj[childKey];
      if (Object.keys(parentObj).length > 0) {
        currentData[topKey] = parentObj;
      } else {
        delete currentData[topKey];
      }
    } else {
      parentObj[childKey] = value;
      currentData[topKey] = parentObj;
    }
  }

  const { diagnostics } = validateSettingsLayer(currentData, scope, true);
  const errors = diagnostics.filter((d) => d.severity === "error");
  if (errors.length > 0) {
    throw new SettingsValidationError(errors[0].message, diagnostics);
  }

  atomicWriteText(targetPath, `${JSON.stringify(currentData, null, 2)}\n`, scope === "global");
  return inspectSettings(paths, cwd, schemaId);
}

export function saveRawSettingsLayer(
  paths: AgentPaths,
  cwd: string,
  options: {
    scope: SettingsScope;
    rawText: string;
    schemaId?: string;
  },
): SettingsInspection {
  const { scope, schemaId } = options;
  const rawText = options.rawText.trim() ? options.rawText : "{}\n";
  const parsed = parseJsonWithLocation(rawText);
  if (!parsed.ok) {
    throw new SettingsValidationError(parsed.diagnostic.message, [parsed.diagnostic]);
  }

  const { diagnostics } = validateSettingsLayer(parsed.value, scope, true);
  const errors = diagnostics.filter((d) => d.severity === "error");
  if (errors.length > 0) {
    throw new SettingsValidationError(errors[0].message, diagnostics);
  }

  const targetPath = resolveScopeFilePath(paths, cwd, scope);
  const finalText = rawText.endsWith("\n") ? rawText : `${rawText}\n`;
  atomicWriteText(targetPath, finalText, scope === "global");
  return inspectSettings(paths, cwd, schemaId);
}
