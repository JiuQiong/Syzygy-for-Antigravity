---
name: New Agent Adapter Request
about: Request integration for a new CLI coding agent (e.g., Gemini CLI, OpenCode, Aider; Claude Code is not supported)
title: "[Adapter] Support for <Agent Name>"
labels: enhancement
---

## Target Agent
- Agent Name & CLI binary: (e.g., Gemini CLI / `gemini`, OpenCode / `opencode`)
- Headless / JSON event stream command (if known): (e.g., `<cli> --json`)

> Note: Claude Code is not supported.

## Desired Telemetry & Controls
- [ ] Real-time command & tool execution stream
- [ ] Per-step token usage & prompt cache hit rate
- [ ] Session resume (`--resume` / `--session-id`)
- [ ] Quota / cost usage guardrails
- [ ] Model & thinking effort selection

## Additional Context
Links to CLI documentation or sample JSON output.
