# FAILED_CALLS.md

A log of tool calls that failed, from any agent (Claude Code or a local model run through the harness). It shows what agents ask for that the harness cannot do yet, so we can extend its tools in a later task. See "Failed tool calls" in `AGENTS.md`.

Append one row per failure, newest last. Do not edit or delete old rows. If the same call fails again, add a new row.

| Date (UTC) | Agent | Tool | What it tried | Error | Kind | Follow-up |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-07 | claude (Sonnet 5.5) | git_read | `status`, with the arguments sent as a bare array | tool arguments were not a valid JSON object | mistake | |
| 2026-12-07 | claude (Sonnet 5.5) | gh_read | `pr view 202 --comments --json ...` | specify only one of --comments or --json | mistake | |
| 2026-12-07 | claude (Sonnet 5.5) | gh_write | `pr merge 202 --squash` | not mergeable: the base branch policy prohibits the merge (review required) | denied | |
| 2026-12-07 | claude (Sonnet 5.5) | gh_write | `pr merge 202 --squash --auto` | Auto merge is not allowed for this repository | denied | |
| 2026-12-07 | claude (Sonnet 5.5) | gh_read | `repo view --json autoMergeAllowed` | Unknown JSON field: "autoMergeAllowed" | mistake | |
| 2026-12-07 | claude (Sonnet 5.5) | git_write | `switch -c docs/failed-calls-log origin/main` | git -c is not allowed (it changes where git works, runs another program, skips checks or discards work) | gap | |
| 2026-12-07 | claude (Sonnet 5.5) | grep | called with no pattern (arguments left outside `arguments`), twice | invalid regular expression: "pattern" must be a string | mistake | |
| 2026-12-10 | claude (Sonnet 5.5) | write_file | scratch script in the system temp folder | path is outside the working directory | gap | |
| 2026-12-10 | claude (Sonnet 5.5) | git_read | called with no `args` | "args" must be a list of 1 to 40 strings | mistake | |
| 2026-12-11 | claude (Sonnet 5.5) | gh_write | `issue create` with a body of about 2,400 characters | every item in "args" must be a string of at most 2000 characters | gap | #191 |

## Columns

- **Date**: ISO date, for example `2026-12-07`.
- **Agent**: who made the call, for example `claude-code` or the local model name.
- **Tool**: the tool name, for example `run_command`, `git_read`, `gh_write`.
- **What it tried**: the command or arguments, short. Leave out secrets, tokens and the contents of `.env`.
- **Error**: the first line of the error, short.
- **Kind**:
  - `gap`: the harness cannot do this (a command or flag is not allowed, a tool is missing, a path is out of reach). These drive new capabilities.
  - `denied`: the user or a guardrail refused it on purpose. Log it, but it is not a gap.
  - `mistake`: the agent got the call wrong (bad arguments, wrong syntax) and a corrected call worked.
  - `env`: the machine or network was at fault (timeout, missing program).
- **Follow-up**: an issue number such as `#191` once one covers it, otherwise leave blank.

When enough `gap` rows pile up, group them into an issue (see #185 and #191 for examples) and fill in the Follow-up column.
