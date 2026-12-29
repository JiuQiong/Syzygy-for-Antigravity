import type { UiLanguage } from '../types.js';

export interface I18nStrings {
  navOverview: string;
  navProcesses: string;
  navSettings: string;
  navConversations: string;
  headingOverview: string;
  headingProcesses: string;
  headingSettings: string;
  headingConversations: string;
  statusReady: string;
  statusRunningPrefix: string;
  scopeCurrent: string;
  scopeAll: string;
  btnNewDispatch: string;
  btnCloseDispatch: string;
  btnRefresh: string;
  routeLabel: string;
  routeFixedPrefix: string;
  limitOn: string;
  limitOff: string;
  limitBadgeShort: string;
  agentStateWorking: string;
  agentStateWorkAssigned: string;
  agentStateWorkNative: string;
  agentStateWorkBoth: string;
  agentStateOnline: string;
  agentStateStandby: string;
  agentStateOffline: string;
  btnStopStandby: string;
  btnStoppingStandby: string;
  btnStopStandbyTitle: string;
  toastStoppedBg: (name: string) => string;
  toastStopBgFailed: (msg: string) => string;
  quota5h: string;
  quota7d: string;
  quotaUsed: string;
  quotaRemain: string;
  quotaResetPassed: string;
  quotaResetSuffix: string;
  quotaResetUnknown: string;
  quotaNoSnapshot: string;
  dshBalance: string;
  dshToday: string;
  dshMonth: string;
  dshNoUsage: string;
  cliTodayJobs: string;
  cliTodayTok: string;
  cliMonthJobs: string;
  cliTodayCost: string;
  agyHostManaged: string;
  agyCompletedJobs: string;
  kpiCacheHit: string;
  kpiInputTok: string;
  kpiOutputTok: string;
  kpiCmdTool: string;
  kpiHit: string;
  kpiMiss: string;
  kpiExact: string;
  kpiTotal: string;
  kpiReasoning: string;
  kpiFiles: string;
  kpiFailed: string;
  kpiSteps: string;
  kpiCumInput: string;
  kpiCurrentTag: string;
  kpiAllTasksTag: (n: number) => string;
  queueTitle: string;
  clearHistory: string;
  clearProcesses: string;
  filterAll: string;
  filterAllAgents: string;
  filterRunning: string;
  filterCompleted: string;
  filterFailed: string;
  queueEmpty: string;
  queueEmptySub: string;
  compareBadge: (n: number) => string;
  detailTitle: string;
  batchCompareTitle: string;
  backToSingle: string;
  btnCompareBatch: (n: number) => string;
  btnCancel: string;
  btnHandoff: string;
  btnAttachContext: string;
  btnSendChat: string;
  detailEmpty: string;
  detailsHeader: string;
  detailsExpand: string;
  detailsCollapse: string;
  tabCommands: string;
  tabTools: string;
  tabPerf: string;
  tabTimeline: string;
  tabFiles: string;
  cmdCount: string;
  toolCount: string;
  cacheLabel: string;
  eventCount: string;
  fileCount: string;
  handoffTitle: string;
  handoffTarget: string;
  handoffPerm: string;
  handoffInstruction: string;
  handoffPlaceholder: string;
  handoffSubmit: string;
  btnClose: string;
  btnCancelAction: string;
  labelModel: string;
  labelThinkingEffort: string;
  labelDefault: string;
  labelHostDefault: string;
  labelWorkspace: string;
  labelPerm: string;
  labelComplexity: string;
  labelPrompt: string;
  labelAddDirs: string;
  labelBypassLimit: string;
  dispatchTabSmart: string;
  dispatchTabSingle: string;
  dispatchTabParallel: string;
  dispatchTabBlueprint: string;
  dispatchSubmit: string;
  dispatchSubmitting: string;
  dispatchRunBlueprint: string;
  dispatchPreviewPrefix: string;
  dispatchFixedMode: string;
  dispatchCompMode: string;
  dispatchTargetAgent: string;
  dispatchHighOpt: string;
  dispatchMediumOpt: string;
  dispatchLowOpt: string;
  dispatchBlueprintTopic: string;
  dispatchBlueprintPlaceholder: string;
  resumePlaceholder: (agent: string, sid: string) => string;
  resumeSubmit: string;
  settingsRoutingTitle: string;
  settingsModeComplexity: string;
  settingsModeFixed: string;
  settingsHighTitle: string;
  settingsMediumTitle: string;
  settingsLowTitle: string;
  settingsFixedTitle: string;
  settingsPrimaryAgent: string;
  settingsSecondaryAgent: string;
  settingsSecondaryNone: string;
  settingsDefaultPerm: string;
  settingsGuidanceLabel: string;
  settingsLimitsTitle: string;
  settingsLimitsEnabled: string;
  settingsLimitsDisabled: string;
  settingsLimitsSwitchOn: string;
  settingsLimitsSwitchOff: string;
  settingsLimitPolicy: string;
  settingsLimitsNoConnected: string;
  policyBlock: string;
  policyFallback: string;
  policyWarn: string;
  settingsCodexLimitTitle: string;
  settingsDshLimitTitle: string;
  settingsCodex5hCap: string;
  settingsCodex7dCap: string;
  settingsDshDayCap: string;
  settingsDshMonthCap: string;
  settingsDshMinBal: string;
  settingsCliDayJobsCap: string;
  settingsCliDayTokCap: string;
  settingsCliDayCostCap: string;
  settingsCliMinBal: string;
  settingsCurrentReadout: string;
  settingsSwitchOn: string;
  settingsSwitchOff: string;
  settingsRegisteredAgents: string;
  settingsScanInstalled: string;
  settingsManualRegNote: string;
  statusInstalled: string;
  statusNotInstalled: string;
  statusAlwaysOn: string;
  statusRegistered: string;
  statusUnregistered: string;
  colAgent: string;
  colType: string;
  colInstallStatus: string;
  colRegisterSwitch: string;
  colDefaultModel: string;
  colModelCount: string;
  colLimitStatus: string;
  colStatus: string;
  colComplexity: string;
  colTaskWorkspace: string;
  colModel: string;
  colTotalTok: string;
  colCacheHit: string;
  colDuration: string;
  btnEditPath: string;
  btnSavePath: string;
  pathPlaceholder: string;
  unregisteredSuffix: string;
  typeHost: string;
  typeCli: string;
  convTitle: string;
  convNote: string;
  convRescan: string;
  convClearTab: (n: number) => string;
  convConfirmClear: (n: number) => string;
  convScanning: string;
  convEmpty: string;
  convViewJob: string;
  convDelete: string;
  convDeleting: string;
  searchPlaceholder: string;
  noMatchProcess: string;
  toastSaved: string;
  toastScanned: string;
  toastDispatched: (n: number) => string;
  toastHandoffDone: (name: string) => string;
  toastAttached: string;
  toastSentChat: string;
  toastResumed: string;
  toastCancelled: string;
  toastCleared: string;
  toastDeletedSessions: (n: number, agent: string) => string;
  parallelHint: string;
  parallelNeedTwoHint: string;
}

