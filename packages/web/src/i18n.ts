import type { HookStage, PromptLayerKind, UiLanguage } from "@piflow/core/types";

export interface Messages {
  // Navigation & Shell
  appSubtitle: string;
  newChat: string;
  navConversations: string;
  navWorkbench: string;
  navCustomize: string;
  navChat: string;
  navContext: string;
  navPrompt: string;
  navExtensions: string;
  navPlugins: string;
  navTrace: string;
  navSettings: string;
  navModels: string;
  modeVisual: string;
  modeSource: string;

  // Context Evolution View
  contextPageTitle: string;
  contextPageSub: string;
  ctxKpiActive: string;
  ctxKpiThreshold: string;
  ctxKpiCache: string;
  ctxKpiEvents: string;
  ctxAvailableLabel: string;
  ctxReserveLabel: string;
  ctxNoCostYet: string;
  ctxStepsUnit: string;
  ctxCompactionsUnit: string;
  ctxSpilloversUnit: string;
  ctxAnatomyTitle: string;
  ctxAnatomySub: string;
  ctxScaleActive: string;
  ctxScaleWindow: string;
  ctxThresholdShort: string;
  ctxSegSystem: string;
  ctxSegUser: string;
  ctxSegAssistant: string;
  ctxSegTool: string;
  ctxInspectPromptLink: string;
  ctxTrajectoryTitle: string;
  ctxTrajectorySub: string;
  ctxJsonTelemetryTab: string;
  ctxJsonPayloadTab: string;

  // Extensions Hub (Memory / Skills / MCP / Plugins)
  extTitle: string;
  extSubtitle: string;
  extTabMemory: string;
  extTabSkills: string;
  extTabMcp: string;
  extTabPlugins: string;
  memCategoryLabel: string;
  memTextPlaceholder: string;
  memAddBtn: string;
  memEmptyHint: string;
  memInjectHint: string;
  skillNewBtn: string;
  skillSlugPlaceholder: string;
  skillNamePlaceholder: string;
  skillDescPlaceholder: string;
  skillCreateBtn: string;
  skillEmptyHint: string;
  skillDeleteConfirm: string;
  mcpAddServerTitle: string;
  mcpNamePlaceholder: string;
  mcpCmdPlaceholder: string;
  mcpArgsPlaceholder: string;
  mcpUrlPlaceholder: string;
  mcpDescPlaceholder: string;
  mcpSaveServerBtn: string;
  mcpEmptyHint: string;
  authRawMaskedHint: string;
  authRevealBtn: string;
  authHideBtn: string;
  collapseSidebar: string;
  expandSidebar: string;
  dragToResize: string;
  dagFilterAll: string;
  dagFilterDialog: string;
  dagFilterUser: string;
  dagFilterTool: string;
  dagFilterActive: string;
  dagSearchPlaceholder: string;
  dagFocusSubtree: string;
  dagClearSubtree: string;
  dagNoMatch: string;
  traceTitle: string;
  traceSubtitle: string;
  traceSearchPlaceholder: string;
  traceFilterLifecycle: string;
  traceFilterSync: string;
  traceRefresh: string;
  traceClear: string;
  traceEmpty: string;
  traceDetailTitle: string;
  providerAll: string;
  sidebarDagToggle: string;
  sidebarSessionsEmpty: string;
  sidebarDagEmpty: string;
  liveConnected: string;
  liveReconnecting: string;
  liveOffline: string;
  switchThemeLight: string;
  switchThemeDark: string;
  switchLangTooltip: string;
  refreshTooltip: string;

  // Auth Gate
  connectingKernel: string;
  missingTokenHint: string;
  pasteTokenPlaceholder: string;
  connectBtn: string;

  // Chat / Harness
  systemPromptBadge: string;
  layersUnit: string;
  compactBtn: string;
  compactingBtn: string;
  noKeyTitle: string;
  noKeyDesc: string;
  configureKeyBtn: string;
  welcomeBadge: string;
  welcomeTitlePrefix: string;
  welcomeDesc: string;
  quickExploreTitle: string;
  quickExploreDesc: string;
  quickExplorePrompt: string;
  quickPromptTitle: string;
  quickPromptDesc: string;
  quickModelTitle: string;
  quickModelDesc: string;
  youLabel: string;
  streamingLabel: string;
  reasoningLabel: string;
  thinkingLive: string;
  toolCompleted: string;
  toolError: string;
  toolOutputSummary: string;
  charsUnit: string;
  runningLabel: string;
  approvalRequired: string;
  riskHigh: string;
  riskMedium: string;
  riskLow: string;
  targetLabel: string;
  preWriteDiffLabel: string;
  denyFeedbackPlaceholder: string;
  allowOnceBtn: string;
  allowSessionBtn: string;
  denySteerBtn: string;
  composerIdlePlaceholder: string;
  composerRunningPlaceholder: string;
  gateLabel: string;
  queueFollowUpBtn: string;
  steerNowBtn: string;
  abortBtn: string;
  sendBtn: string;
  branchBtn: string;
  forkBtn: string;
  activeBadge: string;
  msgsUnit: string;
  collapseDag: string;
  expandDag: string;

