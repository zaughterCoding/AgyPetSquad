---
name: claude-bridge
description: >-
  Delegate concrete coding, refactoring, and implementation tasks to the local
  official Anthropic Claude Code CLI (`claude -p`) as a sub-agent while acting
  as the lead architect and reviewer. Use when the user wants Antigravity to
  handle design/planning/acceptance and Claude Code to execute code changes
  using their Claude Pro/Max subscription quota.
---

# Claude Bridge (Master-Worker Workflow)

Use this skill when acting as the **Master Agent** (requirements, architecture, task breakdown, code review, and final acceptance) while delegating concrete code implementation to the local **Claude Code CLI** (`claude -p`).

## 1. Locate `claude` and Enforce Subscription Quota

Resolve the official `claude` binary:

```powershell
$claude = (Get-Command claude -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
if (-not $claude) {
    $claude = "$env:APPDATA\npm\claude.ps1"
}
```

### Mandatory Auth & Quota Guard
Before dispatching work, ensure Claude Code uses the user's **Claude subscription** (`~/.claude/.credentials.json`) and **never** API key billing:
1. Clear API key env vars in the current PowerShell process:
   ```powershell
   Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
   Remove-Item Env:ANTHROPIC_AUTH_TOKEN -ErrorAction SilentlyContinue
   ```
2. Verify `~/.claude/.credentials.json` exists. If missing, ask the user to run `claude` in a terminal to sign in.

## 2. Master-Worker Execution Loop

### Phase 1: Design & Scope (Master)
- Discuss requirements, architecture, constraints, and acceptance criteria with the user.
- Break the work into clear, self-contained implementation tasks.

### Phase 2: Dispatch to Claude Code (`claude -p`)
Run inside `<WORKSPACE_DIR>` using `-p` (non-interactive print mode) and `--output-format json` (which returns `session_id` and `result`):

```powershell
Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
Remove-Item Env:ANTHROPIC_AUTH_TOKEN -ErrorAction SilentlyContinue
Push-Location "<WORKSPACE_DIR>"
try {
    $prompt = @"
<Clear task specification, target files, constraints, and expected verification>
"@
    $prompt | & $claude -p --permission-mode acceptEdits --output-format json
} finally {
    Pop-Location
}
```

Key flags:
- `-p, --print`: Non-interactive single-run mode.
- `--permission-mode acceptEdits`: Auto-accept file edits within the workspace (`plan` for read-only analysis).
- `--output-format json`: Structured output containing `session_id` and `result`.
- `--no-session-persistence`: Optional for one-off read-only queries.

For non-trivial tasks, run via `run_command` with `WaitMsBeforeAsync: 10000` and `NotificationTimeoutSeconds: 300`.

### Phase 3: Review & Acceptance (Master)
After Claude Code finishes, **always** verify independently:
1. Check `git status` and `git diff` (or inspect modified files directly with `read_file`).
2. Run the project's tests, linter, or build commands yourself.

### Phase 4: Iterate (`claude -p --resume`)
If tests fail or code review finds issues, resume the same Claude session with `session_id` (or `-c` for most recent in that directory):

```powershell
Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
Remove-Item Env:ANTHROPIC_AUTH_TOKEN -ErrorAction SilentlyContinue
Push-Location "<WORKSPACE_DIR>"
try {
    "Fix the following issues found during review: ..." | & $claude -p --resume "<SESSION_ID>" --permission-mode acceptEdits --output-format json
} finally {
    Pop-Location
}
```

Re-run verification until all acceptance criteria pass, then report the final verified result to the user.

## 3. Live Floating Overlay Sync (`agy-pet-squad`, when available)

If the `agy-pet-squad_squad` MCP tools are available, report key milestones (**always passing `workspacePath` or `project`** so multi-project workflows stay isolated) so Gemini summons Claude onto stage and keeps task progress live. This is non-blocking: never fail the work because the overlay is unavailable.
- **Plan ready**: call `workflow_start` with `{ workspacePath, title, tasks }` (`assignee`: `"gemini"` or `"claude"`).
- **Dispatch to Claude**: call `workflow_handoff` (`{ workspacePath, from: "gemini", to: "claude", toStatus: "drawing", summary, taskId, artifact }`) so Claude is summoned in working pose, and mark the task `in_progress`.
- **Claude returns for review**: call `workflow_handoff` (`{ workspacePath, from: "claude", to: "gemini", summary, taskId }`) and mark the task `review`.
- **All acceptance checks pass**: call `workflow_finish` (`{ workspacePath, summary, markAllDone: true }`) so both celebrate and Claude auto-dismisses after the configured delay.
