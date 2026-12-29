<div align="center">
  <img src="./assets/logo.svg" alt="Syzygy for Antigravity Logo" width="112" height="112" />
  <h1>Syzygy for Antigravity</h1>
  <p><strong>专为 Google Antigravity 打造的多 Agent 编排、High/Medium/Low 复杂度路由、手动 Agent 注册、用量限制与实时遥测插件</strong></p>
  <p>
    <a href="./README.md">English</a> ·
    <a href="#支持的-agent">12 款 Agent</a> ·
    <a href="#界面预览">界面预览</a> ·
    <a href="#核心特性">核心特性</a> ·
    <a href="#安装指南">安装指南</a> ·
    <a href="#对话使用示例">使用示例</a> ·
    <a href="./CONTRIBUTING.md">扩展新 Agent</a>
  </p>
  <p>
    <a href="https://github.com/JiuQiong/Syzygy-for-Antigravity/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/JiuQiong/Syzygy-for-Antigravity/actions/workflows/ci.yml/badge.svg" /></a>
    <img alt="Version: 2.2.0" src="https://img.shields.io/badge/Version-2.2.0-22d3ee.svg" />
    <img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-34d399.svg" />
    <img alt="Node >= 22.5" src="https://img.shields.io/badge/Node-%E2%89%A522.5-34d399.svg" />
    <img alt="MCP App SEP-1865" src="https://img.shields.io/badge/MCP%20App-SEP--1865-a78bfa.svg" />
    <img alt="Google Antigravity 插件" src="https://img.shields.io/badge/Plugin-Google%20Antigravity-fbbf24.svg" />
  </p>
</div>

---

在天文学中，**Syzygy（朔望 / 连珠）** 指多个天体在引力轴线上共线对齐。**Syzygy for Antigravity** 是一款面向 **Google Antigravity** 的原生插件，在同一个可扩展编排中枢内适配 **12 款编程 Agent**——**Antigravity**、**OpenAI Codex CLI**、**DeepSeek Harness（`dsh`）**、**OpenCode**、**Grok Build**、**Muse Code**、**ZCode**、**Kimi Work**、**Qoder**、**Hermes**、**Cursor CLI** 与 **MiniMax Code**，并配备原生 **Argus 风格 MCP App 遥测面板**。

> **无需外部 Web 服务、无需 CDP 注入、零 LLM 轮询 Token 消耗。** 基于 `@modelcontextprotocol/ext-apps`（SEP-1865）直接渲染在 Antigravity 侧边栏与全局导航中。

---

## 支持的 Agent

Syzygy v2.0 内置 **12 款 Agent 适配器**。**默认不自动注册任何外部 CLI Agent**，你可以在设置页扫描本机已安装工具，按需手动开启注册（也支持为任意 Agent 指定自定义 CLI 路径）。

| Agent | 标识 (`id`) | CLI / 运行时 | 监控与限额能力 |
| :--- | :--- | :--- | :--- |
| **Antigravity** | `antigravity` | 宿主内置（常驻启用） | 宿主任务时间线追踪（`syzygy_host_task`） |
| **Codex** | `codex` | `codex`（`CODEX_BIN`） | 原生 5h/7d 配额百分比、隐藏线程清理、Git Worktree |
| **DeepSeek Harness** | `dsh` | `dsh`（`DSH_BIN`） | 桌面端账本 / 直连 DeepSeek `/user/balance` 余额接口 + 纯 CLI 会话费用估算 |
| **OpenCode** | `opencode` | `opencode`（`OPENCODE_BIN`） | 自动读取 `auth.json` 查询 OpenRouter / DeepSeek / Moonshot 余额 + 日限额与余额底线 |
| **Grok Build** | `grok-build` | `grok-build` / `grok`（`GROK_BUILD_BIN`） | xAI Management 预付余额接口 + 日限额与余额底线 |
| **Muse Code** | `muse-code` | `muse-code` / `muse`（`MUSE_CODE_BIN`） | JSONL 事件流 + 本地配额缓存 + 日限额 |
| **ZCode** | `zocode` | `zcode` / `zocode`（`ZOCODE_BIN`） | 智谱 BigModel / Z.ai Coding Plan 5h/7d 配额接口 + 日限额 |
| **Kimi Work** | `kimi-work` | `kimi-work` / `kimi` / `kimi-cli`（`KIMI_WORK_BIN`） | Moonshot `/v1/users/me/balance` 余额接口（读取 `config.toml`）+ 日限额与余额底线 |
| **Qoder** | `qoder` | `qoder` / `qodercli`（`QODER_BIN`） | 流式 JSON 遥测 + 本地配额缓存 + 日限额 |
| **Hermes** | `hermes` | `hermes`（`HERMES_BIN`） | 读取 `~/.hermes/.env` 查询 OpenRouter / DeepSeek / Moonshot / xAI 余额 + Worktree |
| **Cursor** | `cursor` | `cursor-agent` / `agent`（`CURSOR_AGENT_BIN`） | Cursor Team `/teams/spend` 账单接口（`CURSOR_ADMIN_API_KEY`）+ 日限额与余额底线 |
| **MiniMax Code** | `minimax-code` | `mcode` / `minimax-code`（`MINIMAX_CODE_BIN`） | MiniMax `coding_plan/remains` 5h 套餐配额接口 + 日限额 |

