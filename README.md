<div align="center">
  <img src="./assets/logo.svg" alt="Syzygy for Antigravity Logo" width="112" height="112" />
  <h1>Syzygy for Antigravity</h1>
  <p><strong>An Antigravity Plugin for Multi-Agent Orchestration, High/Medium/Low Complexity Routing, Manual Agent Registration, Usage Guardrails & Live Telemetry</strong></p>
  <p>
    <a href="./README_ZH.md">简体中文</a> ·
    <a href="#supported-agents">12 Agents</a> ·
    <a href="#screenshots">Screenshots</a> ·
    <a href="#features">Features</a> ·
    <a href="#installation">Installation</a> ·
    <a href="#usage-examples">Usage</a> ·
    <a href="./CONTRIBUTING.md">Add an Agent</a>
  </p>
  <p>
    <a href="https://github.com/JiuQiong/Syzygy-for-Antigravity/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/JiuQiong/Syzygy-for-Antigravity/actions/workflows/ci.yml/badge.svg" /></a>
    <img alt="Version: 2.2.9" src="https://img.shields.io/badge/Version-2.2.9-22d3ee.svg" />
    <img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-34d399.svg" />
    <img alt="Node >= 22.5" src="https://img.shields.io/badge/Node-%E2%89%A522.5-34d399.svg" />
    <img alt="MCP App SEP-1865" src="https://img.shields.io/badge/MCP%20App-SEP--1865-a78bfa.svg" />
    <img alt="Google Antigravity Plugin" src="https://img.shields.io/badge/Plugin-Google%20Antigravity-fbbf24.svg" />
  </p>
</div>

---

In astronomy, **Syzygy** is a straight-line alignment of celestial bodies in a gravitational system. **Syzygy for Antigravity** is a native **Google Antigravity plugin** that unifies **12 built-in coding agents** — **Antigravity**, **OpenAI Codex CLI**, **DeepSeek Harness (`dsh`)**, **OpenCode**, **Grok Build**, **Muse Code**, **ZCode**, **Kimi Work**, **Qoder**, **Hermes**, **Cursor CLI**, and **MiniMax Code** — inside a single extensible orchestration hub with an **Argus-inspired MCP App telemetry dashboard**.

> **Zero external UI servers, zero CDP hacks, zero LLM polling overhead.** Built directly on `@modelcontextprotocol/ext-apps` (SEP-1865), Syzygy renders natively inside Antigravity's side pane and global sidebar using app-only tools (`visibility: ["app"]`).

---

## Supported Agents

Syzygy v2.0 ships with **12 built-in agent adapters**. External CLI agents are **never auto-registered** — you scan your machine in Settings and manually toggle ON only the installed agents you want to use (with optional custom CLI binary paths).

| Agent | ID | CLI / Runtime | Telemetry & Limit Mode |
| :--- | :--- | :--- | :--- |
| **Antigravity** | `antigravity` | Host Built-in (always active) | Host task timeline (`syzygy_host_task`) |
| **Codex** | `codex` | `codex` (`CODEX_BIN`) | Native 5h / 7d quota %, hidden thread cleanup, Git worktree |
| **DeepSeek Harness** | `dsh` | `dsh` (`DSH_BIN`) | Desktop ledger OR live DeepSeek `/user/balance` API + CLI session cost estimation |
| **OpenCode** | `opencode` | `opencode` (`OPENCODE_BIN`) | OpenRouter / DeepSeek / Moonshot balance API (`auth.json`), daily jobs / tokens / USD / balance floor |
| **Grok Build** | `grok-build` | `grok-build` / `grok` (`GROK_BUILD_BIN`) | xAI Management prepaid balance API, daily jobs / tokens / USD / balance floor |
| **Muse Code** | `muse-code` | `muse-code` / `muse` (`MUSE_CODE_BIN`) | JSONL event stream + local quota JSON, daily jobs / tokens / USD caps |
| **ZCode** | `zocode` | `zcode` / `zocode` (`ZOCODE_BIN`) | BigModel / Z.ai Coding Plan 5h/7d quota API, daily jobs / tokens / USD caps |
| **Kimi Work** | `kimi-work` | `kimi-work` / `kimi` / `kimi-cli` (`KIMI_WORK_BIN`) | Moonshot `/v1/users/me/balance` API (`config.toml`), daily jobs / tokens / USD / balance floor |
| **Qoder** | `qoder` | `qoder` / `qodercli` (`QODER_BIN`) | Stream JSON + local quota JSON, daily jobs / tokens / USD caps |
| **Hermes** | `hermes` | `hermes` (`HERMES_BIN`) | OpenRouter / DeepSeek / Moonshot / xAI balance API (`~/.hermes/.env`), Git worktree |
| **Cursor** | `cursor` | `cursor-agent` / `agent` (`CURSOR_AGENT_BIN`) | Cursor Team `/teams/spend` API (`CURSOR_ADMIN_API_KEY`), daily jobs / tokens / USD / balance floor |
| **MiniMax Code** | `minimax-code` | `mcode` / `minimax-code` (`MINIMAX_CODE_BIN`) | MiniMax `coding_plan/remains` 5h quota API, daily jobs / tokens / USD caps |

