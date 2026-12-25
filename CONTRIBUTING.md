# Contributing to Syzygy

Contributions, bug reports, and new CLI Agent adapters are very welcome!

## Adding a New Agent Adapter

Syzygy is built around a clean `AgentAdapter` interface so external CLI agents (such as **Gemini CLI**, **OpenCode**, or **Aider**) can be integrated without rewriting the orchestration core or dashboard layout.

> **Note:** Claude Code is not supported.

### 3-Step Integration Guide

1. **Create an adapter under `src/adapters/<your-agent>/`** implementing `AgentAdapter` from `src/adapters/base.ts`:
   - `syncActiveJobs()` — Poll or synchronize live telemetry while subprocesses run.
   - `getHealthSnapshot(guard, forceRefresh)` — Report binary availability, available models, and quota/usage status.
   - `checkUsageLimit(guard, forceRefresh)` — Enforce quota percentage or spend limits when enabled.
   - `dispatch(opts)` / `resume(opts)` / `waitForJob(jobId, timeoutMs)` / `cancel(jobId)`.
   - *(Optional)* `listLocalSessions()` / `deleteLocalSessions(ids)` for local session cleanup.
2. **Register the adapter** in `src/adapters/registry.ts` and expose its ID in `src/types.ts` & `src/settings.ts`.
3. **Add UI support** in `src/ui/app.ts`, `src/ui/i18n.ts`, and `scripts/guard-agent-exec.mjs` (if you want the `PreToolUse` hook to redirect raw CLI calls through Syzygy).

## Local Development

```bash
npm install
npm run typecheck
npm run build
```

For fast UI iteration without restarting the MCP server, you can point `SYZYGY_UI_HTML` to your freshly built `dist/ui.html` (the server reloads `ui.html` on every view open).

## Pull Request Checklist

- [ ] `npm run typecheck` passes with zero errors
- [ ] `npm run build` produces clean `dist/server.mjs` and `dist/ui.html`
- [ ] Both `简体中文` and `English` UI strings are updated in `src/ui/i18n.ts`
- [ ] No personal paths, credentials, or local `plugin_data/` files are committed