  // Prompt & Context Inspector
  promptTitle: string;
  promptWindowOf: string;
  promptLayersHeader: string;
  promptLayersSub: string;
  editableBadge: string;
  emptyLayerHint: string;
  editTabPrefix: string;
  inspectTabPrefix: string;
  compiledTab: string;
  unsavedBadge: string;
  revertBtn: string;
  saveShortcutBtn: string;
  savingBtn: string;
  allLayersDisabled: string;
  emptyEditableFileHint: string;
  layerKinds: Record<PromptLayerKind, string>;

  // Plugins Inspector
  pluginsTitle: string;
  pluginsActiveCount: string;
  toolsUnit: string;
  hotReloadBtn: string;
  pipelineTitle: string;
  pipelineDesc: string;
  passThrough: string;
  mountedPluginsTitle: string;
  builtinBadge: string;
  promptLayersLabel: string;
  hookStages: Record<HookStage, { label: string; desc: string }>;

  // Settings Studio
  scopeUser: string;
  scopeWorkspace: string;
  scopeEffective: string;
  scopeMergedSub: string;
  searchSettingsPlaceholder: string;
  modifiedFilter: string;
  modeForm: string;
  modeSplit: string;
  modeJson: string;
  allSettingsToc: string;
  effectiveBanner: string;
  sourceDefault: string;
  sourceUser: string;
  sourceWorkspace: string;
  userOnlyBadge: string;
  resetBtn: string;
  privilegedLockNotice: string;
  switchToUserLink: string;
  enabledLabel: string;
  disabledLabel: string;
  formatBtn: string;
  applyBtn: string;
  addBtn: string;
  addRuleBtn: string;
  noRulesHint: string;
  noOverridesHint: string;
  noneAllEnabled: string;
  rulePatternPlaceholder: string;
  ruleReasonPlaceholder: string;
  modelOverridePlaceholder: string;
  effectiveReadOnlyTitle: string;
  diagnosticsCount: string;
  settingsGroups: Record<string, { title: string; description: string }>;
  settingsFields: Record<string, { title: string; description: string }>;

  // Models & Auth Page
  modelsPageTitle: string;
  modelsPageSub: string;
  credentialsSectionTitle: string;
  credentialsHint: string;
  noKeysYet: string;
  apiKeyPlaceholder: string;
  baseUrlPlaceholder: string;
  saveKeyBtn: string;
  thinkingSectionTitle: string;
  persistToSettings: string;
  catalogSectionTitle: string;
  noKeyTag: string;
  customModelPlaceholder: string;
  useCustomModelBtn: string;

  // Toasts
  toastNewSession: string;
  toastSwitchedSession: string;
  toastDeletedSession: string;
  toastBranched: string;
  toastForked: string;
  toastCompacted: string;
  toastSteered: string;
  toastQueued: string;
  toastAborted: string;
  toastDenied: string;
  toastAllowedSession: string;
  toastAllowedOnce: string;
  toastSaved: string;
  toastReset: string;
  toastReloadedPlugins: string;
  toastExternalSync: string;
}