> **Note:** Claude Code is not supported.

---

## Screenshots

### Live Telemetry Overview & Agent Fleet Quota Cards
![Syzygy Live Telemetry Overview](./docs/images/telemetry-overview.png)

### Settings — Routing, Complexity Allocation & Usage Limits
![Syzygy Settings — Routing & Usage Limits](./docs/images/settings-routing-limits.png)

### Multi-Agent Task Processes Heatmap
![Syzygy Task Processes Heatmap](./docs/images/processes-heatmap.png)

---

## Features

- **12-Agent Extensible Core with Manual Registration**
  - Starts cleanly with only **Antigravity** registered (`registeredAgents: []`); zero external CLIs are auto-registered.
  - Fast zero-subprocess local install scanner in **Settings → Agent Registration & Status** detects installed CLIs in milliseconds, lets you set custom CLI paths, and toggle registration ON/OFF immediately without restarting.
  - Antigravity participates both as orchestrator and as a first-class worker (`syzygy_host_task`).
- **High / Medium / Low Complexity Routing & Dual-Slot Parallel Allocation**
  - Switch between **Complexity Routing (`high` / `medium` / `low`)** and **Fixed Default Agent** modes — the Settings panel dynamically displays only the active mode's cards.
  - Every route uses a clean **2-slot picker** (**Primary Agent** + optional **Parallel Agent**): leave Slot 2 on `None` for single-agent execution, or pick a second distinct agent for **dual-agent parallel** execution (capped at 2 parallel agents per route; no 3-agent parallel).
  - First boot defaults safely to `Antigravity` across all routes; every edit persists automatically to `${PLUGIN_DATA}/settings.json`.
  - Dynamic **Model** and **Thinking Effort** selectors rendered strictly for the 1–2 selected agents (forwards `-c model_reasoning_effort=...` to Codex CLI, displays `--` when unsupported).
- **Connected-Only Multi-Agent Usage Guardrails (Off by Default)**
  - Master toggle + independent per-agent toggles (all default `OFF`).
  - Only **registered and connected** external agents appear in **Settings → Usage Limits**:
    - **Codex**: Native 5h & 7d percentage caps (auto-detects window resets).
    - **DeepSeek Harness**: Native daily cost cap, monthly cost cap, and minimum account balance floor (`~/.dsh/dsh-usage/`).
    - **CLI Agents (9 new adapters)**: Daily jobs cap, daily token cap, and daily USD cost cap tracked locally from stream telemetry.
  - Configurable exceeded policy: **Hard Block (`block`)**, **Auto Fallback (`fallback`)**, or **Warn Only (`warn`)**.
- **Argus-Inspired Native MCP App Dashboard (English / 简体中文)**
  - **Agent Fleet Status & Quota Cards**: Live 4-level runtime presence pills (`Offline / Standby / Online / Working`) with a Standby-only background close button and `Assigned / Native / Mixed` working-source suffixes.
  - **4-Channel KPI Cards** with embedded live SVG Sparklines (Cache Hit Rate, Input Tokens, Output Tokens, Commands & Tools) + dynamic per-agent scope switcher.
  - **Default-Collapsed Execution Inspector**: Focus on summaries & responses by default; expand Shell Commands, Tool Calls, Step Token/Cache Curves, Timeline, and File Changes on demand.
  - **Cross-Agent Handoff**: One-click handoff of any completed task's findings and changed files to any registered agent (with custom model & thinking effort selection).
  - **Parallel Batch Side-by-Side Compare & 4 Built-in Blueprints**: Dual Review, Syzygy Design & Build, Parallel Arena, and Medium Balanced Sprint.
  - **One-Click Context Return**: Attach any task result to your next chat message (`updateModelContext`) or send a summary straight to chat (`sendMessage`).
  - **Unified Conversation Manager**: Inspect and safely clean up hidden `codex_exec` threads and DSH headless sessions.
  - **Strict Explicit Opt-In + `PreToolUse` Hook**: External agents are never called proactively without user intent; raw `codex exec` and `dsh --profile headless` shell calls are automatically redirected through Syzygy.

---

## Requirements

- **Google Antigravity** (Desktop App / IDE with Plugin & MCP App support)
- **Node.js ≥ 22.5.0** (uses built-in `node:sqlite` for Codex hidden-thread management)
- *(Optional — install whichever external CLI agents you plan to register manually in Settings)*

> **Platform Support:** Deeply verified on **Windows** (including Codex WindowsApps & DeepSeek Harness Desktop direct launch). **macOS & Linux** are supported via standard `PATH` scanning and POSIX process signals (`SIGTERM`) — community testing and PRs are welcome!

---

## Installation

Clone directly into your Antigravity plugins directory and build:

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

Restart Antigravity (or refresh Plugins / MCP Servers), open **Syzygy → Settings → Agent Registration & Status**, click **Scan Installed**, and manually toggle ON the local agents you want to register!

### Optional Environment Variables

