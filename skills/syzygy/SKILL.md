---
name: syzygy
description: >-
  ONLY activate when the user explicitly asks to use Syzygy, Codex, DeepSeek Harness (DSH),
  multi-agent parallel dispatch, or High/Low complexity-based agent routing, or asks to open/manage
  the Syzygy monitor dashboard. Never invoke external agents proactively.
---

# Syzygy Multi-Agent Orchestration Workflow

> **Explicit Opt-In Rule**: Only invoke external CLI agents (`codex` / `dsh`) when the user
> explicitly asks to use Syzygy, Codex, DSH, or multi-agent routing.

## Standard Workflow

1. **Inspect saved routing & limit config** (when user didn't hard-specify an agent):
   - Call `syzygy_get_config()` to see whether the user configured `complexity` (High/Low) or `fixed` default agent, plus current usage limit guard status.
2. **Classify complexity (if `complexity` mode and user didn't specify)**:
   - Do a quick project/task comprehension:
     - `high`: deep design, architecture, thinking, tricky debugging, deep review.
     - `low`: clear-target execution (coding, documentation, tests, structured edits).
3. **Dispatch asynchronously**:
   - Single task / auto-routed task: `syzygy_dispatch({ prompt, title, cwd, agent: "auto" | "codex" | "dsh" | "antigravity" | "codex+dsh", complexity, routing_reason, permission_mode, wait: false })`.
   - Multiple concurrent tasks (e.g., High + Low parallel split, Dual Review, Parallel Arena): `syzygy_dispatch_batch({ batch_title, cwd, tasks: [...] })`.
   - If any resolved job is assigned to `antigravity`, perform that work yourself and finalize it with `syzygy_host_task({ action: "complete", job_id, summary, file_changes })`.
4. **Open the live Argus monitor**:
   - Call `open_syzygy_monitor({ job_id })` or `open_syzygy_monitor({ batch_id })` right after dispatching external tasks.
5. **Wait & synthesize**:
   - Call `syzygy_wait({ job_id })` or `syzygy_wait({ batch_id })` to gather results, commands, file changes, token usage, and cache hit rates.
6. **Follow-up / Cache Reuse**:
   - Use `syzygy_resume({ job_id, prompt })` when iterating on an existing Codex or DSH job so prompt caches are reused.
7. **Cancellation**:
   - Call `syzygy_cancel({ job_id })` or `syzygy_cancel({ batch_id })`.
