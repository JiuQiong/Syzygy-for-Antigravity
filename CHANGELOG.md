# Changelog

All notable changes to **Syzygy for Antigravity** are documented in this file.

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
  - Updated `rules/AGENTS.md`, `skills/syzygy/SKILL.md`, and MCP dispatch/resume tool guidance to immediately invoke `open_syzygy_monitor` right after dispatching or resuming tasks (matching Codex Monitor behavior).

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