const ZH_CN: Messages = {
  appSubtitle: "透明 Agent 工作台",
  newChat: "新建对话",
  navConversations: "会话与分支树",
  navWorkbench: "执行与观测",
  navCustomize: "透明定制 · 双模编辑",
  navChat: "执行对话",
  navContext: "上下文演化",
  navPrompt: "提示词层",
  navExtensions: "扩展中心",
  navPlugins: "插件与 Hook 管线",
  navTrace: "事件追踪",
  navSettings: "双模配置中心",
  navModels: "模型与凭据",
  modeVisual: "可视化",
  modeSource: "源码",

  contextPageTitle: "上下文构成与演化路线",
  contextPageSub: "实时解剖当前发给模型的 Token 分布，并按对话与工具调用步骤追踪上下文增长与压缩回落轨迹。",
  ctxKpiActive: "当前活跃上下文",
  ctxKpiThreshold: "自动压缩触发线",
  ctxKpiCache: "KV 缓存命中率",
  ctxKpiEvents: "演化步数与治理",
  ctxAvailableLabel: "剩余可用",
  ctxReserveLabel: "预留输出",
  ctxNoCostYet: "发送首条消息后统计",
  ctxStepsUnit: "步",
  ctxCompactionsUnit: "次压缩",
  ctxSpilloversUnit: "次落盘溢写",
  ctxAnatomyTitle: "当前上下文成分解剖",
  ctxAnatomySub: "将发往 LLM 的上下文拆解为「系统提示词 · 用户输入 · 模型输出 · 工具返回」四部分。",
  ctxScaleActive: "按当前占比",
  ctxScaleWindow: "按总窗口比例",
  ctxThresholdShort: "压缩线",
  ctxSegSystem: "系统提示词层",
  ctxSegUser: "用户输入",
  ctxSegAssistant: "助手回复与思考",
  ctxSegTool: "工具返回输出",
  ctxInspectPromptLink: "调提示词层 →",
  ctxTrajectoryTitle: "上下文 Token 变化路线图",
  ctxTrajectorySub: "点击任意节点查看该步骤带来的 Token 增减（+ 增长 / - 压缩回收）及累计占用。",
  ctxJsonTelemetryTab: "演化遥测 JSON",
  ctxJsonPayloadTab: "活跃消息载荷",

  extTitle: "扩展中心（记忆 · 技能 · MCP · 插件）",
  extSubtitle: "所有扩展均遵循 Pi 文件即配置哲学，落盘于 ~/.piflow/ 与 .piflow/，并支持表单、分屏与源码双向编辑。",
  extTabMemory: "记忆 Memory",
  extTabSkills: "技能 Skills",
  extTabMcp: "MCP 服务",
  extTabPlugins: "插件管线",
  memCategoryLabel: "分组",
  memTextPlaceholder: "输入一条希望 Agent 长期记住的规范、偏好或架构事实...",
  memAddBtn: "添加记忆",
  memEmptyHint: "当前作用域还没有记忆条目。添加条目后会自动写入 MEMORY.md 并作为独立提示词层注入模型。",
  memInjectHint: "已通过 piflow.memory 插件实时注入系统提示词，Agent 也可调用 remember 工具主动写入。",
  skillNewBtn: "新建技能",
  skillSlugPlaceholder: "目录标识（如 code-review）",
  skillNamePlaceholder: "技能名称（如 Code Review）",
  skillDescPlaceholder: "一句话说明何时触发该技能...",
  skillCreateBtn: "创建 SKILL.md",
  skillEmptyHint: "尚未发现 SKILL.md。点击「新建技能」即可生成标准 Frontmatter 技能文件并热挂载。",
  skillDeleteConfirm: "删除技能",
  mcpAddServerTitle: "添加 / 更新 MCP 服务",
  mcpNamePlaceholder: "服务名（如 filesystem / github）",
  mcpCmdPlaceholder: "启动命令（如 npx / uvx / node）",
  mcpArgsPlaceholder: "命令参数，空格分隔（如 -y @modelcontextprotocol/server-filesystem .）",
  mcpUrlPlaceholder: "HTTP / SSE 端点 URL（如 http://127.0.0.1:3001/mcp）",
  mcpDescPlaceholder: "服务说明（可选）",
  mcpSaveServerBtn: "保存 MCP 服务",
  mcpEmptyHint: "当前作用域 mcp.json 暂无服务。可通过上方表单添加或直接切到右侧 Raw JSON 编写。",
  authRawMaskedHint: "密钥默认脱敏展示；保存时若未修改脱敏串会自动保留原 Key。",
  authRevealBtn: "显示明文",
  authHideBtn: "恢复脱敏",
  collapseSidebar: "收起侧栏",
  expandSidebar: "展开侧栏",
  dragToResize: "拖拽调节侧栏宽度（双击恢复默认）",
  dagFilterAll: "全部",
  dagFilterDialog: "对话",
  dagFilterUser: "用户",
  dagFilterTool: "工具",
  dagFilterActive: "当前路径",
  dagSearchPlaceholder: "筛选节点内容或 ID...",
  dagFocusSubtree: "聚焦子树",
  dagClearSubtree: "清除子树聚焦",
  dagNoMatch: "没有匹配的节点",
  traceTitle: "实时事件流与运行轨迹（Ring Buffer）",
  traceSubtitle: "直连后端 ResumableEventBus（单调序列号 #seq），支持断线重连后按 Last-Event-ID 补发回放。",
  traceSearchPlaceholder: "搜索序列号、事件类型或内容...",
  traceFilterLifecycle: "生命周期",
  traceFilterSync: "状态同步",
  traceRefresh: "拉取缓冲",
  traceClear: "清空视图",
  traceEmpty: "暂无事件记录，发起一次对话或修改配置即可实时查看追踪流。",
  traceDetailTitle: "事件载荷详情",
  providerAll: "全部",
  sidebarDagToggle: "当前会话分支树",
  sidebarSessionsEmpty: "当前工作区还没有历史会话。",
  sidebarDagEmpty: "发送首条消息后，这里将实时展示 JSONL 会话分支树（DAG），支持任意节点回溯或平行分叉。",
  liveConnected: "实时同步",
  liveReconnecting: "重连中",
  liveOffline: "未连接",
  switchThemeLight: "切换到浅色模式",
  switchThemeDark: "切换到深色模式",
  switchLangTooltip: "切换界面语言 (中 / EN)",
  refreshTooltip: "刷新工作区快照",

  connectingKernel: "正在连接本地 TypeScript 内核...",
  missingTokenHint: "缺少会话 Token。请打开 `npm run ui` 终端打印的完整链接，或在下方粘贴 Token。",
  pasteTokenPlaceholder: "粘贴 Piflow 会话 Token...",
  connectBtn: "连接",

  systemPromptBadge: "系统提示词",
  layersUnit: "层",
  compactBtn: "压缩上下文",
  compactingBtn: "压缩中...",
  noKeyTitle: "当前未检测到模型 API Key",
  noKeyDesc: "你现在就可以离线体验提示词透视器、双模配置中心、插件管线与会话树；如需发起真实对话，请先绑定模型凭据。",
  configureKeyBtn: "配置模型与凭据",
  welcomeBadge: "纯 TypeScript 透明 Agent Harness",
  welcomeTitlePrefix: "工作区就绪：",
  welcomeDesc: "系统提示词组装、上下文与缓存命中率、写前代码 Diff 审批与插件 Hook 执行链全部白盒可见，且所有配置直接落盘于 ~/.piflow/ 与 .piflow/。",
  quickExploreTitle: "探索当前代码仓库",
  quickExploreDesc: "并行调用只读工具分析目录与结构",
  quickExplorePrompt: "列出当前仓库的关键文件，并用中文简要总结项目架构。",
  quickPromptTitle: "透视与编辑系统提示词",
  quickPromptDesc: "查看各层 Token 占比，在线改 SYSTEM.md / AGENTS.md",
  quickModelTitle: "模型与本地凭据",
  quickModelDesc: "配置 DeepSeek V4 · Claude 4.6 · GPT-5.4 / 6 · Gemini 4",
  youLabel: "你",
  streamingLabel: "生成中...",
  reasoningLabel: "思考过程",
  thinkingLive: "正在思考...",
  toolCompleted: "已完成",
  toolError: "执行失败",
  toolOutputSummary: "工具输出",
  charsUnit: "字符",
  runningLabel: "执行中...",
  approvalRequired: "需要人工审批：",
  riskHigh: "高风险",
  riskMedium: "中风险",
  riskLow: "低风险",
  targetLabel: "目标",
  preWriteDiffLabel: "写前 Diff 预演（尚未修改磁盘文件）",
  denyFeedbackPlaceholder: "可选：如果拒绝，填写修改建议（将直接回注给模型调整方案）...",
  allowOnceBtn: "仅允许本次",
  allowSessionBtn: "本会话放行",
  denySteerBtn: "拒绝并纠正模型",
  composerIdlePlaceholder: "输入你的任务指令，让 Piflow 在工作区中分析、修改或运行命令...（Enter 发送，Shift+Enter 换行）",
  composerRunningPlaceholder: "Agent 正在执行——输入内容可立即插话转向（Steer）或加入后续队列...",
  gateLabel: "审批策略",
  queueFollowUpBtn: "排队追问",
  steerNowBtn: "立即插话转向",
  abortBtn: "中断",
  sendBtn: "发送",
  branchBtn: "回溯",
  forkBtn: "分叉",
  activeBadge: "当前",
  msgsUnit: "条消息",
  collapseDag: "收起分支树",
  expandDag: "展开分支树",

  promptTitle: "系统提示词实时组装透视",
  promptWindowOf: "窗口占比",
  promptLayersHeader: "提示词组成层",
  promptLayersSub: "开关任意层即可控制发给模型的真实输入",
  editableBadge: "可编辑",
  emptyLayerHint: "当前为空（不注入模型）",
  editTabPrefix: "编辑",
  inspectTabPrefix: "查看",
  compiledTab: "编译后完整 Prompt",
  unsavedBadge: "未保存",
  revertBtn: "撤销",
  saveShortcutBtn: "保存 (Ctrl+S)",
  savingBtn: "保存中...",
  allLayersDisabled: "（所有提示词层均已关闭）",
  emptyEditableFileHint: "（文件尚未创建，可直接在右侧编写 Markdown 并按 Ctrl+S 保存落盘）",
  layerKinds: {
    base: "核心基线",
    system_file: "SYSTEM.md",
    project_file: "AGENTS.md",
    memory: "长期记忆",
    skill: "技能 Skills",
    tools: "工具 & MCP",
    compaction: "压缩摘要",
  },

  pluginsTitle: "插件生态与 Waterfall Hook 执行管线",
  pluginsActiveCount: "已启用",
  toolsUnit: "个工具",
  hotReloadBtn: "热重载全部插件",
  pipelineTitle: "ReAct 生命周期 Waterfall Hook 管线",
  pipelineDesc: "借鉴 DeepSeek Harness 可逆插件机制：关闭任意插件时，自动清理其注册的工具、Hook 拦截器与提示词层。",
  passThrough: "直通（无拦截）",
  mountedPluginsTitle: "已挂载插件",
  builtinBadge: "内置",
  promptLayersLabel: "注入提示词层：",
  hookStages: {
    beforeStep: { label: "beforeStep", desc: "每轮开始前检视/注入消息或提前终止" },
    beforeModelCall: { label: "beforeModelCall", desc: "调用 LLM 前改写编译提示词或工具列表" },
    beforeToolExecute: { label: "beforeToolExecute", desc: "声明式权限策略与异步 HITL 审批门禁" },
    afterToolExecute: { label: "afterToolExecute", desc: "超大输出落盘、Diff 归档与耗时遥测" },
    afterTurn: { label: "afterTurn", desc: "轮次结束后的清理与状态归档" },
  },

  scopeUser: "用户全局",
  scopeWorkspace: "当前工作区",
  scopeEffective: "生效总览",
  scopeMergedSub: "合并视图（只读）",
  searchSettingsPlaceholder: "搜索配置项、键名或说明...",
  modifiedFilter: "仅看已修改",
  modeForm: "表单",
  modeSplit: "分屏联动",
  modeJson: "Raw JSON",
  allSettingsToc: "全部配置",
  effectiveBanner: "当前为只读生效总览：按「默认内置 → 用户全局 (~/.piflow/settings.json) → 当前工作区 (.piflow/settings.json)」级联合并。切换到「用户全局」或「当前工作区」即可进行稀疏修改。",
  sourceDefault: "默认",
  sourceUser: "用户层",
  sourceWorkspace: "工作区",
  userOnlyBadge: "仅全局",
  resetBtn: "重置",
  privilegedLockNotice: "安全策略锁定该特权配置仅允许在全局修改，请前往",
  switchToUserLink: "用户全局配置",
  enabledLabel: "已开启",
  disabledLabel: "已关闭",
  formatBtn: "格式化",
  applyBtn: "应用",
  addBtn: "添加",
  addRuleBtn: "添加规则",
  noRulesHint: "暂无自定义声明式权限规则。可添加规则针对特定工具或路径自动放行、询问或拒绝。",
  noOverridesHint: "暂无按模型单独配置的思考深度覆盖。",
  noneAllEnabled: "无（当前全部开启）",
  rulePatternPlaceholder: "匹配模式（如 rm * 或 *.env）",
  ruleReasonPlaceholder: "规则说明（可选）",
  modelOverridePlaceholder: "provider/model（如 deepseek/deepseek-v4-pro）",
  effectiveReadOnlyTitle: "生效合并 JSON（只读预览）",
  diagnosticsCount: "条诊断提示",
  settingsGroups: {
    model: { title: "模型与思考深度", description: "默认服务商、默认模型以及按模型单独定制的思考预算。" },
    permissions: { title: "权限门禁与 HITL 审批", description: "交互审批模式、声明式 allow/ask/deny 规则与工作区信任策略。" },
    compaction: { title: "会话持久化与上下文压缩", description: "自动保存会话与上下文窗口接近上限时的摘要压缩阈值。" },
    transparency: { title: "提示词层与插件开关", description: "在透视器中关闭的提示词层与插件记录（与文件双向同步）。" },
    appearance: { title: "外观与语言", description: "工作台亮色/暗色主题、界面语言与启动精简选项。" },
    network: { title: "网络与代理", description: "出站 HTTP/HTTPS 代理配置（出于安全仅允许用户全局配置）。" },
  },
  settingsFields: {
    defaultProvider: { title: "默认模型服务商", description: "未显式指定前缀时默认使用的服务商标识（如 deepseek、openai、anthropic）。" },
    defaultModel: { title: "默认模型", description: "新建会话时默认加载的模型 ID。" },
    defaultThinkingLevel: { title: "默认思考深度", description: "推理型模型的默认思考预算等级。" },
    modelThinkingLevels: { title: "分模型思考深度覆盖", description: "按 provider/model 为指定模型单独设定思考深度。" },
    defaultPermissionMode: { title: "默认权限审批模式", description: "review：修改文件与风险命令触发审批；strict：所有工具均审批；yolo：自动放行。" },
    permissionRules: { title: "声明式权限规则列表", description: "在工具执行前按顺序匹配的 allow / ask / deny 规则（优先于默认模式）。" },
    projectTrust: { title: "工作区信任策略", description: "对新工作区脚本与扩展的默认信任策略（仅限全局用户层修改）。" },
    autoSaveSession: { title: "自动保存会话", description: "将对话与分支树增量持久化至 ~/.piflow/sessions/。" },
    "compaction.enabled": { title: "启用自动上下文压缩", description: "当上下文 Token 接近窗口上限时自动生成结构化 Epoch 摘要。" },
    "compaction.reserveTokens": { title: "预留输出 Token", description: "为模型回复和工具输出预留的安全上下文余量。" },
    "compaction.keepRecentTokens": { title: "保留近期对话 Token", description: "压缩后原样保留的最近对话预算。" },
    disabledPromptLayers: { title: "已禁用的提示词层", description: "在「提示词与上下文」页面中被关闭的层 ID 列表。" },
    disabledPlugins: { title: "已禁用的插件", description: "在「插件与管线」页面中被关闭的插件 ID 列表。" },
    theme: { title: "颜色主题", description: "控制工作台与 Monaco 编辑器的亮色（light）或暗色（dark）外观。" },
    language: { title: "界面语言", description: "切换工作台显示语言：简体中文（zh-CN）或 English（en）。" },
    quietStartup: { title: "精简启动输出", description: "减少命令行启动时的横幅与冗余信息。" },
    httpProxy: { title: "HTTP 代理地址", description: "LLM 请求使用的本地代理 URL（出于安全仅允许全局用户层配置）。" },
  },

  modelsPageTitle: "模型目录、思考深度与本地凭据",
  modelsPageSub: "所有 API Key 均以 0600 权限保存在本机 ~/.piflow/auth.json，绝不写入你的代码仓库。",
  credentialsSectionTitle: "已绑定的服务商凭据",
  credentialsHint: "支持本地凭据库或环境变量（DEEPSEEK / ANTHROPIC / OPENAI / GEMINI / OPENROUTER_API_KEY）。",
  noKeysYet: "尚未绑定任何服务商 API Key",
  apiKeyPlaceholder: "粘贴 API Key（sk-...）",
  baseUrlPlaceholder: "可选：自定义 OpenAI 兼容 Base URL",
  saveKeyBtn: "保存凭据",
  thinkingSectionTitle: "当前会话思考深度",
  persistToSettings: "同时持久化为全局默认",
  catalogSectionTitle: "内置模型目录",
  noKeyTag: "未配 Key",
  customModelPlaceholder: "输入自定义模型 ID（如 deepseek-v4-pro 或本地模型名）",
  useCustomModelBtn: "使用自定义模型",

  toastNewSession: "已创建全新空白会话",
  toastSwitchedSession: "已切换至会话",
  toastDeletedSession: "已删除历史会话",
  toastBranched: "已回溯活跃分支指针至",
  toastForked: "已从该节点分叉出独立会话",
  toastCompacted: "已完成上下文压缩并生成 Epoch 摘要",
  toastSteered: "已向运行中的 Agent 注入插话转向指令",
  toastQueued: "已加入后续排队追问列表",
  toastAborted: "已中断当前运行任务",
  toastDenied: "已拒绝该工具调用并将修改意见回注模型",
  toastAllowedSession: "已放行（本会话同类操作不再询问）",
  toastAllowedOnce: "已允许本次执行",
  toastSaved: "已保存",
  toastReset: "已重置",
  toastReloadedPlugins: "已热重载全部启用插件与 Skills",
  toastExternalSync: "检测到外部编辑器修改了配置文件，已自动热同步",
};

