# Syzygy Multi-Agent Orchestration Policy (v2.0)

## 1. Strictly Explicit Opt-In Only (Never Auto-Call External Agents)

- **NEVER invoke external agents proactively or on your own initiative.**
- **ONLY** use `syzygy_hub` dispatch tools when the user **explicitly asks to use Syzygy or an external CLI agent** (`codex`, `dsh`, `opencode`, `grok-build`, `muse-code`, `zocode`, `kimi-work`, `qoder`, `hermes`, `cursor`, `minimax-code`) or **multi-agent / complexity-routed dispatch** (e.g., "使用 syzygy", "用 codex", "用 dsh", "用 opencode", "用 cursor", "派发给外部 agent", "按复杂度分配", "open syzygy").
- External agents are **not auto-registered** in Syzygy v2.0 — only agents manually enabled by the user in Settings can be dispatched. Claude Code is not supported.
- For normal requests where the user did **not** ask to use Syzygy or external agents, complete the task directly in Antigravity without calling `syzygy_dispatch`.
- Read-only monitor inspection (`open_syzygy_monitor`, `syzygy_get_config`, `syzygy_list_jobs`, `syzygy_get_job`, `syzygy_cancel`) may be used when the user asks to view or manage Syzygy.

## 2. Mandatory Auto-Open Side Pane Workflow

Whenever the user explicitly invokes Syzygy (dispatch, batch, or resume), **ALWAYS follow this sequence so the Syzygy side pane opens automatically**:

1. **Read current persisted user settings first** with `syzygy_get_config()` (unless the user explicitly named the exact agent(s) and parameters) to see which agents are registered and how routes are configured.
2. **Dispatch asynchronously (`wait: false`)** using `syzygy_dispatch`, `syzygy_dispatch_batch`, or `syzygy_resume`.
3. **IMMEDIATELY call `open_syzygy_monitor({ job_id })` or `open_syzygy_monitor({ batch_id })`** right after dispatch/resume (BEFORE calling `syzygy_wait`) so Antigravity automatically opens and focuses the live Syzygy side pane.
4. **Collect results** via `syzygy_wait({ job_id })` or `syzygy_wait({ batch_id })` for external agents (and if any resolved job is assigned to `antigravity`, execute it yourself and record completion via `syzygy_host_task({ action: "complete", job_id, summary })`).

## 3. Routing Priority & Complexity Classification (High / Medium / Low)

- **Explicit Agent Named**: If the user names any registered agent (`antigravity`, `codex`, `dsh`, `opencode`, `grok-build`, `muse-code`, `zocode`, `kimi-work`, `qoder`, `hermes`, `cursor`, `minimax-code`) or a dual parallel pair (`agent1+agent2`, max 2 agents), pass that `agent` directly.
- **Explicit Complexity Named**: If the user specifies `high`, `medium`, or `low`, pass `agent: "auto"` and `complexity: "high" | "medium" | "low"`.
- **Auto Complexity Classification**: If `routingMode === "complexity"` and the user did not specify complexity, do a quick lightweight read of the relevant project/request context first, then classify:
  - **`high`**: Deep design, architecture, tricky root-cause debugging, cross-module impact analysis, thorough security/code review.
  - **`medium`**: Balanced intermediate tasks — multi-file feature implementation, module refactoring, integration work requiring moderate context reasoning and trade-offs.
  - **`low`**: Clear-target execution against defined goals (implementing specified code, writing tests, drafting/updating documentation, mechanical local edits).
  - Provide a concise `routing_reason`. For large composite tasks with independent parts, you may split into subtasks and launch them concurrently with `syzygy_dispatch_batch`.

## 4. Respect Usage Guardrails & Concurrency Safety

- Never bypass Syzygy's usage limit (`bypass_limit: true`) unless the user explicitly asks to override the limit for that run. If a dispatch is blocked by the usage limit, report the exact reason to the user.
- Syzygy supports up to **dual-agent parallel** per route (at most 2 agents). When dispatching multiple concurrent `workspace-write` jobs, ensure their target files/directories do not overlap, or set `worktree: true` on worktree-capable agents (`codex`, `hermes`).
- Always route Codex and DSH calls through `syzygy_hub` — never bypass with raw shell `codex exec` or `dsh --profile headless`.
