# Changelog

All notable changes to **Syzygy for Antigravity** are documented in this file.

## [2.2.9] - 2027-01-02

### Fixed
- **Prevent False Offline Flickers on Windows Process Probe Timeouts** (`src/adapters/runtime-probe.ts`):
  - Replaced full-property unfiltered `Get-CimInstance Win32_Process` scans with targeted `-Property` + WQL `-Filter` queries (cutting Windows cold-probe latency from ~3.8s to ~1.0s) and raised shell timeout to `7000ms`.
  - Distinguished probe failures (`null`) from genuinely empty process scans (`[]`) so transient timeouts preserve the last valid cached process snapshot instead of wiping it and flickering all agents to `Offline`, and blocked `stopStandbyAgent` from acting if the live re-verification scan fails.
- **Fix Codex Desktop Native Turn Dropouts (NTFS Frozen `mtimeMs` & >32 KB Tail Loss)** (`src/adapters/runtime-probe.ts`):
  - Combined `stat.mtimeMs` with the last JSON event's real `timestamp` so active Codex sessions held open on Windows NTFS are never skipped after 150s.
  - Replaced fixed 32 KB tail parsing with UTF-8-safe backward chunk scanning so turns whose `task_started` happened >32 KB earlier remain accurately detected as `Working · Native`.
  - Filtered out `originator: "codex_exec"`, `source: "exec"`, and `subagent` (e.g. `guardian`) rollouts from native session scanning so Syzygy's own tasks and subagents never double-count as native tasks.
- **Fix Post-Cancel / Post-Complete Ghost `Working · Native` Flicker & Parent-Chain Ownership** (`src/adapters/registry.ts`, `src/adapters/runtime-probe.ts`, `src/server.ts`):
  - Checked `curr.ppid === selfPid` and `syzygyPids.has(curr.ppid)` directly even when `selfPid` or wrapper shells are absent from the filtered process map.
  - Retained recently completed/cancelled Syzygy job PIDs (30s grace) and session IDs (10m grace) in the exclusion context and invalidated/refreshed probe cache on cancellation.
- **Distinguish Standalone Windows DSH CLI from DSH Desktop Standby** (`src/adapters/runtime-probe.ts`):
  - Recognized standalone Electron-as-Node DSH CLI invocations (`DeepSeek Harness.exe --expose-internals ...\dsh-desktop-host\lib\cli.js`) as `Online` (interactive) or `Working · Native` (headless/`--json`/`-p`) instead of misclassifying them as `Standby` with killable background PIDs.
- **Eliminate Workspace Path & Subcommand False Positives** (`src/adapters/runtime-probe.ts`):
  - Added proper command-line tokenization and entrypoint-only matching for `node` / `python` processes plus flag-aware Codex subcommand parsing so paths such as `D:\Codex`, `D:\hermes`, or `D:\exec` never falsely mark idle/offline agents as `Online` or `Working`.
- **Queue Manual Dashboard Refresh Clicks During Active Polls** (`src/ui/app.ts`):
  - Queued `forceRefresh` requests arriving while `isPolling` is active instead of silently dropping them.

## [2.2.0] - 2026-12-29

### Added
- **4-Level Real-Time Agent Runtime Presence** (`src/adapters/runtime-probe.ts`):
  - **Offline (`离线`)**: No agent client or task process running (explicitly ignores Windows system services like `codex-windows-sandbox-service.exe`).
  - **Standby (`待命`)**: Agent desktop client or daemon running hidden in the background/tray (`MainWindowHandle == 0`), cleanly tracking top-level root PIDs.
  - **Online (`在线`)**: Visible desktop client window (`MainWindowHandle != 0`) or foreground interactive CLI session.
  - **Working (`工作中`) with Task-Source Suffixes**:
    - `工作中 · 分配` / `Working · Assigned` (cyan pulse) for Syzygy-dispatched jobs;
    - `工作中 · 自有` / `Working · Native` (purple pulse) for non-Syzygy CLI invocations and native desktop turns detected via Codex rollout `task_started` or DeepSeek Harness `session_projcache` (`openTurnStartSeq` / `openStep` / `pendingCalls`);
    - `工作中 · 分配+自有` / `Working · Mixed` when both assigned and native tasks run simultaneously.
