# Contributing to Syzygy

Contributions, bug reports, and new CLI Agent adapters are very welcome!

## Adding a New Agent Adapter

Syzygy supports two integration paths depending on how deep the local telemetry is:

> **Note:** Claude Code is not supported.

### Option A: Fast Declarative CLI Profile (Recommended for Standard Headless CLIs)

1. Add the agent ID to `GENERIC_CLI_AGENT_IDS` in `src/types.ts`.
2. Add a `CliAgentProfile` entry in `src/adapters/generic-cli/profiles.ts` (binary candidates, env override, headless CLI args, resume args, curated models).
3. Add badge colors in `src/ui/styles.css` and short/full fallback names in `src/ui/app.ts`.

### Option B: Custom `AgentAdapter` (For Native Quota, Billing Ledgers, or Local Session Cleanup)

1. Create an adapter under `src/adapters/<your-agent>/` implementing `AgentAdapter` from `src/adapters/base.ts`:
   - `syncActiveJobs()` — Poll or synchronize live telemetry while subprocesses run.
   - `getHealthSnapshot(guard, forceRefresh, registered)` — Report binary detection, available models, and quota/usage status.
   - `checkUsageLimit(guard, forceRefresh)` — Enforce quota percentage, spend, or daily usage caps when enabled.
   - `dispatch(opts)` / `resume(opts)` / `waitForJob(jobId, timeoutMs)` / `cancel(jobId)`.
   - *(Optional)* `listLocalSessions()` / `deleteLocalSessions(ids)` for local session cleanup.
2. Add the adapter to the catalog in `src/adapters/registry.ts` (never auto-register external agents by default) and expose its ID in `src/types.ts` & `src/settings.ts`.
3. Update `src/ui/app.ts`, `src/ui/i18n.ts`, and `scripts/guard-agent-exec.mjs` (if redirecting raw CLI calls through Syzygy).

## Local Development

```bash
npm install
npm run typecheck
npm run build
npm test
```

For fast UI iteration without restarting the MCP server, you can point `SYZYGY_UI_HTML` to your freshly built `dist/ui.html` (the server reloads `ui.html` on every view open).

## Pull Request Checklist

- [ ] `npm run typecheck` passes with zero errors
- [ ] `npm run build` produces clean `dist/server.mjs` and `dist/ui.html`
- [ ] `npm test` passes all smoke tests
- [ ] Both `简体中文` and `English` UI strings are updated in `src/ui/i18n.ts`
- [ ] No personal paths, credentials, or local `plugin_data/` files are committed
