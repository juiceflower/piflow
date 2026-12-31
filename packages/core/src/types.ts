/**
 * @piflow/core/types — Browser-safe canonical domain types shared across
 * @piflow/core, @piflow/runtime, @piflow/server, and @piflow/web.
 */

export type MessageRole = "system" | "user" | "assistant" | "tool";
export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export type PermissionMode = "review" | "strict" | "yolo";
export type ProjectTrustPolicy = "ask" | "always" | "never";
export type SettingsScope = "global" | "project";
export type SettingsSource = "default" | "global" | "project";
export type UiLanguage = "zh-CN" | "en";

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface UsageMetrics {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  cost: number;
  cacheHitRate: number | null;
  contextTokens: number;
}

export interface StructuredDiff {
  path: string;
  unifiedDiff: string;
  additions: number;
  deletions: number;
  isNewFile: boolean;
}

export interface ToolResult {
  ok: boolean;
  output: string;
  error?: string;
  diff?: StructuredDiff;
  durationMs?: number;
  spilledPath?: string;
  meta?: Record<string, unknown>;
}

export interface ChatMessage {
  id?: string;
  role: MessageRole;
  content: string;
  thinking?: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  diff?: StructuredDiff;
  usage?: Partial<UsageMetrics>;
  timestamp?: string;
}

// ── Plugin Host & Waterfall Hook Types (DSH-inspired) ────────────────

export type HookStage =
  | "beforeStep"
  | "beforeModelCall"
  | "beforeToolExecute"
  | "afterToolExecute"
  | "afterTurn";

export interface HookRegistrationInfo {
  id: string;
  pluginId: string;
  stage: HookStage;
  priority: number;
  label: string;
}

export interface PluginDescriptor {
  id: string;
  name: string;
  version: string;
  description: string;
  enabled: boolean;
  builtin: boolean;
  tools: string[];
  hooks: HookRegistrationInfo[];
  promptLayers: string[];
}

export interface ToolSchemaInfo {
  name: string;
  description: string;
  pluginId: string;
  isParallelSafe: boolean;
  mutatesFiles: boolean;
  parameters: Record<string, unknown>;
}

// ── Declarative Permission Rules & Async HITL Approval ───────────────

export interface PermissionRule {
  id?: string;
  effect: "allow" | "ask" | "deny";
  tool: string;
  pattern?: string;
  reason?: string;
}

export type RiskLevel = "low" | "medium" | "high";

export interface PermissionRequestPayload {
  requestId: string;
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  target: string;
  riskLevel: RiskLevel;
  reason: string;
  diffPreview?: StructuredDiff;
  createdAt: string;
}

export interface PermissionDecision {
  action: "allow_once" | "allow_session" | "deny";
  feedback?: string;
}

// ── Layered Prompt Assembly Inspector ────────────────────────────────

export type PromptLayerKind =
  | "base"
  | "system_file"
  | "project_file"
  | "memory"
  | "skill"
  | "tools"
  | "compaction";

export interface PromptLayerInfo {
  id: string;
  kind: PromptLayerKind;
  title: string;
  description: string;
  sourcePath?: string;
  editableTarget?:
    | "user_system"
    | "workspace_system"
    | "workspace_agents"
    | "user_memory"
    | "workspace_memory";
  editable: boolean;
  enabled: boolean;
  tokens: number;
  charCount: number;
  content: string;
  pluginId?: string;
}

export interface PromptAssemblySnapshot {
  layers: PromptLayerInfo[];
  compiledPrompt: string;
  totalTokens: number;
  contextWindow: number;
  breakdown: Record<PromptLayerKind, number>;
}

// ── Session DAG Tree ─────────────────────────────────────────────────

export type SessionEntryKind =
  | "message"
  | "compaction"
  | "model_change"
  | "thinking_change"
  | "session_info";

export interface SessionEntry {
  id: string;
  parentId: string | null;
  kind: SessionEntryKind;
  timestamp: string;
  message?: ChatMessage;
  summary?: string;
  tokensBefore?: number;
  tokensAfter?: number;
  model?: string;
  provider?: string;
  thinkingLevel?: ThinkingLevel;
  title?: string;
  cwd?: string;
}

export interface SessionTreeNode {
  id: string;
  parentId: string | null;
  kind: SessionEntryKind;
  role?: MessageRole;
  toolName?: string;
  isError?: boolean;
  hasThinking?: boolean;
  tokens?: number;
  preview: string;
  timestamp: string;
  depth: number;
  isActive: boolean;
  isOnActivePath: boolean;
  childIds: string[];
}

export interface SessionSummary {
  id: string;
  name: string;
  path: string;
  messageCount: number;
  updatedAt: string;
  preview: string;
}

// ── Settings & Diagnostics ───────────────────────────────────────────

export interface CompactionSettings {
  enabled: boolean;
  reserveTokens: number;
  keepRecentTokens: number;
}

export interface PiflowSettings {
  defaultProvider: string;
  defaultModel: string;
  defaultThinkingLevel: ThinkingLevel;
  modelThinkingLevels: Record<string, string>;
  theme: "light" | "dark";
  language: UiLanguage;
  quietStartup: boolean;
  autoSaveSession: boolean;
  compaction: CompactionSettings;
  defaultPermissionMode: PermissionMode;
  permissionRules: PermissionRule[];
  disabledPromptLayers: string[];
  disabledPlugins: string[];
  projectTrust: ProjectTrustPolicy;
  httpProxy: string | null;
}

export interface SettingsDiagnostic {
  severity: "error" | "warning";
  code: string;
  message: string;
  path?: string;
  line?: number | null;
  column?: number | null;
}

export interface SettingsLayerSnapshot {
  scope: SettingsScope;
  path: string;
  exists: boolean;
  rawText: string;
  data: Record<string, unknown>;
  diagnostics: SettingsDiagnostic[];
  mtimeMs: number | null;
}

