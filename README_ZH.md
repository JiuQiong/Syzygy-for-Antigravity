<div align="center">
  <img src="./assets/logo.svg" alt="Syzygy for Antigravity Logo" width="112" height="112" />
  <h1>Syzygy for Antigravity</h1>
  <p><strong>专为 Google Antigravity 打造的多 Agent 编排、High/Low 复杂度路由、用量限制与实时遥测插件</strong></p>
  <p>
    <a href="./README.md">English</a> ·
    <a href="#界面预览">界面预览</a> ·
    <a href="#核心特性">核心特性</a> ·
    <a href="#安装指南">安装指南</a> ·
    <a href="#对话使用示例">使用示例</a> ·
    <a href="./CONTRIBUTING.md">扩展新 Agent</a>
  </p>
  <p>
    <a href="https://github.com/JiuQiong/syzygy/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/JiuQiong/syzygy/actions/workflows/ci.yml/badge.svg" /></a>
    <img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-22d3ee.svg" />
    <img alt="Node >= 22.5" src="https://img.shields.io/badge/Node-%E2%89%A522.5-34d399.svg" />
    <img alt="MCP App SEP-1865" src="https://img.shields.io/badge/MCP%20App-SEP--1865-a78bfa.svg" />
    <img alt="Google Antigravity 插件" src="https://img.shields.io/badge/Plugin-Google%20Antigravity-fbbf24.svg" />
  </p>
</div>

---

在天文学中，**Syzygy（朔望 / 三星连珠）** 指三个天体在引力轴线上共线对齐。**Syzygy for Antigravity** 是一款面向 **Google Antigravity** 的原生插件，在同一个可扩展编排中枢内整合 **Antigravity**、**OpenAI Codex CLI** 与 **DeepSeek Harness（`dsh`）**，并配备原生 **Argus 风格 MCP App 遥测面板**。

> **无需外部 Web 服务、无需 CDP 注入、零 LLM 轮询 Token 消耗。** 基于 `@modelcontextprotocol/ext-apps`（SEP-1865）直接渲染在 Antigravity 侧边栏与全局导航中。

---

## 界面预览

### 实时遥测总览 & Agent 活动状态与配额卡片
![Syzygy 实时遥测总览](./docs/images/telemetry-overview.png)

### 设置：调度策略与复杂度分配（High / Low）& 用量限制
![Syzygy 设置页](./docs/images/settings-routing-limits.png)

### 多 Agent 任务进程热图
![Syzygy 任务进程热图](./docs/images/processes-heatmap.png)

---

## 核心特性

- **三方协同与可扩展 Adapter 架构**
  - 支持单独调用 **Antigravity**、**Codex** 或 **DeepSeek Harness**，也支持多 Agent 并行派发与分组批次管理。
  - Antigravity 既可做主控编排，也可直接承担任务（`syzygy_host_task`），支持主控与外部 CLI 混合并行施工。
- **High / Low 复杂度智能路由与设置持久化**
  - 支持在 **复杂度智能路由（HIGH 深度设计思考 / LOW 明确目标执行）** 与 **固定默认 Agent** 之间随时切换。
  - 首次启动默认全路由至 `Antigravity`；UI 中的每次改动都会即时保存至 `${PLUGIN_DATA}/settings.json`，下次启动自动生效。
  - 根据选中的 Agent 动态呈现 **模型** 与 **思考强度** 选择器（Codex 自动透传 `-c model_reasoning_effort=...`，不支持思考强度的模型自动显示 `--`）。
- **用量限制（默认关闭，随时开关）**
  - 总开关 + 各 Agent 独立开关（默认均为关闭）。
  - **Codex**：支持 5 小时主窗口与 7 天周窗口已用百分比上限（自动识别重置窗口）。
  - **DeepSeek Harness**：支持当日费用上限、本月费用上限与账户最低余额保护线（直接读取 `~/.dsh/dsh-usage/`）。
  - 支持三种超限策略：**硬拦截（`block`）**、**自动降级（`fallback`）**、**仅警告（`warn`）**。
- **Argus 风格原生双语面板（简体中文 / English）**
  - **Agent 活动状态与用量卡片**：展示每个 Agent 的 `工作中 / 已激活 / 待命` 状态、Codex 5h/7d 额度进度条与重置倒计时、DSH 余额及当日/本月费用。
  - **4 通道 KPI 遥测卡**：内嵌实时 SVG Sparkline（缓存命中率、输入 Token、输出 Token、命令与工具），支持按当前 / 全部 / Codex / DSH 维度切换。
  - **执行细节默认折叠**：默认聚焦任务摘要与最终结论，点击按需展开 Shell 命令、工具调用、步级 Token/缓存曲线、事件流与文件改动。
  - **跨 Agent 接力（Cross-Agent Handoff）**：一键打包任意任务的结论与改动文件转交给其他 Agent（支持指定模型与思考强度，也支持直接转回 Antigravity 对话）。
  - **并行批次并排对比 & 4 套内置编排预设**：内置双审模式、三星协同、双方案盲测、Worktree 隔离施工。
  - **一键回传对话上下文**：支持将任务结论附到下次对话上下文（`updateModelContext`）或直接发回对话（`sendMessage`）。
  - **统一对话管理**：统一管理未出现 `codex_exec` 隐藏线程及 DSH 桌面端的 `headless` 会话。
  - **严格显式触发 + `PreToolUse` Hook**：不主动擅自调用外部 Agent，同时拦截终端裸跑 `codex exec` 与 `dsh --profile headless`。