- **Standby-Only Background Process Close Button (`ui_stop_background_agent`)**:
  - Renders a compact `× 关闭` / `× Stop` button exclusively next to the **Standby (`待命`)** pill so hidden background clients can be shut down cleanly from the dashboard.
  - Re-verifies runtime state on the server before termination and blocks stopping `antigravity`, visible `online` clients, or `working` agents.
- **Runtime Probe Unit Test Suite** (`tests/runtime-probe.test.mjs`) covering offline, standby root PID extraction, online suppression, assigned/native/both task differentiation, and Codex/DSH native session log detection.

### Fixed
- **Prevent Inline Chat Embeds & Conversation Scroll-Jump**: Removed `_meta.ui.resourceUri` from `syzygy_dispatch`, `syzygy_dispatch_batch`, and `syzygy_resume` so dispatching/resuming tasks never embeds auto-resizing 800px iframes inside the conversation stream (which caused reopening a conversation to jump upward instead of landing at the bottom). Only `open_syzygy_monitor` binds the dashboard UI via `aux_pane` + `global` entrypoints, keeping Syzygy strictly in the side pane / sidebar.

## [2.1.0] - 2026-12-26

### Added
- **Multi-Agent Live Balance & Coding-Plan Quota Querying** (`src/adapters/generic-cli/balance-probe.ts`):
  - **Kimi Work**: Auto-discovers `MOONSHOT_API_KEY` / `KIMI_API_KEY` or `~/.kimi-code/config.toml` and queries Moonshot `GET /v1/users/me/balance`.
  - **ZCode**: Auto-discovers `ZHIPU_API_KEY` / `BIGMODEL_API_KEY` / `ZAI_API_KEY` or `~/.zcode/v2/` configs and queries BigModel / Z.ai `GET /api/monitor/usage/quota/limit` (5h & 7d windows).
  - **MiniMax Code**: Auto-discovers `MINIMAX_SUBSCRIPTION_KEY` / `MINIMAX_API_KEY` or `~/.minimax/` and queries `coding_plan/remains`.
  - **OpenCode & Hermes**: Auto-discovers multi-provider credentials (`~/.local/share/opencode/auth.json`, `~/.hermes/.env` & `config.yaml`) and queries **OpenRouter** (`/api/v1/credits`), **DeepSeek** (`/user/balance`), **Moonshot** (`/v1/users/me/balance`), or **xAI**.
  - **Grok Build**: Queries xAI Management API `GET /v1/billing/teams/{team_id}/prepaid/balance` via `XAI_MANAGEMENT_API_KEY` + `XAI_TEAM_ID` or `~/.grok/config.json`.
  - **Cursor**: Queries Cursor Team Admin API `POST /teams/spend` via `CURSOR_ADMIN_API_KEY` or `~/.cursor/config.json`.
  - **Qoder & Muse Code**: Reads local cached quota/usage JSON files if present, falling back cleanly to Syzygy local telemetry.
- **Per-Agent `minBalance` Protection Floor**: Extended generic CLI agent Usage Limits with an optional minimum balance floor alongside daily jobs, tokens, and USD cost caps; Agent Fleet cards now display live balance and quota progress bars for all registered agents.

## [2.0.1] - 2026-12-26

### Fixed & Improved
- **Standalone DeepSeek Harness (DSH) CLI Balance & Cost Fallback**:
  - Added multi-profile `cordis.patch.yml` discovery (`~/.dsh/cordis.patch.yml` and `~/.dsh/profiles/*/cordis.patch.yml`) plus `DEEPSEEK_API_KEY` detection.
  - When Desktop `dsh-usage/provider-snapshots.json` is absent, automatically queries DeepSeek's official read-only balance endpoint (`GET https://api.deepseek.com/user/balance`, 60s cached, 3s timeout) to display live account balance.
  - When Desktop `dsh-usage/usage-ledger.json` is absent, aggregates local `~/.dsh/storages/session_projcache/sessions/*.json` token records and estimates today/month spend using DeepSeek's official peak/off-peak CNY/USD pricing (clearly marked with `≈`).
- **Auto-Open Syzygy Side Pane on Dispatch / Resume**:
  - Updated `rules/AGENTS.md`, `skills/syzygy/SKILL.md`, and MCP dispatch/resume tool guidance to immediately invoke `open_syzygy_monitor` right after dispatching or resuming tasks so the side pane opens automatically.

## [2.0.0] - 2026-12-25