export interface SettingsGroupMeta {
  id: string;
  title: string;
  description: string;
  order: number;
}

export interface SettingsInspection {
  workspace: string;
  effective: PiflowSettings;
  defaults: PiflowSettings;
  layers: {
    global: SettingsLayerSnapshot;
    project: SettingsLayerSnapshot;
  };
  sources: Record<string, SettingsSource>;
  privilegedKeys: string[];
  groups: SettingsGroupMeta[];
  schema: Record<string, unknown>;
}

// ── Streaming Agent Events (SSE with Last-Event-ID seq) ──────────────

export type AgentEvent =
  | { type: "agent_start"; sessionId: string; userInput: string }
  | { type: "turn_start"; iteration: number }
  | { type: "message_start"; messageId: string; role: "assistant" }
  | { type: "thinking_delta"; messageId: string; delta: string }
  | { type: "message_delta"; messageId: string; delta: string }
  | { type: "message_end"; message: ChatMessage; usage: UsageMetrics; contextWindow: number }
  | {
      type: "tool_start";
      toolCallId: string;
      toolName: string;
      args: Record<string, unknown>;
      parallel: boolean;
    }
  | {
      type: "tool_end";
      toolCallId: string;
      toolName: string;
      result: ToolResult;
      durationMs: number;
    }
  | { type: "permission_request"; request: PermissionRequestPayload }
  | { type: "permission_resolved"; requestId: string; decision: PermissionDecision }
  | { type: "context_compacted"; summary: string; tokensBefore: number; tokensAfter: number }
  | { type: "retry_scheduled"; attempt: number; maxAttempts: number; delayMs: number; error: string }
  | { type: "agent_end"; stopReason: string; iterations: number; usage: UsageMetrics }
  | { type: "error"; message: string };

export interface SequencedEvent {
  seq: number;
  event: string;
  timestamp: string;
  data: unknown;
}

// ── Context Evolution & Telemetry ───────────────────────────────────

export type ContextStepKind = "system" | "user" | "assistant" | "tool" | "compaction";

export interface ContextStepPoint {
  step: number;
  nodeId: string;
  kind: ContextStepKind;
  label: string;
  toolName?: string;
  timestamp: string;
  deltaTokens: number;
  totalTokens: number;
  pctOfWindow: number;
  isError?: boolean;
  isSpilled?: boolean;
  isCompaction?: boolean;
}

export interface ContextBreakdown {
  systemPrompt: number;
  user: number;
  assistant: number;
  tool: number;
  available: number;
  compactionThreshold: number;
  totalActive: number;
}

export interface ContextTelemetrySnapshot {
  contextWindow: number;
  reserveTokens: number;
  keepRecentTokens: number;
  compactionEnabled: boolean;
  compactionCount: number;
  spilloverCount: number;
  breakdown: ContextBreakdown;
  trajectory: ContextStepPoint[];
}

// ── Extensions: Memory (MEMORY.md), Skills (SKILL.md), MCP (mcp.json) ─

export interface MemoryEntry {
  id: string;
  category: string;
  text: string;
  scope: SettingsScope;
}

export interface MemoryDocumentSnapshot {
  scope: SettingsScope;
  path: string;
  exists: boolean;
  rawText: string;
  tokens: number;
  entries: MemoryEntry[];
}

export interface MemorySnapshot {
  global: MemoryDocumentSnapshot;
  project: MemoryDocumentSnapshot;
  totalTokens: number;
}

export interface SkillRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  scope: SettingsScope | "agents";
  sourcePath: string;
  content: string;
  tokens: number;
  enabled: boolean;
  editable: boolean;
}

export type McpTransport = "stdio" | "sse" | "http";

export interface McpServerConfig {
  name: string;
  transport: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  enabled: boolean;
  description?: string;
}

export interface McpLayerSnapshot {
  scope: SettingsScope;
  path: string;
  exists: boolean;
  rawText: string;
  servers: McpServerConfig[];
  error?: string;
}

export interface McpSnapshot {
  global: McpLayerSnapshot;
  project: McpLayerSnapshot;
  effective: McpServerConfig[];
  schema: Record<string, unknown>;
}

export interface ProviderCredentialInfo {
  provider: string;
  source: "auth.json" | "env";
  maskedKey: string;
  baseUrl?: string;
}

// ── Model Catalog & Runtime Snapshot ─────────────────────────────────

export interface ModelCatalogItem {
  id: string;
  provider: string;
  name: string;
  contextWindow: number;
  reasoning?: boolean;
  inputPricePer1M?: number;
  outputPricePer1M?: number;
  cacheReadPricePer1M?: number;
}

export interface RuntimeSnapshot {
  version: string;
  workspace: string;
  workspaceName: string;
  homeDir: string;
  authPath: string;
  model: string;
  provider: string;
  thinkingLevel: ThinkingLevel;
  contextWindow: number;
  hasProviderCredential: boolean;
  isRunning: boolean;
  sessionId: string;
  sessionName: string;
  usage: UsageMetrics;
  pendingApprovals: PermissionRequestPayload[];
  configuredProviders: string[];
  providerDetails: ProviderCredentialInfo[];
  models: ModelCatalogItem[];
  messages: ChatMessage[];
  sessions: SessionSummary[];
  tree: SessionTreeNode[];
  activeLeafId: string | null;
  promptAssembly: PromptAssemblySnapshot;
  contextTelemetry: ContextTelemetrySnapshot;
  memory: MemorySnapshot;
  skills: SkillRecord[];
  mcp: McpSnapshot;
  plugins: PluginDescriptor[];
  tools: ToolSchemaInfo[];
  settings: SettingsInspection;
}
