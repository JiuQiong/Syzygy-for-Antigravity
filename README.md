<div align="center">
  <img src="./assets/logo.svg" alt="Syzygy for Antigravity Logo" width="112" height="112" />
  <h1>Syzygy for Antigravity</h1>
  <p><strong>An Antigravity Plugin for Multi-Agent Orchestration, High/Low Complexity Routing, Usage Guardrails & Live Telemetry</strong></p>
  <p>
    <a href="./README_ZH.md">简体中文</a> ·
    <a href="#screenshots">Screenshots</a> ·
    <a href="#features">Features</a> ·
    <a href="#installation">Installation</a> ·
    <a href="#usage-examples">Usage</a> ·
    <a href="./CONTRIBUTING.md">Add an Agent</a>
  </p>
  <p>
    <a href="https://github.com/JiuQiong/syzygy/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/JiuQiong/syzygy/actions/workflows/ci.yml/badge.svg" /></a>
    <img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-22d3ee.svg" />
    <img alt="Node >= 22.5" src="https://img.shields.io/badge/Node-%E2%89%A522.5-34d399.svg" />
    <img alt="MCP App SEP-1865" src="https://img.shields.io/badge/MCP%20App-SEP--1865-a78bfa.svg" />
    <img alt="Google Antigravity Plugin" src="https://img.shields.io/badge/Plugin-Google%20Antigravity-fbbf24.svg" />
  </p>
</div>

---

In astronomy, **Syzygy** is a straight-line alignment of three celestial bodies in a gravitational system. **Syzygy for Antigravity** is a native **Google Antigravity plugin** that aligns **Antigravity**, **OpenAI Codex CLI**, and **DeepSeek Harness (`dsh`)** inside a single extensible orchestration hub with an **Argus-inspired MCP App telemetry dashboard**.

> **Zero external UI servers, zero CDP hacks, zero LLM polling overhead.** Built directly on `@modelcontextprotocol/ext-apps` (SEP-1865), Syzygy renders natively inside Antigravity's side pane and global sidebar using app-only tools (`visibility: ["app"]`).

---

## Screenshots

### Live Telemetry Overview & Agent Fleet Quota Cards
![Syzygy Live Telemetry Overview](./docs/images/telemetry-overview.png)

### Routing, Complexity Allocation (High/Low) & Usage Limits
![Syzygy Settings — Routing & Usage Limits](./docs/images/settings-routing-limits.png)

### Multi-Agent Task Processes Heatmap
![Syzygy Task Processes Heatmap](./docs/images/processes-heatmap.png)

---

## Features

- **Three-Way Orchestration (Extensible Adapter Core)**
  - Run **Antigravity**, **Codex**, or **DeepSeek Harness** individually, or dispatch multiple agents concurrently in grouped batches.
  - Antigravity participates both as orchestrator and as a first-class worker (`syzygy_host_task`), enabling mixed parallel execution (e.g., Antigravity handles deep design while Codex/DSH execute independent tasks in parallel).
- **High / Low Complexity Routing & Persistent Options**
  - Switch between **Complexity Routing (`high` / `low`)** and **Fixed Default Agent** modes in the Settings view.
  - First boot defaults safely to `Antigravity` across all routes; every edit is persisted automatically to `${PLUGIN_DATA}/settings.json`.
  - Dynamic **Model** and **Thinking Effort** selectors tailored per selected agent (forwards `-c model_reasoning_effort=...` to Codex CLI, and displays `--` when a model does not expose reasoning effort levels).
- **Usage & Budget Guardrails (Off by Default)**
  - Master toggle + independent per-agent toggles (all default `OFF`).
  - **Codex**: Percentage caps for 5-hour primary window and 7-day secondary window (auto-detects window resets).
  - **DeepSeek Harness**: Daily cost cap, monthly cost cap, and minimum account balance floor read directly from `~/.dsh/dsh-usage/`.
  - Configurable exceeded policy: **Hard Block (`block`)**, **Auto Fallback (`fallback`)**, or **Warn Only (`warn`)**.
- **Argus-Inspired Native MCP App Dashboard (English / 简体中文)**
  - **Agent Fleet Status & Quota Cards**: Live `Working / Active / Idle` state pills, Codex 5h/7d quota bars with reset countdowns, and DSH balance & daily/monthly spend.
  - **4-Channel KPI Cards** with embedded live SVG Sparklines (Cache Hit Rate, Input Tokens, Output Tokens, Commands & Tools) + per-agent scope toggle.
  - **Default-Collapsed Execution Inspector**: Keep the view focused on summaries & responses; expand Shell Commands, Tool Calls, Step Token/Cache Curves, Timeline, and File Changes on demand.
  - **Cross-Agent Handoff**: One-click handoff of any completed task's findings and changed files to another agent (Codex, DeepSeek Harness, or back to Antigravity chat) with custom model & thinking effort selection.
  - **Parallel Batch Side-by-Side Compare & 4 Built-in Blueprints**: Dual Review, Syzygy Design & Build, Parallel Arena, and Isolated Git Worktree Build.
  - **One-Click Context Return**: Attach any task result to your next chat message (`updateModelContext`) or send a summary straight to chat (`sendMessage`).
  - **Unified Conversation Manager**: Inspect and safely clean up hidden `codex_exec` threads and DSH headless sessions.
  - **Strict Explicit Opt-In + `PreToolUse` Hook**: External agents are never called proactively without user intent; raw `codex exec` and `dsh --profile headless` shell calls are automatically redirected through Syzygy.