> **说明**：本插件不支持 Claude Code。

---

## 界面预览

### 实时遥测总览 & Agent 活动状态与配额卡片
![Syzygy 实时遥测总览](./docs/images/telemetry-overview.png)

### 设置：调度策略与复杂度分配 & 用量限制
![Syzygy 设置页](./docs/images/settings-routing-limits.png)

### 多 Agent 任务进程热图
![Syzygy 任务进程热图](./docs/images/processes-heatmap.png)

---

## 核心特性

- **12 款 Agent 可扩展内核 + 手动注册管控**
  - 启动时默认仅激活内置宿主 **Antigravity**，**不自动注册任何外部 Agent**。
  - 在 **设置 → Agent 注册与状态** 中内置毫秒级零子进程本机扫描，支持设置自定义 CLI 路径并手动开关注册，修改即时生效且持久化保存。
  - Antigravity 既可做主控编排，也可直接承担任务（`syzygy_host_task`），与任意外部 Agent 混合协同。
- **High / Medium / Low 三档复杂度路由 & 双框并行分配**
  - 支持 **复杂度智能路由（`HIGH` 深度设计 / `MEDIUM` 折中平衡 / `LOW` 明确执行）** 与 **固定默认 Agent** 两种模式；设置面板会根据当前所选模式**智能显隐**对应配置区。
  - 每个路由档位均采用 **双下拉框分配（主 Agent + 可选并行 Agent）**：第二个框选「无（单 Agent）」即为单 Agent 执行，选择第二个不同 Agent 即为**双 Agent 并行**（硬性限定最多双 Agent 并行，不做三 Agent）。
  - 首次启动默认全路由至 `Antigravity`；UI 每次修改自动持久化到 `${PLUGIN_DATA}/settings.json`。
  - 根据两个框中选中的 1~2 个 Agent 动态展示 **模型** 与 **思考强度** 选择器（Codex 透传 `-c model_reasoning_effort=...`，不支持思考强度的模型自动显示 `--`）。
- **多 Agent 用量限制（默认关闭，仅显示已连接 Agent）**
  - 总开关 + 各 Agent 独立开关（默认均为关闭）。
  - **设置 → 用量限制** 仅展示**已手动注册且本机已连接**的外部 Agent 卡片：
    - **Codex**：原生 5h / 7d 窗口百分比上限（自动识别重置窗口）。
    - **DeepSeek Harness**：原生当日费用、本月费用上限与账户最低余额保护线（读取 `~/.dsh/dsh-usage/`）。
    - **其余 9 款 CLI Agent**：本地遥测汇总的当日任务数上限、当日 Token 上限与当日费用上限（USD）。
  - 支持三种超限策略：**硬拦截（`block`）**、**自动降级（`fallback`）**、**仅警告（`warn`）**。
- **Argus 风格原生双语面板（简体中文 / English）**
  - **Agent 活动状态与用量卡片**：动态呈现所有已注册 Agent 的四级实时状态（`离线 / 待命 / 在线 / 工作中`），在 `待命`（隐藏后台）旁提供专属一键关闭按钮，并以 `分配 / 自有 / 分配+自有` 后缀区分 Syzygy 派发任务与 Agent 自有任务。
  - **4 通道 KPI 遥测卡**：内嵌实时 SVG Sparkline（缓存命中率、输入 Token、输出 Token、命令与工具），支持按 Agent 维度切换统计范围。
  - **执行细节默认折叠**：默认聚焦任务摘要与最终结论，点击按需展开 Shell 命令、工具调用、步级 Token/缓存曲线、事件流与文件改动。
  - **跨 Agent 接力（Cross-Agent Handoff）**：一键打包任意任务的结论与改动文件转交给任意已注册 Agent（支持指定模型与思考强度）。
  - **并行批次并排对比 & 4 套内置编排预设**：内置双审模式、三星协同、双方案盲测、折中联调（Medium Sprint）。
  - **一键回传对话上下文**：支持将任务结论附到下次对话上下文（`updateModelContext`）或直接发回对话（`sendMessage`）。
  - **统一对话管理**：统一管理未出现 `codex_exec` 隐藏线程及 DSH 桌面端的 `headless` 会话。
  - **严格显式触发 + `PreToolUse` Hook**：不主动擅自调用外部 Agent，同时拦截终端裸跑 `codex exec` 与 `dsh --profile headless`。

---

## 环境要求

- **Google Antigravity**（支持插件与 MCP App）
- **Node.js ≥ 22.5.0**（Codex 隐藏线程清理依赖内置 `node:sqlite`）
- *（按需安装你准备手动注册使用的外部 Agent CLI）*