---

## 环境要求

- **Google Antigravity**（支持插件与 MCP App）
- **Node.js ≥ 22.5.0**（Codex 隐藏线程清理依赖内置 `node:sqlite`）
- *（按需安装你使用的外部 CLI）*：
  - **OpenAI Codex CLI**（`codex` 在 PATH 中，或配置 `CODEX_BIN`）
  - **DeepSeek Harness**（`dsh` 在 PATH / 桌面版安装，或配置 `DSH_BIN`）

> **平台支持**：已在 **Windows** 上完成深度验证；**macOS / Linux** 已内置标准 PATH 探测与 `SIGTERM` 进程管理，欢迎社区测试与 PR！
>
> **说明**：本插件不支持 Claude Code。

---

## 安装指南

### Windows (PowerShell)

```powershell
git clone https://github.com/JiuQiong/syzygy.git "$env:USERPROFILE\.gemini\config\plugins\syzygy"
cd "$env:USERPROFILE\.gemini\config\plugins\syzygy"
npm install
npm run build
```

### macOS / Linux

```bash
git clone https://github.com/JiuQiong/syzygy.git ~/.gemini/config/plugins/syzygy
cd ~/.gemini/config/plugins/syzygy
npm install
npm run build
```

完成后重启 Antigravity（或刷新插件 / MCP Servers），即可在侧边栏打开 **Syzygy**！

### 可选环境变量

| 环境变量 | 说明 |
| :--- | :--- |
| `CODEX_BIN` | 手动指定 `codex` 可执行文件路径（默认自动探测） |
| `CODEX_HOME` | 自定义 Codex 数据目录（默认 `~/.codex`） |
| `DSH_BIN` | 手动指定 `dsh` / `dsh.cmd` 路径（默认自动探测） |
| `DSH_HOME` | 自定义 DeepSeek Harness 数据目录（默认 `~/.dsh`） |
| `SYZYGY_UI_HTML` | 开发期覆盖 `ui.html` 路径，实现热刷新 |

---

## 对话使用示例

Syzygy 严格遵循**显式触发原则**（`rules/AGENTS.md`）：平时正常对话不打扰，仅在你明确提及 Syzygy / Codex / DSH / 多 Agent 路由时启用调度。

- **打开监控面板**：
  > “打开 Syzygy 监控面板”
- **按复杂度路由并行执行**（Antigravity 会读取你在设置页保存的 High / Low 分配）：
  > “使用 Syzygy 按复杂度分配：高复杂度设计缓存层架构，低复杂度同步补齐 `utils.ts` 的单元测试。”
- **指定单个 Agent**：
  > “用 Syzygy 让 Codex 对 `src/auth/` 做一次只读安全审查。”
- **双 Agent 并行盲审对比**：
  > “用 Syzygy 同时让 Codex 和 DSH 审查这次重构，并打开并排对比视图。”
- **临时越过限额护栏**：
  > “用 Syzygy 派发给 Codex，本次临时跳过用量限制。”

---

## 架构概览

```mermaid
flowchart LR
  User["用户 / Antigravity 对话"] --> Rules["rules/AGENTS.md + PreToolUse Hook"]
  Rules --> MCP["syzygy_hub MCP Server (dist/server.mjs)"]
  MCP <--> UI["Argus MCP App 面板 (dist/ui.html)"]
  MCP --> Router["SyzygyRouter (High/Low 路由 + 用量限制)"]
  Router --> Settings["settings.json + jobs.json"]
  Router --> AGY["AntigravityAdapter (宿主内置)"]
  Router --> Codex["CodexAdapter (codex exec --json)"]
  Router --> DSH["DshAdapter (dsh --profile headless --json)"]
  Router -.-> Future["可扩展适配器 (Gemini CLI / OpenCode / ...)"]
```

---

## 常见问题（FAQ）

- **为什么需要 Node.js ≥ 22.5？**
  Codex 隐藏线程清理直接调用 Node 内置的 `node:sqlite` 读取 `~/.codex/state_5.sqlite`，无需安装任何原生 C++ 依赖。
- **找不到本地 `codex` 或 `dsh` 可执行文件怎么办？**
  设置环境变量 `CODEX_BIN` 或 `DSH_BIN` 指向可执行文件路径，随后在 Antigravity 的 **MCP Servers** 中刷新 `syzygy_hub` 即可。
- **拉取新版本并重新 `npm run build` 后如何生效？**
  仅改 UI（`dist/ui.html`）重开 Syzygy 侧栏即刻生效；改动服务端（`dist/server.mjs`）需刷新 `syzygy_hub` MCP 服务或重启 Antigravity。

---

## 致谢

本项目与 [Google Antigravity](https://antigravity.google) 及 Gemini 协同设计与构建。

---

## 开源协议

[MIT](./LICENSE) © 2026 JiuQiong
