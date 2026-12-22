---
name: codex-bridge
description: >-
  Delegate concrete coding, refactoring, and implementation tasks to the local
  official OpenAI Codex CLI (`codex exec`) as a sub-agent while acting as the
  lead architect and reviewer. Use when the user wants Antigravity to handle
  design/planning/acceptance and Codex to execute code changes using their
  ChatGPT subscription quota.
---

# Codex Bridge (Master-Worker Workflow)

Use this skill when acting as the **Master Agent** (requirements, architecture, task breakdown, code review, and final acceptance) while delegating concrete code implementation to the local **OpenAI Codex CLI** (`codex exec`).

## 1. Locate `codex.exe` and Enforce ChatGPT Subscription Quota

Always resolve the official `codex` binary dynamically (preferring newest Codex desktop binary, then `PATH`, falling back to the VS Code OpenAI ChatGPT extension):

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
```

### Mandatory Auth & Quota Guard
Before dispatching work, ensure Codex uses the user's **ChatGPT subscription** and **never** API billing:
1. Clear `OPENAI_API_KEY` in the current PowerShell process:
   ```powershell
   Remove-Item Env:OPENAI_API_KEY -ErrorAction SilentlyContinue
   ```
2. Verify login status:
   ```powershell
   & $codex login status
   ```
   Expected output: `Logged in using ChatGPT`. If not, stop and ask the user to sign in via `codex login`.

## 2. Master-Worker Execution Loop

### Phase 1: Design & Scope (Master)
- Discuss requirements, architecture, constraints, and acceptance criteria with the user.
- Break the work into clear, self-contained implementation tasks.

### Phase 2: Dispatch to Codex (`codex exec`)
Pass a concise, unambiguous prompt via stdin (recommended for multi-line prompts) or argument:

```powershell
Remove-Item Env:OPENAI_API_KEY -ErrorAction SilentlyContinue
$prompt = @"
<Clear task specification, target files, constraints, and expected verification>
"@
$prompt | & $codex exec -C "<WORKSPACE_DIR>" -s workspace-write -o "<OUTPUT_FILE>" -
```

Key flags:
- `-C <DIR>`: Set the project working root.
- `-s workspace-write`: Allow file edits within the workspace sandbox (`read-only` for pure analysis).
- `-o <FILE>`: Write Codex's final message to a file for clean inspection (e.g. in the conversation scratch directory).
- `--skip-git-repo-check`: Add only when `<DIR>` is not yet a Git repository.
- `--json`: Optional, when structured JSONL event logs are needed.

For non-trivial tasks, run via `run_command` with `WaitMsBeforeAsync: 10000` and `NotificationTimeoutSeconds: 300` so long-running executions complete cleanly in the background.

### Phase 3: Review & Acceptance (Master)
After Codex finishes, **always** verify independently:
1. Check `git status` and `git diff` (or inspect modified files directly with `read_file`).
2. Run the project's tests, linter, or build commands yourself.
3. Read `<OUTPUT_FILE>` to review Codex's summary against actual file changes.

### Phase 4: Iterate (`codex exec resume`)
If tests fail or code review finds issues, send targeted feedback to the same Codex session instead of starting from scratch:

```powershell
Remove-Item Env:OPENAI_API_KEY -ErrorAction SilentlyContinue
"Fix the following issues found during review: ..." | & $codex exec resume --last -C "<WORKSPACE_DIR>" -s workspace-write -o "<OUTPUT_FILE>" -
```

Re-run verification until all acceptance criteria pass, then report the final verified result to the user.

## 3. Live Floating Overlay Sync (`agy-pet-squad`, when available)

If the `agy-pet-squad_squad` MCP tools are available, report key milestones (**always passing `workspacePath` or `project`** so multi-project workflows stay isolated) so Gemini summons Codex onto stage and keeps task progress live:
- **Plan ready**: call `workflow_start` with `{ workspacePath, title, tasks }` (`assignee`: `"gemini"` or `"codex"`).
- **Dispatch to Codex**: call `workflow_handoff` (`{ workspacePath, from: "gemini", to: "codex", toStatus: "writing", summary, taskId, artifact }`) so Codex is summoned in working pose, and mark the task `in_progress`.
- **Codex returns for review**: call `workflow_handoff` (`{ workspacePath, from: "codex", to: "gemini", summary, taskId }`) and mark the task `review`.
- **All acceptance checks pass**: call `workflow_finish` (`{ workspacePath, summary, markAllDone: true }`) so both celebrate and Codex auto-dismisses after the configured delay.
