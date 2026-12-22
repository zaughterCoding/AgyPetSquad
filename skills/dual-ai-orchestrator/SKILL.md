---
name: dual-ai-orchestrator
description: >-
  Orchestrate multi-AI software engineering with Gemini (Antigravity) as the
  lead architect and reviewer, delegating primary coding/backend/logic/testing
  tasks to Codex (`codex exec`) and frontend/UI/UX design tasks to Claude
  (`claude -p`). Always checks Claude activation, prompts the user for model
  and reasoning effort for both AIs before starting, snapshots 5h/7d quotas
  before and after the task, and reports
  consumption and remaining quotas upon completion.
---

# Dual-AI Orchestrator (Gemini Master + Codex Primary + Claude Frontend)

Use this skill when Gemini (Antigravity) acts as the **Lead Architect & Reviewer**, breaking down tasks and delegating:
- **Codex (`codex exec`)**: Primary implementation engine — architecture scaffolding, backend/core logic, APIs, data processing, scripts, tests, and bug fixes.
- **Claude (`claude -p`)**: Frontend & design specialist — UI/UX layout, visual design, CSS/Tailwind styling, frontend components, and interactive polish.

---

## Step 0: Pre-flight Activation Check & Pre-Task Quota Snapshot

Before asking for task breakdown or dispatching any worker:

1. **Snapshot 5h / 7d quotas & check Claude activation** using the bundled script ([quota-tracker.mjs](./scripts/quota-tracker.mjs), next to this file; it bypasses caches for real-time accuracy):

```powershell
$quotaScript = "$env:USERPROFILE\.gemini\config\plugins\agy-pet-squad\skills\dual-ai-orchestrator\scripts\quota-tracker.mjs"
$snapshotFile = "<SCRATCH_DIR>\quota-before.json"
node $quotaScript snapshot $snapshotFile
```

2. **Check Claude Activation (CRITICAL)**:
   - Inspect `claude.activated` in the JSON output.
   - If `claude.activated` is `false` (`status` is `no_credentials`, `expired`, or HTTP 401/403 `api_error`), **STOP immediately and remind the user to activate/refresh Claude first** (e.g., run `claude` in a terminal to sign in / refresh OAuth credentials). Do not proceed with Claude tasks until the user confirms activation, then re-run `snapshot`.
   - If `status` is `renewable`, Claude is signed in and only its short-lived token has lapsed. **Dispatch normally** and do not ask the user to sign in: `claude -p` renews the token by itself. Report the starting quota as unavailable.

3. **Check Codex Auth & Subscription Guard**:
   - Resolve `$codex` (preferring newest Codex desktop binary, then `PATH`, then VS Code extension) and verify login status:
     ```powershell
     $codex = Get-ChildItem "$env:LOCALAPPDATA\OpenAI\Codex\bin" -Recurse -Filter "codex.exe" -ErrorAction SilentlyContinue |
         Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
     if (-not $codex) {
         $codex = (Get-Command codex -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
     }
     if (-not $codex) {
         $codex = Get-ChildItem "$env:USERPROFILE\.vscode\extensions\openai.chatgpt-*" -Recurse -Filter "codex.exe" -ErrorAction SilentlyContinue |
             Select-Object -First 1 -ExpandProperty FullName
     }
     Remove-Item Env:OPENAI_API_KEY -ErrorAction SilentlyContinue
     & $codex login status
     ```
   - Expected output: `Logged in using ChatGPT`. If not, ask the user to run `codex login`.

4. **Record & Display Pre-Task Baseline**:
   - Note the pre-task `fiveHour` and `sevenDay` `usedPercent` / `remainingPercent` for both Codex and Claude, and briefly show the user the starting quota baseline.

---

## Step 1: Ask User for Model & Reasoning Effort (Mandatory)

**Every time before starting a task**, ask the user what **model** and **reasoning effort** they want to use for **Codex** and **Claude** respectively (show current defaults read from `~/.codex/config.toml` and `~/.claude/settings.json` in the `snapshot` output so the user can easily keep or override them).

- **Codex options** (passed via `-m "<MODEL>"` and `-c model_reasoning_effort="<EFFORT>"`):
  - Models: any model the installed Codex CLI supports, or keep the current config default
  - Effort levels: `low`, `medium`, `high`, `xhigh`
- **Claude options** (passed via `--model "<MODEL>"` and `--effort "<EFFORT>"`):
  - Models: e.g. `sonnet`, `opus`, `haiku`, or full model name / keep default
  - Effort levels: `low`, `medium`, `high`, `max`

Wait for the user's confirmation before dispatching any worker.

---

## Step 2: Task Breakdown & Delegation Strategy (Gemini Master)

As the Master Agent:
1. Clarify requirements, shared contracts (API endpoints, TypeScript types, component props, file boundaries), and acceptance criteria.
2. Partition the work cleanly to avoid file-edit conflicts:
   - **Assign to Codex (Majority of work)**: Core business logic, backend/server code, database/state management, CLI/scripts, shared types, integration, and unit/integration tests.
   - **Assign to Claude (Frontend design)**: UI/UX architecture, page/component styling, CSS/Tailwind, layout, responsive design, and visual polish.
