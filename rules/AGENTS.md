# Syzygy Multi-Agent Orchestration Policy

## 1. Strictly Explicit Opt-In Only (Never Auto-Call External Agents)

- **NEVER invoke external agents (`codex` or `dsh`) proactively or on your own initiative.**
- **ONLY** use `syzygy_hub` dispatch tools when the user **explicitly asks to use Syzygy, Codex, DSH / DeepSeek Harness, or multi-agent / complexity-routed dispatch** (e.g., "使用 syzygy", "用 codex", "用 dsh", "派发给外部 agent", "按复杂度分配", "同时让 codex 和 dsh...", "open syzygy").
- For normal requests where the user did **not** ask to use Syzygy or external agents, complete the task directly in Antigravity without calling `syzygy_dispatch`.
- Read-only monitor inspection (`open_syzygy_monitor`, `syzygy_get_config`, `syzygy_list_jobs`, `syzygy_get_job`, `syzygy_cancel`) may be used when the user asks to view or manage Syzygy.

## 2. Routing Priority & Complexity Classification (High / Low)

When the user explicitly asks to dispatch work through Syzygy:

1. **Read current persisted user settings first** with `syzygy_get_config()` (unless the user explicitly named the exact agent(s) and parameters).
2. **Apply strict priority**:
   - **Explicit Agent Named**: If the user names `codex`, `dsh`, `antigravity`, or parallel combinations (`codex+dsh`, etc.), pass that `agent` directly.
   - **Explicit Complexity Named**: If the user specifies `high` or `low`, pass `agent: "auto"` and `complexity: "high" | "low"`.
   - **Auto Complexity Classification**: If `routingMode === "complexity"` and the user did not specify complexity, do a quick lightweight read of the relevant project/request context first, then classify:
     - **`high`**: Deep design, architecture, tricky root-cause debugging, cross-module impact analysis, thorough security/code review.
     - **`low`**: Clear-target execution against defined goals (implementing specified code, writing tests, drafting/updating documentation, mechanical refactors).
     - Provide a concise `routing_reason`. For large composite tasks with independent parts, you may split into `high` + `low` subtasks and launch them concurrently with `syzygy_dispatch_batch`.
   - **Antigravity Host Participation**: If the resolved target includes `antigravity`, execute that task directly yourself! If running alongside external agents in a batch, dispatch external jobs asynchronously first (`wait: false`), perform your Antigravity subtask in parallel, record completion via `syzygy_host_task({ action: "complete", job_id, summary })`, and then `syzygy_wait` to collect external results.

## 3. Respect Usage Guardrails & Concurrency Safety

- Never bypass Syzygy's usage limit (`bypass_limit: true`) unless the user explicitly asks to override the limit for that run. If a dispatch is blocked by the usage limit, report the exact reason to the user.
- When dispatching multiple concurrent `workspace-write` jobs, ensure their target files/directories do not overlap, or set `worktree: true` on Codex jobs to isolate writes.
- Always route Codex and DSH calls through `syzygy_hub` — never bypass with raw shell `codex exec` or `dsh --profile headless`.
