# Changelog

All notable changes to **Syzygy for Antigravity** are documented in this file.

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
