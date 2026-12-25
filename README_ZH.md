<div align="center">
  <img src="./assets/logo.svg" alt="Syzygy Logo" width="112" height="112" />
  <h1>Syzygy</h1>
  <p><strong>面向 Google Antigravity 的多 Agent 统一编排、复杂度路由、用量限制与 Argus 遥测 MCP App 插件</strong></p>
  <p>
    <a href="./README.md">English</a> ·
    <a href="#核心特性">核心特性</a> ·
    <a href="#安装指南">安装指南</a> ·
    <a href="#架构概览">架构概览</a> ·
    <a href="./CONTRIBUTING.md">扩展新 Agent</a>
  </p>
  <p>
    <img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-22d3ee.svg" />
    <img alt="Node >= 22.5" src="https://img.shields.io/badge/Node-%E2%89%A522.5-34d399.svg" />
    <img alt="MCP App SEP-1865" src="https://img.shields.io/badge/MCP%20App-SEP--1865-a78bfa.svg" />
  </p>
</div>

---

在天文学中，**Syzygy（朔望 / 三星连珠）** 指三个天体在引力轴线上共线对齐。**Syzygy** 将这一理念引入 AI 编程工作流——在同一个可扩展的 Antigravity 插件中统一整合 **Antigravity**、**OpenAI Codex CLI** 与 **DeepSeek Harness（`dsh`）**，并配备原生 **Argus 风格 MCP App 遥测面板**。

> **无需外部 Web 服务、无需 CDP 注入、零 LLM 轮询 Token 消耗。** 基于 `@modelcontextprotocol/ext-apps`（SEP-1865）直接渲染在 Antigravity 侧边栏与全局导航中。

---

## 核心特性

- **三方协同与可扩展 Adapter 架构**
  - 支持单独调用 **Antigravity**、**Codex** 或 **DeepSeek Harness**，也支持多 Agent 并行派发与分组批次管理。
  - Antigravity 既可做主控编排，也可直接承担任务（`syzygy_host_task`），支持主控与外部 CLI 混合并行施工。
- **High / Low 复杂度智能路由与设置持久化**
  - 支持在 **复杂度智能路由（HIGH 深度设计思考 / LOW 明确目标执行）** 与 **固定默认 Agent** 之间随时切换。
  - 首次启动默认全路由至 `Antigravity`；UI 中的每次改动都会即时保存至 `${PLUGIN_DATA}/settings.json`，下次启动自动生效。
  - 根据选中的 Agent 动态呈现 **模型** 与 **思考强度** 选择器（Codex 自动透传 `-c model_reasoning_effort=...`，不支持思考强度的模型自动显示 `--`）。
- **外部 Agent 用量限制（默认关闭，随时开关）**
  - 总开关 + 各 Agent 独立开关（默认均为关闭）。
  - **Codex**：支持 5 小时主窗口与 7 天周窗口已用百分比上限（自动识别重置窗口）。
  - **DeepSeek Harness**：支持当日费用上限、本月费用上限与账户最低余额保护线（直接读取 `~/.dsh/dsh-usage/`）。
  - 支持三种超限策略：**硬拦截（`block`）**、**自动降级（`fallback`）**、**仅警告（`warn`）**。
- **Argus 风格原生双语面板（简体中文 / English）**
  - **Agent 活动状态与用量卡片**：展示每个 Agent 的 `工作中 / 已激活 / 待命` 状态、Codex 5h/7d 额度进度条与重置倒计时、DSH 余额及当日/本月费用。
  - **4 通道 KPI 遥测卡**：内嵌实时 SVG Sparkline（缓存命中率、输入 Token、输出 Token、命令与工具），支持按当前任务 / 全部 / Codex / DSH 维度切换。
  - **执行细节默认折叠**：默认聚焦任务摘要与最终结论，点击按需展开 Shell 命令、工具调用、步级 Token/缓存曲线、事件流与文件改动。
  - **跨 Agent 接力（Cross-Agent Handoff）**：一键打包任意任务的结论与改动文件转交给其他 Agent（支持指定模型与思考强度，也支持直接转回 Antigravity 对话）。
  - **并行批次并排对比 & 4 套内置编排预设**：内置双审模式、三星协同、双方案盲测、Worktree 隔离施工。
  - **一键回传对话上下文**：支持将任务结论附到下次对话上下文（`updateModelContext`）或直接发回对话（`sendMessage`）。
  - **统一对话管理**：安全查看并清理 Codex `codex_exec` 隐藏线程与 DSH 桌面端未挂载的 headless 会话。
  - **严格显式触发 + `PreToolUse` Hook**：不主动擅自调用外部 Agent，同时拦截终端裸跑 `codex exec` 与 `dsh --profile headless`。

---

## 环境要求

- **Google Antigravity**（支持插件与 MCP App）
- **Node.js ≥ 22.5.0**（Codex 隐藏线程清理依赖内置 `node:sqlite`）
- *（按需安装你使用的外部 CLI）*：
  - **OpenAI Codex CLI**（`codex` 在 PATH 中，或配置 `CODEX_BIN`）
  - **DeepSeek Harness**（`dsh` 在 PATH / 桌面版安装，或配置 `DSH_BIN`）

> **平台支持**：已在 **Windows** 上完成深度验证；**macOS / Linux** 已内置标准 PATH 探测与 `SIGTERM` 进程管理，欢迎社区测试与 PR！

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
  Router -.-> Future["可扩展适配器 (Claude Code / Gemini CLI / ...)"]
```

---

## 开源协议

[MIT](./LICENSE)