3. Sequence dependencies sensibly (e.g., have Codex define backend/shared types first, or establish a shared contract upfront so both can work cleanly without overwriting each other's files).
4. **Live Floating Overlay Sync (`agy-pet-squad`, when available)**:
   If the `agy-pet-squad_squad` MCP tools are available, keep the resident Gemini pet & summonable companions (`codex`, `claude`, `deepseek`) synchronized at every milestone (non-blocking — never fail the workflow if the plugin is disabled). **Always pass `workspacePath` (or `project`) on every call** so concurrent projects stay strictly isolated on the pet HUD:
   - **After task breakdown**: call `workflow_start` with `{ workspacePath, title, tasks: [{ id, title, assignee, detail }], activity }` so the full checklist loads on Gemini's panel and Gemini enters `planning`.
   - **Before dispatching Codex / Claude / DeepSeek**: call `workflow_handoff` with `{ workspacePath, from: "gemini", to: "codex" | "claude" | "deepseek", summary, taskId, artifact, toStatus, toActivity }` (automatically summons the companion onto stage with a working pose such as `writing` / `drawing` / `deepthink`) and `workflow_update_task` with `{ workspacePath, taskId, status: "in_progress" }`.
   - **When handing off between companions**: call `workflow_handoff` with `{ workspacePath, from, to, summary, taskId, artifact }`.
   - **When a worker returns for review**: call `workflow_handoff` with `{ workspacePath, from, to: "gemini", summary, taskId }` and `workflow_update_task` with `{ workspacePath, taskId, status: "review" }`.
   - **When a task completes or hits a blocker**: call `workflow_update_task` (`done` / `blocked`). Completed companions celebrate and auto-dismiss after the configured delay.
   - **After final acceptance**: call `workflow_finish` with `{ workspacePath, summary, markAllDone: true }` so the squad celebrates and returns to Gemini resident mode.

---

## Step 3: Dispatch Workers (Subscription Quota Only)

Always clear API key environment variables in the PowerShell session so both CLIs strictly consume subscription quotas (ChatGPT plan and Claude Pro/Max):

### Dispatching Codex (`codex exec`)
```powershell
Remove-Item Env:OPENAI_API_KEY -ErrorAction SilentlyContinue
$prompt = @"
<Clear task specification, target files, shared contracts, constraints, and expected verification>
"@
$prompt | & $codex exec -m "<CODEX_MODEL>" -c model_reasoning_effort="<CODEX_EFFORT>" -C "<WORKSPACE_DIR>" -s workspace-write -o "<SCRATCH_DIR>\codex-out.md" -
```
*(Omit `-m` or `-c` only if the user explicitly chose to keep `~/.codex/config.toml` defaults; add `--skip-git-repo-check` if `<WORKSPACE_DIR>` is not a git repo.)*

### Dispatching Claude (`claude -p`)
```powershell
$claude = (Get-Command claude -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
if (-not $claude) { $claude = "$env:APPDATA\npm\claude.ps1" }

Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
Remove-Item Env:ANTHROPIC_AUTH_TOKEN -ErrorAction SilentlyContinue
Push-Location "<WORKSPACE_DIR>"
try {
    $prompt = @"
<Clear frontend/UI design specification, target files, design constraints, and API/type contracts>
"@
    $prompt | & $claude -p --model "<CLAUDE_MODEL>" --effort "<CLAUDE_EFFORT>" --permission-mode acceptEdits --output-format json
} finally {
    Pop-Location
}
```
*(Save the returned `session_id` in case follow-up iterations are needed. For long-running commands, use `WaitMsBeforeAsync: 10000` and `NotificationTimeoutSeconds: 300`.)*

---

## Step 4: Independent Review, Testing & Iteration (Gemini Master)

After workers finish, **always** verify independently:
1. Inspect `git status` and `git diff` (or read modified files directly) to ensure Codex and Claude stayed within scope and integrated cleanly.
2. Run tests, linter, typecheck, and build commands yourself.
3. If issues are found, resume the responsible worker with targeted feedback using the same model and effort settings:
   - Codex: `& $codex exec resume --last -m "<CODEX_MODEL>" -c model_reasoning_effort="<CODEX_EFFORT>" -C "<WORKSPACE_DIR>" -s workspace-write -o "<SCRATCH_DIR>\codex-out.md" -`
   - Claude: `& $claude -p --resume "<SESSION_ID>" --model "<CLAUDE_MODEL>" --effort "<CLAUDE_EFFORT>" --permission-mode acceptEdits --output-format json`

---

## Step 5: Post-Task Quota Comparison & Final Report

Once all acceptance criteria pass:

1. **Capture post-task quotas and compute diff**:
```powershell
node $quotaScript report "<SCRATCH_DIR>\quota-before.json"
```

2. **Report to the user**:
   - Summary of completed work and verification results.
   - **Codex Quota Report**:
     - **5h window**: consumed `deltaUsedPercent%` during this task (`before% -> after%`), remaining `remainingPercent%` (note `resetsAt`, or if `windowReset: true`, explain that the 5h window reset mid-task).
     - **7d (Weekly) window**: consumed `deltaUsedPercent%`, remaining `remainingPercent%` (note `resetsAt`).
   - **Claude Quota Report**:
     - **5h window**: consumed `deltaUsedPercent%` during this task (`before% -> after%`), remaining `remainingPercent%` (note `resetsAt`, or `windowReset: true`).
     - **7d (Weekly) window**: consumed `deltaUsedPercent%`, remaining `remainingPercent%` (note `resetsAt`).