> **平台支持**：已在 **Windows** 上完成深度验证；**macOS / Linux** 已内置标准 `PATH` 探测与 `SIGTERM` 进程管理，欢迎社区测试与 PR！

---

## 安装指南

### Windows (PowerShell)

```powershell
git clone https://github.com/JiuQiong/Syzygy-for-Antigravity.git "$env:USERPROFILE\.gemini\config\plugins\syzygy"
cd "$env:USERPROFILE\.gemini\config\plugins\syzygy"
npm install
npm run build
```

### macOS / Linux

```bash
git clone https://github.com/JiuQiong/Syzygy-for-Antigravity.git ~/.gemini/config/plugins/syzygy
cd ~/.gemini/config/plugins/syzygy
npm install
npm run build
```

完成后重启 Antigravity（或刷新插件 / MCP Servers），打开 **Syzygy → 设置 → Agent 注册与状态**，点击 **扫描已安装 Agent** 后手动开启你要使用的本地 Agent 即可！

### 可选环境变量

| 环境变量 | 说明 |
| :--- | :--- |
| `CODEX_BIN` / `CODEX_HOME` | 覆盖 `codex` 可执行文件路径或 Codex 数据目录（`~/.codex`） |
| `DSH_BIN` / `DSH_HOME` | 覆盖 `dsh` 可执行文件路径或 DSH 数据目录（`~/.dsh`） |
| `OPENCODE_BIN` / `GROK_BUILD_BIN` / `MUSE_CODE_BIN` / `ZOCODE_BIN` / `KIMI_WORK_BIN` / `QODER_BIN` / `HERMES_BIN` / `CURSOR_AGENT_BIN` / `MINIMAX_CODE_BIN` | 各 CLI 适配器的路径覆盖（也可直接在设置页点击「路径」配置） |
| `SYZYGY_UI_HTML` | 开发期覆盖 `ui.html` 路径，实现热刷新 |

---

## 对话使用示例

Syzygy 严格遵循**显式触发原则**（`rules/AGENTS.md`）：平时正常对话不打扰，仅在你明确提及 Syzygy / 已注册 Agent / 多 Agent 路由时启用调度。

- **打开监控面板与注册管理**：
  > “打开 Syzygy 监控面板”
- **按三档复杂度路由并行执行**（Antigravity 读取你在设置页保存的 High / Medium / Low 分配）：
  > “使用 Syzygy 按复杂度分配：高复杂度设计缓存架构，中等复杂度重构鉴权中间件，低复杂度同步补齐 `utils.ts` 单测。”
- **指定单个外部 Agent**：
  > “用 Syzygy 让 OpenCode 对 `src/auth/` 做一次只读安全审查。”
- **双 Agent 并行盲审对比**：
  > “用 Syzygy 同时让 Codex 和 Cursor 审查这次重构，并打开并排对比视图。”
- **临时越过限额护栏**：
  > “用 Syzygy 派发给 Codex，本次临时跳过用量限制。”

---

## 架构概览

```mermaid
flowchart LR
  User["用户 / Antigravity 对话"] --> Rules["rules/AGENTS.md + PreToolUse Hook"]
  Rules --> MCP["syzygy_hub MCP Server (dist/server.mjs)"]
  MCP <--> UI["Argus MCP App 面板 (dist/ui.html)"]
  MCP --> Router["SyzygyRouter (High/Medium/Low + 双框并行 + 限额)"]
  Router --> Settings["settings.json + jobs.json"]
  Router --> Registry["AdapterRegistry (手动注册管理)"]
  Registry --> AGY["AntigravityAdapter (宿主内置)"]
  Registry --> Codex["CodexAdapter (原生配额与线程)"]
  Registry --> DSH["DshAdapter (原生账本与会话)"]
  Registry --> Generic["GenericCliAdapter (9 款 CLI 适配)"]
```

---

## 常见问题（FAQ）

- **为什么首次打开时外部 Agent 都是未注册状态？**
  v2.0 起默认不自动注册任何外部 Agent。请前往 **设置 → Agent 注册与状态** 点击「扫描已安装 Agent」，再手动开启你要启用的本地 Agent。
- **为什么需要 Node.js ≥ 22.5？**
  Codex 隐藏线程清理直接调用 Node 内置的 `node:sqlite` 读取 `~/.codex/state_5.sqlite`，无需安装任何原生 C++ 依赖。
- **本机已安装某个 CLI 但未能自动检测到怎么办？**
  在 **设置 → Agent 注册与状态** 中点击该 Agent 旁的「路径」按钮填入可执行文件完整路径并保存，即可立即识别并启用。
- **拉取新版本并重新 `npm run build` 后如何生效？**
  仅改 UI（`dist/ui.html`）重开 Syzygy 侧栏即刻生效；改动服务端（`dist/server.mjs`）需刷新 `syzygy_hub` MCP 服务或重启 Antigravity。

---

## 致谢

本项目与 [Google Antigravity](https://antigravity.google) 及 Gemini 协同设计与构建。

---

## 开源协议

[MIT](./LICENSE) © 2026 JiuQiong