| Variable | Description |
| :--- | :--- |
| `CODEX_BIN` / `CODEX_HOME` | Override `codex` binary or Codex home directory (`~/.codex`) |
| `DSH_BIN` / `DSH_HOME` | Override `dsh` binary or DSH home directory (`~/.dsh`) |
| `OPENCODE_BIN` / `GROK_BUILD_BIN` / `MUSE_CODE_BIN` / `ZOCODE_BIN` / `KIMI_WORK_BIN` / `QODER_BIN` / `HERMES_BIN` / `CURSOR_AGENT_BIN` / `MINIMAX_CODE_BIN` | Optional binary overrides for each CLI adapter (can also be configured directly in Settings UI) |
| `SYZYGY_UI_HTML` | Override path to `ui.html` for live UI development |

---

## Usage Examples

Syzygy follows a **strict explicit opt-in policy** (`rules/AGENTS.md`): normal Antigravity chats are untouched until you explicitly mention Syzygy, a supported agent, or multi-agent routing.

- **Open the dashboard & register agents**:
  > *"Open the Syzygy monitor panel"*
- **3-tier complexity routing** (Antigravity reads your saved High / Medium / Low routes in Settings):
  > *"Use Syzygy complexity routing: design the caching architecture (high), refactor the auth middleware (medium), and add unit tests for utils.ts (low)."*
- **Explicit single-agent delegation**:
  > *"Use OpenCode via Syzygy to perform a read-only security audit of `src/auth/`."*
- **Dual-agent parallel review**:
  > *"Use Syzygy to run Codex and Cursor in parallel on this refactor and open the side-by-side comparison."*
- **Temporary limit override**:
  > *"Dispatch this task to Codex via Syzygy and bypass usage limits for this run."*

---

## Architecture

```mermaid
flowchart LR
  User["User / Antigravity Chat"] --> Rules["rules/AGENTS.md + PreToolUse Hook"]
  Rules --> MCP["syzygy_hub MCP Server (dist/server.mjs)"]
  MCP <--> UI["Argus MCP App Dashboard (dist/ui.html)"]
  MCP --> Router["SyzygyRouter (High/Medium/Low + Dual-Slot + Limits)"]
  Router --> Settings["settings.json + jobs.json"]
  Router --> Registry["AdapterRegistry (Manual Registration)"]
  Registry --> AGY["AntigravityAdapter (Host)"]
  Registry --> Codex["CodexAdapter (Native Quota & Threads)"]
  Registry --> DSH["DshAdapter (Native Ledger & Sessions)"]
  Registry --> Generic["GenericCliAdapter (9 CLI Profiles)"]
```

### Key MCP Tools Exposed to Antigravity

| Tool | Purpose |
| :--- | :--- |
| `open_syzygy_monitor` | Open or focus the side-pane / sidebar dashboard |
| `syzygy_get_config` | Read registered agents, routing rules (High/Medium/Low), complexity guidance, usage limits, and live health |
| `syzygy_dispatch` | Dispatch a task (explicit agent, dual-agent `a+b`, or `auto` complexity routing) |
| `syzygy_dispatch_batch` | Dispatch multiple tasks concurrently in a grouped batch |
| `syzygy_resume` | Resume a supported agent session reusing its prompt cache |
| `syzygy_wait` | Wait for a single job, list of jobs, or an entire parallel batch |
| `syzygy_host_task` | Track Antigravity's own host-executed tasks in the Syzygy timeline |
| `syzygy_get_job` / `syzygy_list_jobs` / `syzygy_cancel` | Inspect, list, or cancel jobs & batches |

---

## FAQ

- **Why do external agents show as unregistered on first launch?**
  By design in v2.0, Syzygy never auto-registers external CLIs. Open **Settings → Agent Registration & Status**, click **Scan Installed**, and toggle ON the agents you want to enable.
- **Why does Syzygy require Node.js ≥ 22.5?**
  Codex hidden-thread management reads `~/.codex/state_5.sqlite` using Node's built-in `node:sqlite` module without native C++ addons.
- **Syzygy didn't detect an installed CLI binary.**
  Click the **Path** button next to that agent in **Settings → Agent Registration & Status** to enter its full executable path, then toggle it ON.
- **I pulled an update and rebuilt — how do I apply it?**
  UI-only changes (`dist/ui.html`) apply immediately when reopening the Syzygy pane. Server changes (`dist/server.mjs`) apply after clicking Refresh on `syzygy_hub` in Antigravity's **MCP Servers** settings (or restarting Antigravity).

---

## Roadmap

- [x] Live balance & coding-plan quota readers for CLI agents (Cursor, OpenCode, Kimi Work, ZCode, MiniMax, Hermes, Grok Build, DSH)
- [x] 4-level real-time agent runtime presence (`Offline / Standby / Online / Working · Assigned|Native|Mixed`) with standby background close control
- [ ] User-defined Dispatch Blueprints persisted in `settings.json`
- [ ] Exportable telemetry reports (JSON / Markdown)

---

## Acknowledgments

Co-designed and built with [Google Antigravity](https://antigravity.google) & Gemini.

---

## License

[MIT](./LICENSE) © 2026 JiuQiong