const ZH: I18nStrings = {
  navOverview: '实时遥测',
  navProcesses: '任务进程',
  navSettings: '设置',
  navConversations: '对话管理',
  headingOverview: '实时遥测总览',
  headingProcesses: '任务进程热图',
  headingSettings: '设置',
  headingConversations: '对话管理',
  statusReady: '就绪',
  statusRunningPrefix: '运行中 · ',
  scopeCurrent: '当前',
  scopeAll: '全部',
  btnNewDispatch: '+ 新建派发',
  btnCloseDispatch: '收起派发',
  btnRefresh: '刷新',
  routeLabel: '路由',
  routeFixedPrefix: '固定默认: ',
  limitOn: '用量限制: 开',
  limitOff: '用量限制: 关',
  limitBadgeShort: '限额开',
  agentStateWorking: '工作中',
  agentStateWorkAssigned: '分配',
  agentStateWorkNative: '自有',
  agentStateWorkBoth: '分配+自有',
  agentStateOnline: '在线',
  agentStateStandby: '待命',
  agentStateOffline: '离线',
  btnStopStandby: '关闭',
  btnStoppingStandby: '关闭中…',
  btnStopStandbyTitle: '关闭该 Agent 的后台隐藏进程',
  toastStoppedBg: (name) => `已关闭 ${name} 后台进程`,
  toastStopBgFailed: (msg) => `关闭后台进程失败：${msg}`,
  quota5h: '5 小时额度',
  quota7d: '7 天额度',
  quotaUsed: '已用',
  quotaRemain: '剩余',
  quotaResetPassed: '窗口已重置',
  quotaResetSuffix: '重置',
  quotaResetUnknown: '重置时间未知',
  quotaNoSnapshot: '暂无本地额度快照',
  dshBalance: '账户余额',
  dshToday: '今日费用',
  dshMonth: '本月费用',
  dshNoUsage: '暂无本地账单记录',
  cliTodayJobs: '今日任务',
  cliTodayTok: '今日 Token',
  cliMonthJobs: '本月任务',
  cliTodayCost: '今日费用',
  agyHostManaged: '宿主直执 · 无外部 CLI 计费',
  agyCompletedJobs: '累计完成',
  kpiCacheHit: '缓存命中率',
  kpiInputTok: '输入 Tokens',
  kpiOutputTok: '输出 Tokens',
  kpiCmdTool: '命令与工具',
  kpiHit: '命中',
  kpiMiss: '未命中',
  kpiExact: '精确',
  kpiTotal: '总计',
  kpiReasoning: '推理',
  kpiFiles: '文件',
  kpiFailed: '失败',
  kpiSteps: '步',
  kpiCumInput: '累计输入',
  kpiCurrentTag: '当前',
  kpiAllTasksTag: (n) => `全部 ${n} 任务`,
  queueTitle: '任务队列',
  clearHistory: '清理历史',
  clearProcesses: '清理进程',
  filterAll: '全部',
  filterAllAgents: '全 Agent',
  filterRunning: '运行中',
  filterCompleted: '已完成',
  filterFailed: '异常',
  queueEmpty: '暂无任务记录',
  queueEmptySub: '在对话中明确调用 Syzygy，或点击“+ 新建派发”',
  compareBadge: (n) => `对比·${n}`,
  detailTitle: '任务详情',
  batchCompareTitle: '并行批次对比',
  backToSingle: '返回单任务',
  btnCompareBatch: (n) => `并排对比 (${n})`,
  btnCancel: '终止',
  btnHandoff: '跨 Agent 接力',
  btnAttachContext: '附到对话',
  btnSendChat: '发回对话',
  detailEmpty: '选择一个任务以查看摘要，并可按需展开命令执行、Token 缓存与事件流细节',
  detailsHeader: '执行细节与遥测',
  detailsExpand: '▸ 点击展开',
  detailsCollapse: '▾ 收起细节',
  tabCommands: 'Shell 命令',
  tabTools: '工具调用',
  tabPerf: '性能与缓存',
  tabTimeline: '事件流',
  tabFiles: '文件改动',
  cmdCount: '命令',
  toolCount: '工具',
  cacheLabel: '缓存',
  eventCount: '事件',
  fileCount: '文件',
  handoffTitle: '跨 Agent 接力（自动打包本任务结论与改动文件）',
  handoffTarget: '接收 Agent',
  handoffPerm: '权限预设',
  handoffInstruction: '接力补充指令（可选）',
  handoffPlaceholder: '例如：请按上游设计结论完成代码落地与单测…',
  handoffSubmit: '立即接力派发',
  btnClose: '关闭',
  btnCancelAction: '取消',
  labelModel: '模型',
  labelThinkingEffort: '思考强度',
  labelDefault: '默认',
  labelHostDefault: '跟随宿主默认',
  labelWorkspace: '工作目录 (cwd)',
  labelPerm: '权限预设',
  labelComplexity: '任务复杂度',
  labelPrompt: '任务指令 (Prompt)',
  labelAddDirs: '附加可写目录 (--add-dir，可选)',
  labelBypassLimit: '本次临时跳过用量限制',
  dispatchTabSmart: '智能路由',
  dispatchTabSingle: '单 Agent',
  dispatchTabParallel: '双 Agent 并行',
  dispatchTabBlueprint: '编排预设',
  dispatchSubmit: '立即派发',
  dispatchSubmitting: '派发中…',
  dispatchRunBlueprint: '运行编排预设',
  dispatchPreviewPrefix: '当前路由预览：',
  dispatchFixedMode: '固定默认模式',
  dispatchCompMode: '复杂度路由',
  dispatchTargetAgent: '目标 Agent',
  dispatchHighOpt: 'HIGH · 深度设计 / 架构思考',
  dispatchMediumOpt: 'MEDIUM · 多文件开发 / 模块重构（折中）',
  dispatchLowOpt: 'LOW · 目标明确的执行 / 编码 / 文档',
  dispatchBlueprintTopic: '编排目标 / 审查对象 / 需求描述',
  dispatchBlueprintPlaceholder: '输入要审查的模块、要设计的架构需求或要排查的问题…',
  resumePlaceholder: (agent, sid) => `基于 ${agent} Session ${sid}… 续聊（复用 Prompt 缓存）…`,
  resumeSubmit: '继续执行',
  settingsRoutingTitle: '调度策略与复杂度分配',
  settingsModeComplexity: '复杂度智能路由 (High / Medium / Low)',
  settingsModeFixed: '固定默认 Agent',
  settingsHighTitle: 'HIGH 复杂度 · 深度设计与思考',
  settingsMediumTitle: 'MEDIUM 复杂度 · 折中平衡',
  settingsLowTitle: 'LOW 复杂度 · 目标明确的执行',
  settingsFixedTitle: '固定默认 Agent',
  settingsPrimaryAgent: '主 Agent',
  settingsSecondaryAgent: '并行 Agent（可选）',
  settingsSecondaryNone: '无（单 Agent）',
  settingsDefaultPerm: '默认权限',
  settingsGuidanceLabel: 'Antigravity 复杂度判定偏好',
  settingsLimitsTitle: '用量限制',
  settingsLimitsEnabled: '已启用',
  settingsLimitsDisabled: '已关闭',
  settingsLimitsSwitchOn: '总开关：开',
  settingsLimitsSwitchOff: '总开关：关',
  settingsLimitPolicy: '超限触发策略',
  settingsLimitsNoConnected: '暂无已连接的外部 Agent。请在下方「Agent 注册与状态」中手动开启已安装的 Agent，连接后此处将自动显示对应限额设置。',
  policyBlock: '硬拦截（直接拒绝调用并报错提示）',
  policyFallback: '自动降级（切换至未超限 Agent）',
  policyWarn: '仅警告放行（标红预警但继续执行）',
  settingsCodexLimitTitle: 'Codex 额度百分比限制',
  settingsDshLimitTitle: 'DeepSeek Harness 费用额度限制',
  settingsCodex5hCap: '5h 主窗口上限 (% · 留空不限)',
  settingsCodex7dCap: '7d 周窗口上限 (% · 留空不限)',
  settingsDshDayCap: '当日费用上限 (留空不限)',
  settingsDshMonthCap: '本月费用上限 (留空不限)',
  settingsDshMinBal: '最低余额保护线 (留空不限)',
  settingsCliDayJobsCap: '当日任务数上限 (留空不限)',
  settingsCliDayTokCap: '当日 Token 上限 (留空不限)',
  settingsCliDayCostCap: '当日费用上限 USD (留空不限)',
  settingsCliMinBal: '最低余额保护线 (留空不限)',
  settingsCurrentReadout: '当前读数：',
  settingsSwitchOn: '开',
  settingsSwitchOff: '关',
  settingsRegisteredAgents: 'Agent 注册与状态',
  settingsScanInstalled: '扫描已安装 Agent',
  settingsManualRegNote: '默认不自动注册外部 Agent；请手动开启已安装的 Agent，或配置自定义 CLI 路径后启用。不支持 Claude Code。',
  statusInstalled: '已安装',
  statusNotInstalled: '未安装',
  statusAlwaysOn: '宿主内置',
  statusRegistered: '已注册',
  statusUnregistered: '未注册',
  colAgent: 'Agent',
  colType: '厂商 / 类型',
  colInstallStatus: '本机检测',
  colRegisterSwitch: '启用注册',
  colDefaultModel: '默认模型',
  colModelCount: '可用模型',
  colLimitStatus: '限额状态',
  colStatus: '状态',
  colComplexity: '复杂度',
  colTaskWorkspace: '任务与工作区',
  colModel: '模型',
  colTotalTok: '总 Token',
  colCacheHit: '缓存命中',
  colDuration: '耗时',
  btnEditPath: '路径',
  btnSavePath: '保存',
  pathPlaceholder: '自定义 CLI 路径（留空自动检测）',
  unregisteredSuffix: '（未注册）',
  typeHost: '宿主内置',
  typeCli: '本地 CLI',
  convTitle: '对话管理',
  convNote: '统一管理未出现 codex_exec 隐藏线程及 DSH 桌面端的 headless 会话',
  convRescan: '重新扫描',
  convClearTab: (n) => `清空当前标签 (${n})`,
  convConfirmClear: (n) => `确认清空 (${n})`,
  convScanning: '正在扫描本地隐藏线程与 Headless 会话…',
  convEmpty: '当前筛选下没有可清理的本地会话',
  convViewJob: '查看任务',
  convDelete: '删除',
  convDeleting: '删除中…',
  searchPlaceholder: '按标题 / 工作区 / 模型筛选…',
  noMatchProcess: '没有匹配筛选条件的任务进程',
  toastSaved: '设置已保存',
  toastScanned: '已完成本机已安装 Agent 扫描',
  toastDispatched: (n) => `已派发 ${n} 项任务`,
  toastHandoffDone: (name) => `已接力至 ${name}`,
  toastAttached: '已附到下次对话上下文',
  toastSentChat: '已将摘要发送到对话',
  toastResumed: '已续聊并复用当前 Session 缓存',
  toastCancelled: '已发送终止信号',
  toastCleared: '已清理历史进程',
  toastDeletedSessions: (n, agent) => `已删除 ${n} 条 ${agent} 本地会话`,
  parallelHint: '最多支持双 Agent 并行，推荐只读或隔离',
  parallelNeedTwoHint: '可在下方两个框中选择 1~2 个已注册 Agent',
};