### Added
- **9 New Built-In CLI Agent Adapters (12 Agents Total)**: Added declarative headless CLI adapters via `GenericCliAdapter` (`src/adapters/generic-cli/`) for **OpenCode**, **Grok Build**, **Muse Code**, **ZCode**, **Kimi Work**, **Qoder**, **Hermes**, **Cursor CLI**, and **MiniMax Code** alongside **Antigravity**, **Codex**, and **DeepSeek Harness** (Claude Code remains explicitly unsupported).
- **Manual Agent Registration & Zero-Subprocess Install Detection**:
  - External agents are no longer auto-registered at startup (`registeredAgents: []` by default; only built-in `Antigravity` is active).
  - Added pure-JS PATH & common-bin scanner (`src/adapters/cli-detect.ts`) + **Settings → Agent Registration & Status** switches and inline custom CLI path overrides (`agentBinaryOverrides`).
  - Dispatching an unregistered external agent is rejected with a clear prompt to enable it in Settings.
- **`MEDIUM` Complexity Tier (`High / Medium / Low`)**: Added a balanced middle complexity tier across settings, router, MCP tool schemas, UI badges, dispatch drawer, blueprints (`Medium Balanced Sprint`), rules, and default complexity guidance (with automatic migration from v1.0 default guidance).
- **Dual-Slot Agent Allocation (Max 2 Parallel Agents)**:
  - Replaced hardcoded combination dropdowns with two independent dropdown slots (**Primary Agent** + optional **Parallel Agent**) across `HIGH`, `MEDIUM`, `LOW`, Fixed Default, and the Parallel dispatch tab.
  - Strictly enforces a maximum of 2 parallel agents per route (3+ parallel targets rejected).
- **Connected-Only Multi-Agent Usage Limits**:
  - Extended Usage Guard to support daily jobs, daily tokens, and daily USD cost caps for all 9 new CLI agents in addition to Codex 5h/7d % and DSH cost/balance caps.
  - **Settings → Usage Limits** dynamically renders limit cards only for external agents that are both manually registered and locally connected.

### Changed
- **Mode-Aware Settings UI**: **Settings → Routing & Complexity Allocation** now displays only `HIGH / MEDIUM / LOW` + complexity guidance in Complexity Routing mode, or only the Fixed Default card in Fixed Default mode.
- Expanded smoke test suite (`tests/smoke.test.mjs`) to 10 end-to-end assertions covering zero auto-registration, unregistered agent rejection, Claude Code blocking, 3-agent blocking, 12-agent manual registration, High/Medium/Low dual-slot routing, multi-agent limit hard-blocking, and `MEDIUM` host task lifecycle.

## [1.0.0] - 2026-12-25

### Added
- **Unified Multi-Agent Adapter Architecture** supporting **Antigravity** (host), **OpenAI Codex CLI**, and **DeepSeek Harness (`dsh`)**, extensible via `AgentAdapter`.
- **High / Low Complexity Routing & Fixed Default Mode** with automatic persistence to `${PLUGIN_DATA}/settings.json` (first-boot default: `Antigravity`).
- **Dynamic Per-Agent Model & Thinking Effort Selectors** (forwards `-c model_reasoning_effort=...` to Codex CLI; shows `--` when unsupported).
- **Usage & Budget Guardrails** (master + per-agent switches, default OFF):
  - Codex 5h & 7d percentage caps with automatic window reset detection;
  - DeepSeek Harness daily/monthly spend caps & minimum balance floor;
  - Configurable `block` (hard block), `fallback`, or `warn` policies.
- **Argus-Inspired Native MCP App Dashboard (SEP-1865)** with full **English / 简体中文** switching:
  - Agent Fleet Status & Quota cards (`Working` / `Active` / `Idle` + Codex dual-window progress bars + DSH balance/spend);
  - 4-channel KPI cards with live SVG Sparklines and per-agent scope toggle;
  - Default-collapsed Execution Details & Telemetry inspector (Shell Commands, Tool Calls, Step Token/Cache Curves, Timeline, File Changes);
  - Cross-Agent Handoff with custom model & thinking effort selection;
  - Parallel Batch Side-by-Side Compare & 4 built-in Dispatch Blueprints;
  - One-click context attach (`updateModelContext`) & send-to-chat (`sendMessage`);
  - Unified Conversation Manager for hidden `codex_exec` threads and DSH headless sessions.
- **Explicit Opt-In Rules & `PreToolUse` Guard Hook** redirecting raw `codex exec` and `dsh --profile headless` calls through Syzygy.
