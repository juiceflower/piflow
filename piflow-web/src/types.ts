export type SettingsScope = "global" | "project";
export type SettingsViewScope = SettingsScope | "effective";
export type SettingsSource = "default" | "global" | "project";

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
  mtimeNs: number | null;
}

export interface SettingsGroupMeta {
  id: string;
  title: string;
  description: string;
  order: number;
}

export interface JsonSchemaProperty {
  type?: string;
  title?: string;
  description?: string;
  default?: unknown;
  enum?: string[];
  anyOf?: JsonSchemaProperty[];
  $ref?: string;
  minimum?: number;
  maximum?: number;
  additionalProperties?: boolean | JsonSchemaProperty;
  "x-group"?: string;
  "x-scope"?: "global" | "both";
  "x-order"?: number;
  "x-widget"?: string;
  "x-unit"?: string;
  "x-placeholder"?: string;
  "x-suggestions"?: string[];
  "x-hidden"?: boolean;
}

export interface SettingsJsonSchema {
  $schema?: string;
  $id?: string;
  title?: string;
  description?: string;
  type?: string;
  properties: Record<string, JsonSchemaProperty>;
  $defs?: Record<string, { properties?: Record<string, JsonSchemaProperty>; [key: string]: unknown }>;
  "x-piflow-groups"?: SettingsGroupMeta[];
  "x-piflow-privileged-keys"?: string[];
  [key: string]: unknown;
}

export interface SettingsInspection {
  workspace: string;
  effective: Record<string, unknown>;
  defaults: Record<string, unknown>;
  layers: {
    global: SettingsLayerSnapshot;
    project: SettingsLayerSnapshot;
  };
  sources: Record<string, SettingsSource>;
  privilegedKeys: string[];
  schema: SettingsJsonSchema;
}

export interface RuntimeState {
  model: string;
  provider: string;
  hasLlm: boolean;
  thinkingLevel: string;
  contextWindow: number;
  usage: {
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
    total?: number;
    contextTokens?: number;
    cost?: number;
    latestCacheHitRate?: number | null;
  };
  sessionId: string;
  sessionName: string;
  sessionFile: string;
  isPromptRunning: boolean;
  debug: boolean;
}

export interface ResourceInventory {
  skills?: Array<{ name: string; path: string; description?: string; source?: string }>;
  prompts?: Array<{ name: string; path: string; description?: string; source?: string }>;
  extensions?: Array<{ name: string; path: string; source?: string }>;
  themes?: Array<{ name: string; path: string; source?: string }>;
  context_files?: Array<{ name: string; path: string }>;
  [key: string]: unknown;
}

export interface ModelCatalogItem {
  id: string;
  provider: string;
  name?: string;
  contextWindow?: number;
  reasoning?: boolean;
  [key: string]: unknown;
}

export interface SessionSummary {
  id: string;
  name?: string;
  title?: string;
  path?: string;
  message_count?: number;
  updated_at?: string;
  modified?: string;
  preview?: string;
  [key: string]: unknown;
}

export interface SessionTreeNode {
  id: string;
  parent_id?: string | null;
  type?: string;
  role?: string;
  preview?: string;
  content?: string;
  timestamp?: string;
  depth?: number;
  is_active?: boolean;
  is_leaf?: boolean;
  [key: string]: unknown;
}

export interface BootstrapPayload {
  status: string;
  version: string;
  workspace: string;
  workspaceName: string;
  homeDir: string;
  settings: SettingsInspection;
  runtime: RuntimeState;
  resources: ResourceInventory;
  models: {
    configuredProviders: string[];
    catalog: ModelCatalogItem[];
    currentModel: string;
  };
  sessions: SessionSummary[];
}

export interface ApiErrorData {
  error: string;
  diagnostics?: SettingsDiagnostic[];
}