const EN: I18nStrings = {
  navOverview: 'Telemetry',
  navProcesses: 'Processes',
  navSettings: 'Settings',
  navConversations: 'Conversations',
  headingOverview: 'Live Telemetry Overview',
  headingProcesses: 'Task Processes Heatmap',
  headingSettings: 'Settings',
  headingConversations: 'Conversations',
  statusReady: 'Ready',
  statusRunningPrefix: 'Running · ',
  scopeCurrent: 'Current',
  scopeAll: 'All',
  btnNewDispatch: '+ Dispatch',
  btnCloseDispatch: 'Close Dispatch',
  btnRefresh: 'Refresh',
  routeLabel: 'Route',
  routeFixedPrefix: 'Fixed: ',
  limitOn: 'Limits: ON',
  limitOff: 'Limits: OFF',
  limitBadgeShort: 'Limits ON',
  agentStateWorking: 'Working',
  agentStateWorkAssigned: 'Assigned',
  agentStateWorkNative: 'Native',
  agentStateWorkBoth: 'Mixed',
  agentStateOnline: 'Online',
  agentStateStandby: 'Standby',
  agentStateOffline: 'Offline',
  btnStopStandby: 'Stop',
  btnStoppingStandby: 'Stopping…',
  btnStopStandbyTitle: 'Terminate hidden background process for this agent',
  toastStoppedBg: (name) => `Stopped ${name} background process`,
  toastStopBgFailed: (msg) => `Failed to stop background process: ${msg}`,
  quota5h: '5h Window',
  quota7d: '7d Window',
  quotaUsed: 'Used',
  quotaRemain: 'Left',
  quotaResetPassed: 'Window reset',
  quotaResetSuffix: 'reset',
  quotaResetUnknown: 'Reset unknown',
  quotaNoSnapshot: 'No local quota snapshot yet',
  dshBalance: 'Balance',
  dshToday: 'Today',
  dshMonth: 'This Month',
  dshNoUsage: 'No local usage ledger yet',
  cliTodayJobs: 'Today Jobs',
  cliTodayTok: 'Today Tokens',
  cliMonthJobs: 'Month Jobs',
  cliTodayCost: 'Today Cost',
  agyHostManaged: 'Host Built-in · No external CLI billing',
  agyCompletedJobs: 'Completed',
  kpiCacheHit: 'Cache Hit Rate',
  kpiInputTok: 'Input Tokens',
  kpiOutputTok: 'Output Tokens',
  kpiCmdTool: 'Commands & Tools',
  kpiHit: 'Hit',
  kpiMiss: 'Miss',
  kpiExact: 'Exact',
  kpiTotal: 'Total',
  kpiReasoning: 'Reasoning',
  kpiFiles: 'Files',
  kpiFailed: 'Failed',
  kpiSteps: 'steps',
  kpiCumInput: 'Total Input',
  kpiCurrentTag: 'Current',
  kpiAllTasksTag: (n) => `All ${n} Jobs`,
  queueTitle: 'Job Queue',
  clearHistory: 'Clear History',
  clearProcesses: 'Clear Processes',
  filterAll: 'All',
  filterAllAgents: 'All Agents',
  filterRunning: 'Running',
  filterCompleted: 'Completed',
  filterFailed: 'Failed',
  queueEmpty: 'No jobs recorded yet',
  queueEmptySub: 'Invoke Syzygy in chat or click "+ Dispatch"',
  compareBadge: (n) => `Compare · ${n}`,
  detailTitle: 'Job Details',
  batchCompareTitle: 'Parallel Batch Compare',
  backToSingle: 'Back to Job',
  btnCompareBatch: (n) => `Compare (${n})`,
  btnCancel: 'Stop',
  btnHandoff: 'Handoff',
  btnAttachContext: 'Attach Context',
  btnSendChat: 'Send to Chat',
  detailEmpty: 'Select a job to view its summary and expand commands, token cache, and timeline on demand',
  detailsHeader: 'Execution Details & Telemetry',
  detailsExpand: '▸ Expand',
  detailsCollapse: '▾ Collapse',
  tabCommands: 'Shell Commands',
  tabTools: 'Tool Calls',
  tabPerf: 'Perf & Cache',
  tabTimeline: 'Timeline',
  tabFiles: 'File Changes',
  cmdCount: 'Cmds',
  toolCount: 'Tools',
  cacheLabel: 'Cache',
  eventCount: 'Events',
  fileCount: 'Files',
  handoffTitle: 'Cross-Agent Handoff (bundles summary & changed files)',
  handoffTarget: 'Target Agent',
  handoffPerm: 'Permission',
  handoffInstruction: 'Follow-up Instruction (optional)',
  handoffPlaceholder: 'e.g. Implement the design and add unit tests…',
  handoffSubmit: 'Handoff Now',
  btnClose: 'Close',
  btnCancelAction: 'Cancel',
  labelModel: 'Model',
  labelThinkingEffort: 'Thinking Effort',
  labelDefault: 'Default',
  labelHostDefault: 'Host Default',
  labelWorkspace: 'Working Directory (cwd)',
  labelPerm: 'Permission',
  labelComplexity: 'Complexity',
  labelPrompt: 'Prompt',
  labelAddDirs: 'Extra Writable Dirs (--add-dir, optional)',
  labelBypassLimit: 'Bypass usage limits for this run',
  dispatchTabSmart: 'Smart Route',
  dispatchTabSingle: 'Single Agent',
  dispatchTabParallel: 'Dual Parallel',
  dispatchTabBlueprint: 'Blueprints',
  dispatchSubmit: 'Dispatch Now',
  dispatchSubmitting: 'Dispatching…',
  dispatchRunBlueprint: 'Run Blueprint',
  dispatchPreviewPrefix: 'Route Preview: ',
  dispatchFixedMode: 'Fixed Default Mode',
  dispatchCompMode: 'Complexity Routing',
  dispatchTargetAgent: 'Target Agent',
  dispatchHighOpt: 'HIGH · Deep design / architecture',
  dispatchMediumOpt: 'MEDIUM · Multi-file features / refactors',
  dispatchLowOpt: 'LOW · Clear-target execution / coding / docs',
  dispatchBlueprintTopic: 'Target / Scope / Requirement',
  dispatchBlueprintPlaceholder: 'Describe the module to review, architecture to design, or issue to investigate…',
  resumePlaceholder: (agent, sid) => `Continue ${agent} session ${sid}… (reuses prompt cache)`,
  resumeSubmit: 'Resume',
  settingsRoutingTitle: 'Routing & Complexity Allocation',
  settingsModeComplexity: 'Complexity Routing (High / Medium / Low)',
  settingsModeFixed: 'Fixed Default Agent',
  settingsHighTitle: 'HIGH Complexity · Deep Design & Thinking',
  settingsMediumTitle: 'MEDIUM Complexity · Balanced',
  settingsLowTitle: 'LOW Complexity · Clear-Target Execution',
  settingsFixedTitle: 'Fixed Default Agent',
  settingsPrimaryAgent: 'Primary Agent',
  settingsSecondaryAgent: 'Parallel Agent (Optional)',
  settingsSecondaryNone: 'None (Single Agent)',
  settingsDefaultPerm: 'Default Permission',
  settingsGuidanceLabel: 'Antigravity Complexity Classification Guidance',
  settingsLimitsTitle: 'Usage Limits',
  settingsLimitsEnabled: 'Enabled',
  settingsLimitsDisabled: 'Disabled',
  settingsLimitsSwitchOn: 'Master: ON',
  settingsLimitsSwitchOff: 'Master: OFF',
  settingsLimitPolicy: 'On Limit Exceeded',
  settingsLimitsNoConnected: 'No connected external agents yet. Manually enable installed agents in "Agent Registration & Status" below to configure their usage limits here.',
  policyBlock: 'Hard Block (reject dispatch with error)',
  policyFallback: 'Auto Fallback (switch to available agent)',
  policyWarn: 'Warn Only (allow with warning)',
  settingsCodexLimitTitle: 'Codex Quota Percentage Limits',
  settingsDshLimitTitle: 'DeepSeek Harness Budget Limits',
  settingsCodex5hCap: '5h Window Cap (% · empty = off)',
  settingsCodex7dCap: '7d Window Cap (% · empty = off)',
  settingsDshDayCap: 'Daily Cost Cap (empty = off)',
  settingsDshMonthCap: 'Monthly Cost Cap (empty = off)',
  settingsDshMinBal: 'Min Balance Floor (empty = off)',
  settingsCliDayJobsCap: 'Daily Jobs Cap (empty = off)',
  settingsCliDayTokCap: 'Daily Token Cap (empty = off)',
  settingsCliDayCostCap: 'Daily Cost Cap USD (empty = off)',
  settingsCliMinBal: 'Min Balance Floor (empty = off)',
  settingsCurrentReadout: 'Current: ',
  settingsSwitchOn: 'ON',
  settingsSwitchOff: 'OFF',
  settingsRegisteredAgents: 'Agent Registration & Status',
  settingsScanInstalled: 'Scan Installed',
  settingsManualRegNote: 'External agents are not auto-registered. Manually toggle installed agents ON, or set a custom CLI path to enable. Claude Code is not supported.',
  statusInstalled: 'Installed',
  statusNotInstalled: 'Not Installed',
  statusAlwaysOn: 'Built-in',
  statusRegistered: 'Registered',
  statusUnregistered: 'Off',
  colAgent: 'Agent',
  colType: 'Vendor / Type',
  colInstallStatus: 'Local Install',
  colRegisterSwitch: 'Enable',
  colDefaultModel: 'Default Model',
  colModelCount: 'Models',
  colLimitStatus: 'Limit Status',
  colStatus: 'Status',
  colComplexity: 'Complexity',
  colTaskWorkspace: 'Task & Workspace',
  colModel: 'Model',
  colTotalTok: 'Total Tokens',
  colCacheHit: 'Cache Hit',
  colDuration: 'Duration',
  btnEditPath: 'Path',
  btnSavePath: 'Save',
  pathPlaceholder: 'Custom CLI path (blank = auto)',
  unregisteredSuffix: ' (Unregistered)',
  typeHost: 'Host Built-in',
  typeCli: 'Local CLI',
  convTitle: 'Conversations',
  convNote: 'Manage hidden codex_exec threads and DSH headless sessions',
  convRescan: 'Rescan',
  convClearTab: (n) => `Clear Tab (${n})`,
  convConfirmClear: (n) => `Confirm Clear (${n})`,
  convScanning: 'Scanning local hidden threads and headless sessions…',
  convEmpty: 'No local sessions found for this filter',
  convViewJob: 'Inspect',
  convDelete: 'Delete',
  convDeleting: 'Deleting…',
  searchPlaceholder: 'Filter by title / workspace / model…',
  noMatchProcess: 'No processes match the current filter',
  toastSaved: 'Settings saved',
  toastScanned: 'Scanned installed local agents',
  toastDispatched: (n) => `Dispatched ${n} job(s)`,
  toastHandoffDone: (name) => `Handed off to ${name}`,
  toastAttached: 'Attached to next chat message context',
  toastSentChat: 'Summary sent to chat',
  toastResumed: 'Session resumed with prompt cache',
  toastCancelled: 'Termination signal sent',
  toastCleared: 'Finished processes cleared',
  toastDeletedSessions: (n, agent) => `Deleted ${n} ${agent} local session(s)`,
  parallelHint: 'Up to 2 parallel agents; read-only or isolated recommended',
  parallelNeedTwoHint: 'Pick 1–2 registered agents in the two slots below',
};

export function getStrings(lang: UiLanguage): I18nStrings {
  return lang === 'en' ? EN : ZH;
}