const EN: Messages = {
  appSubtitle: "Transparent Agent Harness",
  newChat: "New Chat",
  navConversations: "Sessions & DAG",
  navWorkbench: "Runtime & Observe",
  navCustomize: "File-First · Dual Mode",
  navChat: "Harness Chat",
  navContext: "Context Evolution",
  navPrompt: "Prompt Layers",
  navExtensions: "Extensions Hub",
  navPlugins: "Plugins & Hooks",
  navTrace: "Live Trace",
  navSettings: "Settings Studio",
  navModels: "Models & Keys",
  modeVisual: "Visual",
  modeSource: "Source",

  contextPageTitle: "Context Budget & Evolution Route",
  contextPageSub: "Inspect live token composition sent to the LLM and trace how every turn, tool call, spillover, and compaction reshapes context.",
  ctxKpiActive: "Active Context",
  ctxKpiThreshold: "Compaction Trigger",
  ctxKpiCache: "KV Cache Hit Rate",
  ctxKpiEvents: "Evolution & Governance",
  ctxAvailableLabel: "Free",
  ctxReserveLabel: "Reserve",
  ctxNoCostYet: "Populates after first turn",
  ctxStepsUnit: "steps",
  ctxCompactionsUnit: "compactions",
  ctxSpilloversUnit: "spills",
  ctxAnatomyTitle: "Active Context Composition",
  ctxAnatomySub: "Breaks down the active LLM input into System Prompt, User, Assistant, and Tool outputs.",
  ctxScaleActive: "Active Share",
  ctxScaleWindow: "Full Window",
  ctxThresholdShort: "Compact",
  ctxSegSystem: "System Prompt",
  ctxSegUser: "User Turns",
  ctxSegAssistant: "Assistant & Thinking",
  ctxSegTool: "Tool Outputs",
  ctxInspectPromptLink: "Tune Prompt →",
  ctxTrajectoryTitle: "Context Token Evolution Trajectory",
  ctxTrajectorySub: "Click any point to inspect token deltas (+ growth / - compaction savings) and cumulative usage.",
  ctxJsonTelemetryTab: "Telemetry JSON",
  ctxJsonPayloadTab: "Active Payload",

  extTitle: "Extensions Hub (Memory · Skills · MCP · Plugins)",
  extSubtitle: "Every extension follows Pi's file-first design under ~/.piflow/ and .piflow/ with unified Form, Split, and Raw File editing.",
  extTabMemory: "Memory",
  extTabSkills: "Skills",
  extTabMcp: "MCP Servers",
  extTabPlugins: "Plugins & Hooks",
  memCategoryLabel: "Group",
  memTextPlaceholder: "Add a lasting preference, convention, or architectural fact...",
  memAddBtn: "Add Memory",
  memEmptyHint: "No memory entries in this scope yet. Adding entries writes MEMORY.md and injects it live into System Prompt.",
  memInjectHint: "Injected live via piflow.memory plugin; the agent can also persist facts using the remember tool.",
  skillNewBtn: "New Skill",
  skillSlugPlaceholder: "slug (e.g. code-review)",
  skillNamePlaceholder: "Display name (e.g. Code Review)",
  skillDescPlaceholder: "One-line trigger description...",
  skillCreateBtn: "Create SKILL.md",
  skillEmptyHint: "No SKILL.md found yet. Click 'New Skill' to scaffold a frontmatter skill and mount it live.",
  skillDeleteConfirm: "Delete Skill",
  mcpAddServerTitle: "Add / Update MCP Server",
  mcpNamePlaceholder: "Server name (e.g. filesystem / github)",
  mcpCmdPlaceholder: "Command (e.g. npx / uvx / node)",
  mcpArgsPlaceholder: "Space-separated args (e.g. -y @modelcontextprotocol/server-filesystem .)",
  mcpUrlPlaceholder: "HTTP / SSE endpoint URL (e.g. http://127.0.0.1:3001/mcp)",
  mcpDescPlaceholder: "Optional description",
  mcpSaveServerBtn: "Save MCP Server",
  mcpEmptyHint: "No MCP servers in this mcp.json scope yet. Use the form above or edit Raw JSON directly.",
  authRawMaskedHint: "API keys are masked by default; unchanged masked placeholders keep existing secrets on save.",
  authRevealBtn: "Reveal Keys",
  authHideBtn: "Mask Keys",
  collapseSidebar: "Collapse sidebar",
  expandSidebar: "Expand sidebar",
  dragToResize: "Drag to resize sidebar (double-click to reset)",
  dagFilterAll: "All",
  dagFilterDialog: "Dialog",
  dagFilterUser: "User",
  dagFilterTool: "Tools",
  dagFilterActive: "Active",
  dagSearchPlaceholder: "Filter nodes or ID...",
  dagFocusSubtree: "Focus subtree",
  dagClearSubtree: "Clear subtree focus",
  dagNoMatch: "No nodes match current filter",
  traceTitle: "Live Event Trace (Resumable Ring Buffer)",
  traceSubtitle: "Backed directly by ResumableEventBus (#seq) with Last-Event-ID reconnect replay.",
  traceSearchPlaceholder: "Search #seq, event type, or payload...",
  traceFilterLifecycle: "Lifecycle",
  traceFilterSync: "State Sync",
  traceRefresh: "Sync Buffer",
  traceClear: "Clear",
  traceEmpty: "No trace events yet. Send a prompt or change a setting to watch live events.",
  traceDetailTitle: "Event Payload",
  providerAll: "All",
  sidebarDagToggle: "Active Session DAG",
  sidebarSessionsEmpty: "No saved sessions in this workspace yet.",
  sidebarDagEmpty: "Send your first prompt to build the JSONL Session DAG. Branch or fork from any node.",
  liveConnected: "Live",
  liveReconnecting: "Reconnecting",
  liveOffline: "Offline",
  switchThemeLight: "Switch to light theme",
  switchThemeDark: "Switch to dark theme",
  switchLangTooltip: "Switch language (zh-CN / EN)",
  refreshTooltip: "Refresh workspace snapshot",

  connectingKernel: "Connecting to local TypeScript kernel...",
  missingTokenHint: "Missing session token. Open the URL printed by `npm run ui` or paste your token below.",
  pasteTokenPlaceholder: "Paste Piflow session token...",
  connectBtn: "Connect",

  systemPromptBadge: "System Prompt",
  layersUnit: "layers",
  compactBtn: "Compact",
  compactingBtn: "Compacting...",
  noKeyTitle: "No API key configured for",
  noKeyDesc: "You can explore Prompt Inspector, Dual-Mode Settings, Plugins, and Session DAG offline right now — or bind an API key to run live turns.",
  configureKeyBtn: "Configure Model & Key",
  welcomeBadge: "Pure TypeScript Transparent Agent Harness",
  welcomeTitlePrefix: "Ready in",
  welcomeDesc: "Every system prompt block, token cost, pre-write diff approval, and plugin hook chain is white-box observable and backed directly by ~/.piflow/ and .piflow/.",
  quickExploreTitle: "Explore Workspace",
  quickExploreDesc: "Run read-only tools in parallel to inspect this repo",
  quickExplorePrompt: "List key files in this repository and summarize its architecture.",
  quickPromptTitle: "Inspect & Edit System Prompt",
  quickPromptDesc: "View token breakdown and edit SYSTEM.md / AGENTS.md live",
  quickModelTitle: "Models & Credentials",
  quickModelDesc: "Configure DeepSeek V4 · Claude 4.6 · GPT-5.4 / 6 · Gemini 4",
  youLabel: "You",
  streamingLabel: "Streaming...",
  reasoningLabel: "Reasoning",
  thinkingLive: "Thinking live...",
  toolCompleted: "Completed",
  toolError: "Error",
  toolOutputSummary: "Tool Output",
  charsUnit: "chars",
  runningLabel: "Running...",
  approvalRequired: "Approval Required:",
  riskHigh: "HIGH RISK",
  riskMedium: "MEDIUM RISK",
  riskLow: "LOW RISK",
  targetLabel: "Target",
  preWriteDiffLabel: "Pre-Write Diff Preview (disk untouched)",
  denyFeedbackPlaceholder: "Optional feedback if denying (injected back into LLM to adjust plan)...",
  allowOnceBtn: "Allow Once",
  allowSessionBtn: "Allow for Session",
  denySteerBtn: "Deny & Steer",
  composerIdlePlaceholder: "Ask Piflow to inspect, edit, or run commands in this workspace... (Enter to send, Shift+Enter for newline)",
  composerRunningPlaceholder: "Agent is running — type to Steer immediately or queue a Follow-up...",
  gateLabel: "Gate",
  queueFollowUpBtn: "Queue Follow-up",
  steerNowBtn: "Steer Now",
  abortBtn: "Abort",
  sendBtn: "Send",
  branchBtn: "Branch",
  forkBtn: "Fork",
  activeBadge: "Active",
  msgsUnit: "msgs",
  collapseDag: "Hide DAG",
  expandDag: "Show DAG",

  promptTitle: "Live System Prompt Assembly",
  promptWindowOf: "of window",
  promptLayersHeader: "Prompt Layers",
  promptLayersSub: "Toggle any layer to control real LLM input",
  editableBadge: "Editable",
  emptyLayerHint: "Empty (not injected)",
  editTabPrefix: "Edit",
  inspectTabPrefix: "Inspect",
  compiledTab: "Compiled Prompt",
  unsavedBadge: "Unsaved",
  revertBtn: "Revert",
  saveShortcutBtn: "Save (Ctrl+S)",
  savingBtn: "Saving...",
  allLayersDisabled: "(All prompt layers disabled)",
  emptyEditableFileHint: "(File does not exist yet — write Markdown here and press Ctrl+S to create it)",
  layerKinds: {
    base: "Base",
    system_file: "SYSTEM.md",
    project_file: "AGENTS.md",
    memory: "Memory",
    skill: "Skills",
    tools: "Tools & MCP",
    compaction: "Compaction",
  },

  pluginsTitle: "Plugins & Waterfall Hook Pipeline",
  pluginsActiveCount: "active",
  toolsUnit: "tools",
  hotReloadBtn: "Hot Reload Plugins",
  pipelineTitle: "ReAct Waterfall Hook Pipeline",
  pipelineDesc: "Inspired by DeepSeek Harness's reversible plugin lifecycle: disabling a plugin atomically disposes its tools, hooks, and prompt layers.",
  passThrough: "Pass-through",
  mountedPluginsTitle: "Mounted Plugins",
  builtinBadge: "Built-in",
  promptLayersLabel: "Prompt Layers:",
  hookStages: {
    beforeStep: { label: "beforeStep", desc: "Inspect/inject step messages or cancel" },
    beforeModelCall: { label: "beforeModelCall", desc: "Modify compiled prompt or tool list" },
    beforeToolExecute: { label: "beforeToolExecute", desc: "Declarative rules & async HITL gate" },
    afterToolExecute: { label: "afterToolExecute", desc: "Spillover, diff & latency telemetry" },
    afterTurn: { label: "afterTurn", desc: "Post-turn bookkeeping & cleanup" },
  },

  scopeUser: "User",
  scopeWorkspace: "Workspace",
  scopeEffective: "Effective",
  scopeMergedSub: "Merged (Read-Only)",
  searchSettingsPlaceholder: "Search settings, keys, or descriptions...",
  modifiedFilter: "Modified",
  modeForm: "Form",
  modeSplit: "Split",
  modeJson: "Raw JSON",
  allSettingsToc: "All Settings",
  effectiveBanner: "Read-only effective view resolved in order: Defaults → User (~/.piflow/settings.json) → Workspace (.piflow/settings.json). Switch to User or Workspace to edit sparse overrides.",
  sourceDefault: "Default",
  sourceUser: "User",
  sourceWorkspace: "Workspace",
  userOnlyBadge: "User Only",
  resetBtn: "Reset",
  privilegedLockNotice: "Security policy locks this privileged key to global settings — switch to",
  switchToUserLink: "User settings",
  enabledLabel: "Enabled",
  disabledLabel: "Disabled",
  formatBtn: "Format",
  applyBtn: "Apply",
  addBtn: "Add",
  addRuleBtn: "Add Rule",
  noRulesHint: "No declarative rules yet. Add rules to allow, ask, or deny specific tools/paths.",
  noOverridesHint: "No per-model thinking overrides configured.",
  noneAllEnabled: "None (all enabled)",
  rulePatternPlaceholder: "Pattern (e.g. rm * or *.env)",
  ruleReasonPlaceholder: "Reason (optional)",
  modelOverridePlaceholder: "provider/model (e.g. deepseek/deepseek-v4-pro)",
  effectiveReadOnlyTitle: "Effective Merged JSON (Read-Only)",
  diagnosticsCount: "diagnostic(s)",
  settingsGroups: {
    model: { title: "Model & Thinking", description: "Default provider, model selection, and reasoning depth overrides." },
    permissions: { title: "Permissions & HITL", description: "Approval mode, declarative allow/ask/deny rules, and workspace trust policy." },
    compaction: { title: "Session & Compaction", description: "Session auto-save and context compaction thresholds." },
    transparency: { title: "Prompt & Plugins", description: "Disabled prompt layers and plugin toggles synced with settings.json." },
    appearance: { title: "Appearance & Language", description: "Light/dark color theme, display language, and startup presentation." },
    network: { title: "Network & Proxy", description: "Outbound HTTP proxy settings (restricted to User settings)." },
  },
  settingsFields: {},

  modelsPageTitle: "Models, Thinking & Provider Credentials",
  modelsPageSub: "API keys are stored locally in ~/.piflow/auth.json (0600) and never committed to your repository.",
  credentialsSectionTitle: "Configured Provider Credentials",
  credentialsHint: "Supports ~/.piflow/auth.json and env vars (DEEPSEEK / ANTHROPIC / OPENAI / GEMINI / OPENROUTER_API_KEY).",
  noKeysYet: "No provider API keys bound yet",
  apiKeyPlaceholder: "Paste API key (sk-...)",
  baseUrlPlaceholder: "Optional custom OpenAI-compatible Base URL",
  saveKeyBtn: "Save Key",
  thinkingSectionTitle: "Active Session Thinking Depth",
  persistToSettings: "Also persist as global default",
  catalogSectionTitle: "Model Catalog",
  noKeyTag: "no key",
  customModelPlaceholder: "Custom model ID (e.g. deepseek-v4-pro or local model)",
  useCustomModelBtn: "Use Custom Model",

  toastNewSession: "Created fresh session",
  toastSwitchedSession: "Switched to session",
  toastDeletedSession: "Deleted session",
  toastBranched: "Branched active pointer →",
  toastForked: "Forked parallel session from",
  toastCompacted: "Compacted conversation into epoch summary",
  toastSteered: "Injected steering instruction into active turn",
  toastQueued: "Queued follow-up message",
  toastAborted: "Aborted active run",
  toastDenied: "Denied tool call & sent feedback to agent",
  toastAllowedSession: "Approved for this session",
  toastAllowedOnce: "Approved once",
  toastSaved: "Saved",
  toastReset: "Reset",
  toastReloadedPlugins: "Hot-reloaded all enabled plugins & skills",
  toastExternalSync: "Synced external file changes from disk",
};

export function getMessages(lang: UiLanguage): Messages {
  return lang === "en" ? EN : ZH_CN;
}
