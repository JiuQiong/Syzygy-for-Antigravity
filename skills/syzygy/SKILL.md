---
name: syzygy
description: >-
  ONLY activate when the user explicitly asks to use Syzygy, Codex, DeepSeek Harness (DSH),
  OpenCode, Grok Build, Muse Code, ZCode, Kimi Work, Qoder, Hermes, Cursor CLI, MiniMax Code,
  multi-agent parallel dispatch, or High/Medium/Low complexity-based agent routing, or asks to
  open/manage the Syzygy monitor dashboard. Never invoke external agents proactively.
---

# Syzygy Multi-Agent Orchestration Workflow (v2.0)

> **Explicit Opt-In Rule**: Only invoke external CLI agents when the user explicitly asks to use
> Syzygy, a supported external agent, or multi-agent routing. External agents must be manually
> registered in Syzygy Settings first. Claude Code is not supported.

## Standard Workflow (Auto-Opens Side Pane)

1. **Inspect saved registration, routing & limit config** (when user didn't hard-specify an agent):
   - Call `syzygy_get_config()` to see which agents are manually registered, whether the user configured `complexity` (High / Medium / Low) or `fixed` default agent, and current usage limit status.
2. **Classify complexity (if `complexity` mode and user didn't specify)**:
   - Do a quick project/task comprehension:
     - `high`: deep design, architecture, thinking, tricky debugging, deep review.
     - `medium`: balanced multi-file feature implementation, module refactoring, integration with trade-offs.
     - `low`: clear-target execution (coding, documentation, tests, structured local edits).
3. **Dispatch asynchronously (`wait: false`)**:
   - Single or dual-parallel task: `syzygy_dispatch({ prompt, title, cwd, agent: "auto" | "<agent>" | "<agent1>+<agent2>", complexity, routing_reason, permission_mode, wait: false })`.
   - Multiple concurrent tasks: `syzygy_dispatch_batch({ batch_title, cwd, tasks: [...] })`.
4. **IMMEDIATELY auto-open the Syzygy side pane (REQUIRED)**:
   - Call `open_syzygy_monitor({ job_id })` or `open_syzygy_monitor({ batch_id })` right after dispatching or resuming (BEFORE `syzygy_wait`) so Antigravity automatically opens and focuses the Syzygy side pane.
5. **Execute host tasks & wait for external results**:
   - If any resolved job is assigned to `antigravity`, perform that work yourself and finalize it with `syzygy_host_task({ action: "complete", job_id, summary, file_changes })`.
   - Call `syzygy_wait({ job_id })` or `syzygy_wait({ batch_id })` to gather external results, commands, file changes, token usage, and cache hit rates.
6. **Follow-up / Cache Reuse**:
   - Use `syzygy_resume({ job_id, prompt, wait: false })`, immediately followed by `open_syzygy_monitor({ job_id })` and `syzygy_wait({ job_id })`.
7. **Cancellation**:
   - Call `syzygy_cancel({ job_id })` or `syzygy_cancel({ batch_id })`.