---

## Requirements

- **Google Antigravity** (Desktop App / IDE with Plugin & MCP App support)
- **Node.js ≥ 22.5.0** (uses built-in `node:sqlite` for Codex hidden-thread management)
- *(Optional — install whichever external CLI agents you use)*:
  - **OpenAI Codex CLI** (`codex` on PATH, or set `CODEX_BIN`)
  - **DeepSeek Harness** (`dsh` on PATH, desktop install, or set `DSH_BIN`)

> **Platform Support:** Deeply verified on **Windows** (including Codex WindowsApps & DeepSeek Harness Desktop direct launch). **macOS & Linux** are supported via standard PATH lookup (`codex` / `dsh`) and POSIX process signals (`SIGTERM`) — community testing and PRs are welcome!
>
> **Note:** Claude Code is not supported.

---

## Installation

Clone directly into your Antigravity plugins directory and build:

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

Restart Antigravity (or refresh Plugins / MCP Servers) and open **Syzygy** from the left sidebar or side-pane `+` menu!

### Optional Environment Variables

| Variable | Description |
| :--- | :--- |
| `CODEX_BIN` | Explicit path to the `codex` binary (auto-detected if omitted) |
| `CODEX_HOME` | Custom Codex home directory (defaults to `~/.codex`) |
| `DSH_BIN` | Explicit path to `dsh` / `dsh.cmd` (auto-detected if omitted) |
| `DSH_HOME` | Custom DeepSeek Harness home directory (defaults to `~/.dsh`) |
| `SYZYGY_UI_HTML` | Override path to `ui.html` for live UI development |

---

## Usage Examples

Syzygy follows a **strict explicit opt-in policy** (`rules/AGENTS.md`): normal Antigravity chats are untouched until you explicitly mention Syzygy, Codex, DSH, or multi-agent routing.

- **Open the dashboard**:
  > *"Open the Syzygy monitor panel"*
- **Auto complexity routing** (Antigravity checks your saved High/Low routes in Settings):
  > *"Use Syzygy complexity routing to design the caching layer (high) and write unit tests for utils.ts (low) in parallel."*
- **Explicit single-agent delegation**:
  > *"Use Codex via Syzygy to do a read-only security review of `src/auth/`."*
- **Dual-agent parallel review**:
  > *"Use Syzygy to have both Codex and DSH review this refactor concurrently and compare their findings."*
- **Temporary limit override**:
  > *"Dispatch this task to Codex via Syzygy and bypass usage limits for this run."*

---

## Architecture

```mermaid
flowchart LR
  User["User / Antigravity Chat"] --> Rules["rules/AGENTS.md + PreToolUse Hook"]
  Rules --> MCP["syzygy_hub MCP Server (dist/server.mjs)"]
  MCP <--> UI["Argus MCP App Dashboard (dist/ui.html)"]
  MCP --> Router["SyzygyRouter (High/Low + Usage Limits)"]
  Router --> Settings["settings.json + jobs.json"]
  Router --> AGY["AntigravityAdapter (Host)"]
  Router --> Codex["CodexAdapter (codex exec --json)"]
  Router --> DSH["DshAdapter (dsh --profile headless --json)"]
  Router -.-> Future["Future Adapters (Gemini CLI / OpenCode / ...)"]
```

### Key MCP Tools Exposed to Antigravity

| Tool | Purpose |
| :--- | :--- |
| `open_syzygy_monitor` | Open or focus the Argus side-pane / sidebar dashboard |
| `syzygy_get_config` | Read persisted routing rules, complexity guidance, usage limits, and live agent health |
| `syzygy_dispatch` | Dispatch a task (explicit agent, `auto` complexity routing, or parallel target) |
| `syzygy_dispatch_batch` | Dispatch multiple tasks concurrently in a grouped batch |
| `syzygy_resume` | Resume a Codex or DSH session while reusing its prompt cache |
| `syzygy_wait` | Wait for a single job, list of jobs, or an entire parallel batch |
| `syzygy_host_task` | Track Antigravity's own host-executed tasks in the Syzygy timeline |
| `syzygy_get_job` / `syzygy_list_jobs` / `syzygy_cancel` | Inspect, list, or cancel jobs & batches |

---

## FAQ

- **Why does Syzygy require Node.js ≥ 22.5?**
  Codex hidden-thread management reads `~/.codex/state_5.sqlite` using Node's built-in `node:sqlite` module without native C++ addons.
- **Syzygy can't find my `codex` or `dsh` binary.**
  Set `CODEX_BIN` or `DSH_BIN` in your environment variables (or inside `mcp_config.json`'s `env` block) pointing to the executable path, then refresh the `syzygy_hub` MCP server.
- **I pulled an update and rebuilt — how do I apply it?**
  UI-only changes (`dist/ui.html`) apply immediately when reopening the Syzygy pane. Server changes (`dist/server.mjs`) apply after clicking Refresh on `syzygy_hub` in Antigravity's **MCP Servers** settings (or restarting Antigravity).

---

## Roadmap

- [ ] Gemini CLI adapter
- [ ] OpenCode / Aider adapters
- [ ] User-defined Dispatch Blueprints persisted in `settings.json`
- [ ] Exportable telemetry reports (JSON / Markdown)

---

## Acknowledgments

Co-designed and built with [Google Antigravity](https://antigravity.google) & Gemini.

---

## License

[MIT](./LICENSE) © 2026 JiuQiong
