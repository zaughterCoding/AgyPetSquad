import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { WorkflowStore } from '../shared/workflow-store.mjs';
import { SettingsStore } from '../shared/settings-store.mjs';
import { startServer } from '../sidecars/overlay/main.mjs';
import {
  SessionActivityWatcher, classifyClaudeTool, classifyCodexTool,
} from '../sidecars/overlay/session-watcher.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-workflow-watcher-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return {
    dir,
    store: new WorkflowStore(dir),
    settingsStore: new SettingsStore(dir),
    codexHome: path.join(dir, 'codex'),
    claudeHome: path.join(dir, 'claude'),
  };
}

function appendJsonl(file, ...entries) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, entries.map((entry) => JSON.stringify(entry) + '\n').join(''));
  return file;
}

async function* stateEvents(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      for (let split = buffer.indexOf('\n\n'); split !== -1; split = buffer.indexOf('\n\n')) {
        const chunk = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        const data = chunk.split('\n').filter((line) => line.startsWith('data: ')).map((line) => line.slice(6)).join('\n');
        if (data) yield JSON.parse(data);
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function nextState(events, predicate = () => true) {
  while (true) {
    const { value, done } = await events.next();
    if (done) break;
    if (predicate(value)) return value;
  }
  throw new Error('SSE stream ended before matching state');
}

test('classifies Codex and Claude tool calls into matching pet poses', () => {
  assert.equal(classifyCodexTool('exec', 'pytest tests/test_e1.py').status, 'running');
  assert.equal(classifyCodexTool('exec', 'rg "TODO" src').status, 'searching');
  assert.equal(classifyCodexTool('exec', 'Get-Content README.md').status, 'reading');
  assert.equal(classifyCodexTool('apply_patch', '*** Update File').status, 'writing');
  assert.equal(classifyClaudeTool('Edit').status, 'drawing');
  assert.equal(classifyClaudeTool('Read').status, 'reading');
  assert.equal(classifyClaudeTool('Grep').status, 'searching');
  assert.equal(classifyClaudeTool('Bash').status, 'running');
});

test('summons Codex on codex_exec dispatch, tracks tool poses, completes, and re-summons on resume', async (t) => {
  const { store, settingsStore, codexHome, claudeHome } = fixture(t);
  settingsStore.update({ autoDismissSec: 5 });
  let clock = Date.now();
  let changeCount = 0;
  const watcher = new SessionActivityWatcher({
    store,
    settingsStore,
    codexHome,
    claudeHome,
    pollIntervalMs: 60_000,
    now: () => clock,
    onChange: () => { changeCount += 1; },
  });
  t.after(() => watcher.close());

  const oldFile = appendJsonl(
    path.join(codexHome, 'sessions', '2026', '12', '20', 'old-exec.jsonl'),
    { type: 'session_meta', payload: { originator: 'codex_exec', source: 'exec', cwd: 'e:\\work\\old-project' } },
    { type: 'event_msg', payload: { type: 'task_started', turn_id: 'old-1' } },
    { type: 'event_msg', payload: { type: 'task_complete', turn_id: 'old-1' } },
  );
  await watcher.start();
  assert.equal(store.read().agents.codex.summoned, false);
  assert.equal(changeCount, 0);

  const liveFile = appendJsonl(
    path.join(codexHome, 'sessions', '2026', '12', '20', 'live-exec.jsonl'),
    { type: 'session_meta', payload: { originator: 'codex_exec', source: 'exec', cwd: 'e:\\work\\projectResearch' } },
    { type: 'event_msg', payload: { type: 'task_started', turn_id: 'turn-1' } },
  );
  await watcher.poll();

  let state = store.read();
  assert.equal(state.activeProjectId, 'projectresearch');
  assert.equal(state.agents.codex.summoned, true);
  assert.equal(state.agents.codex.status, 'thinking');
  assert.equal(state.agents.codex.source, 'session-watcher');
  assert.equal(state.activeHandoff?.from, 'gemini');
  assert.equal(state.activeHandoff?.to, 'codex');

  appendJsonl(liveFile, {
    type: 'response_item',
    payload: { type: 'custom_tool_call', name: 'exec', input: 'pytest tests/test_e1.py' },
  });
  clock += 1000;
  await watcher.poll();
  state = store.read('projectresearch');
  assert.equal(state.agents.codex.status, 'running');

  appendJsonl(liveFile, {
    type: 'response_item',
    payload: { type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch' },
  });
  clock += 1000;
  await watcher.poll();
  state = store.read('projectresearch');
  assert.equal(state.agents.codex.status, 'writing');

  appendJsonl(liveFile, { type: 'event_msg', payload: { type: 'task_complete', turn_id: 'turn-1' } });
  clock += 1000;
  await watcher.poll();
  state = store.read('projectresearch');
  assert.equal(state.agents.codex.status, 'done');
  assert.ok(state.agents.codex.dismissAt);
  assert.equal(state.activeHandoff?.from, 'codex');
  assert.equal(state.activeHandoff?.to, 'gemini');
  assert.equal(state.agents.gemini.status, 'reviewing');

  // After autoDismiss delay, Gemini returns to idle when no companions are active.
  clock += 6000;
  await watcher.poll();
  assert.equal(store.read('projectresearch').agents.gemini.status, 'idle');

  // Resuming an already-seeded historical exec session wakes Codex back up.
  appendJsonl(oldFile, { type: 'event_msg', payload: { type: 'task_started', turn_id: 'old-2' } });
  clock += 1000;
  await watcher.poll();
  state = store.read('old-project');
  assert.equal(state.agents.codex.summoned, true);
  assert.equal(state.agents.codex.status, 'thinking');
});

test('summons Claude only on sdk-cli dispatch and ignores desktop/interactive sessions', async (t) => {
  const { store, settingsStore, codexHome, claudeHome } = fixture(t);
  settingsStore.update({ autoDismissSec: 5 });
  let clock = Date.now();
  const watcher = new SessionActivityWatcher({
    store,
    settingsStore,
    codexHome,
    claudeHome,
    pollIntervalMs: 60_000,
    now: () => clock,
  });
  t.after(() => watcher.close());
  await watcher.start();

  // Standalone desktop & interactive CLI sessions for both Codex and Claude must be ignored.
  appendJsonl(
    path.join(codexHome, 'sessions', '2026', '12', '20', 'desktop.jsonl'),
    { type: 'session_meta', payload: { originator: 'Codex Desktop', source: 'vscode', cwd: 'e:\\work\\desktop-codex' } },
    { type: 'event_msg', payload: { type: 'task_started', turn_id: 'd-1' } },
  );
  appendJsonl(
    path.join(claudeHome, 'projects', 'desktop-proj', 'desktop.jsonl'),
    { type: 'user', entrypoint: 'claude-desktop', cwd: 'e:\\work\\desktop-claude', message: { role: 'user', content: 'hi' } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Edit' }] } },
  );
  appendJsonl(
    path.join(claudeHome, 'projects', 'cli-proj', 'interactive.jsonl'),
    { type: 'user', entrypoint: 'cli', cwd: 'e:\\work\\cli-claude', message: { role: 'user', content: 'hi' } },
  );
  await watcher.poll();
  assert.deepEqual(Object.keys(store.readAll().projects), ['default']);
  assert.equal(store.read().agents.codex.summoned, false);
  assert.equal(store.read().agents.claude.summoned, false);

  // Dispatched claude -p (entrypoint: sdk-cli) starting with queue-operation lines before user metadata.
  const claudeFile = appendJsonl(
    path.join(claudeHome, 'projects', 'ui-proj', 'dispatched.jsonl'),
    { type: 'queue-operation', timestamp: '2026-12-20T12:00:00.000Z' },
  );
  await watcher.poll();
  assert.equal(store.read().agents.claude.summoned, false);

  appendJsonl(claudeFile, {
    type: 'user',
    entrypoint: 'sdk-cli',
    permissionMode: 'acceptEdits',
    cwd: 'e:\\work\\ui-proj',
    isSidechain: false,
    message: { role: 'user', content: 'Polish HUD styling' },
  });
  clock += 1000;
  await watcher.poll();
  let state = store.read('ui-proj');
  assert.equal(state.agents.claude.summoned, true);
  assert.equal(state.agents.claude.status, 'thinking');
  assert.equal(state.agents.claude.source, 'session-watcher');

  appendJsonl(claudeFile, {
    type: 'assistant',
    message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'Edit' }] },
  });
  clock += 1000;
  await watcher.poll();
  assert.equal(store.read('ui-proj').agents.claude.status, 'drawing');

  appendJsonl(claudeFile, {
    type: 'assistant',
    message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: 'done' }] },
  });
  clock += 1000;
  await watcher.poll();
  assert.equal(store.read('ui-proj').agents.claude.status, 'thinking');

  appendJsonl(claudeFile, {
    type: 'assistant',
    message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Updated HUD styles.' }] },
  });
  clock += 1000;
  await watcher.poll();
  state = store.read('ui-proj');
  assert.equal(state.agents.claude.status, 'done');
  assert.ok(state.agents.claude.dismissAt);
});

test('respects orchestrator control, disabled agents, and stale session timeouts', async (t) => {
  const { store, settingsStore, codexHome, claudeHome } = fixture(t);
  settingsStore.update({ autoDismissSec: 5, enabledAgents: { claude: false } });
  let clock = Date.now();
  const watcher = new SessionActivityWatcher({
    store,
    settingsStore,
    codexHome,
    claudeHome,
    pollIntervalMs: 60_000,
    staleTimeoutMs: 10_000,
    now: () => clock,
  });
  t.after(() => watcher.close());
  await watcher.start();

  // Disabled Claude should not be summoned even on sdk-cli dispatch.
  appendJsonl(
    path.join(claudeHome, 'projects', 'disabled-proj', 'run.jsonl'),
    { type: 'user', entrypoint: 'sdk-cli', cwd: 'e:\\work\\disabled-proj', message: { role: 'user', content: 'test' } },
  );
  await watcher.poll();
  assert.equal(Object.hasOwn(store.readAll().projects, 'disabled-proj'), false);

  // Active MCP-orchestrated Codex state must not be overwritten by session watcher.
  store.startWorkflow({
    workspacePath: 'e:\\work\\managed',
    title: 'Managed Plan',
    tasks: [{ id: 't-1', title: 'Core API', assignee: 'codex' }],
  });
  store.updateTask({ workspacePath: 'e:\\work\\managed', taskId: 't-1', status: 'in_progress', activity: 'MCP 精确进度' });
  appendJsonl(
    path.join(codexHome, 'sessions', '2026', '12', '20', 'managed.jsonl'),
    { type: 'session_meta', payload: { originator: 'codex_exec', source: 'exec', cwd: 'e:\\work\\managed' } },
    { type: 'event_msg', payload: { type: 'task_started', turn_id: 'm-1' } },
  );
  await watcher.poll();
  const managed = store.read('managed');
  assert.equal(managed.agents.codex.source, 'orchestrator');
  assert.equal(managed.agents.codex.activity, 'MCP 精确进度');

  // Stale active session without task_complete auto-finishes and schedules dismissal.
  appendJsonl(
    path.join(codexHome, 'sessions', '2026', '12', '20', 'stalled.jsonl'),
    { type: 'session_meta', payload: { originator: 'codex_exec', source: 'exec', cwd: 'e:\\work\\stalled' } },
    { type: 'event_msg', payload: { type: 'task_started', turn_id: 's-1' } },
  );
  await watcher.poll();
  assert.equal(store.read('stalled').agents.codex.status, 'thinking');

  clock += 11_000;
  await watcher.poll();
  const stalled = store.read('stalled');
  assert.equal(stalled.agents.codex.status, 'done');
  assert.ok(stalled.agents.codex.dismissAt);
});

test('broadcasts dispatched Codex summon live over overlay SSE', { timeout: 7000 }, async (t) => {
  const { dir, settingsStore, codexHome, claudeHome } = fixture(t);
  settingsStore.update({ autoDismissSec: 1 });
  const overlay = await startServer({
    dataDir: dir,
    port: 0,
    statePollMs: 10000,
    watcherOptions: { codexHome, claudeHome, pollIntervalMs: 50 },
    quotaOptions: { env: {}, agyCommand: null, fetchImpl: () => assert.fail('Unexpected network request') },
  });
  const connection = new AbortController();
  t.after(async () => { connection.abort(); await overlay.close(); });

  const sse = await fetch(overlay.url + '/api/events', {
    signal: AbortSignal.any([connection.signal, AbortSignal.timeout(5000)]),
  });
  const events = stateEvents(sse.body);
  const initial = await nextState(events);
  assert.deepEqual(initial.visibleAgents, ['gemini']);

  const file = appendJsonl(
    path.join(codexHome, 'sessions', '2026', '12', '20', 'sse-exec.jsonl'),
    { type: 'session_meta', payload: { originator: 'codex_exec', source: 'exec', cwd: 'e:\\work\\live-sse' } },
    { type: 'event_msg', payload: { type: 'task_started', turn_id: 'sse-1' } },
  );
  const summoned = await nextState(events, (state) => state.visibleAgents.includes('codex'));
  assert.equal(summoned.activeProjectId, 'live-sse');
  assert.equal(summoned.agents.codex.source, 'session-watcher');

  appendJsonl(file, { type: 'event_msg', payload: { type: 'task_complete', turn_id: 'sse-1' } });
  const completed = await nextState(events, (state) => state.agents.codex.status === 'done');
  assert.ok(completed.agents.codex.autoDismissAt);

  const dismissed = await nextState(events, (state) => !state.visibleAgents.includes('codex'));
  assert.deepEqual(dismissed.visibleAgents, ['gemini']);
  await events.return();
});

test('returns Gemini and pinned companions from proud back to idle after finishWorkflow celebration expires', async (t) => {
  const { dir, store, settingsStore, codexHome, claudeHome } = fixture(t);
  settingsStore.update({ autoDismissSec: 1 });
  const overlay = await startServer({
    dataDir: dir,
    port: 0,
    statePollMs: 10000,
    watcherOptions: { codexHome, claudeHome, pollIntervalMs: 60_000 },
    quotaOptions: { env: {}, agyCommand: null, fetchImpl: () => assert.fail('Unexpected network request') },
  });
  const connection = new AbortController();
  t.after(async () => { connection.abort(); await overlay.close(); });

  const sse = await fetch(overlay.url + '/api/events', {
    signal: AbortSignal.any([connection.signal, AbortSignal.timeout(5000)]),
  });
  const events = stateEvents(sse.body);
  await nextState(events);

  store.startWorkflow({ title: 'Finish reset test', tasks: [{ id: 't-1', title: 'Wait 5s', assignee: 'codex' }] });
  store.updateTask({ taskId: 't-1', status: 'in_progress' });
  store.finishWorkflow({ summary: 'Codex 已顺利返回', autoDismissMs: 400 });

  const proud = await nextState(events, (state) => state.agents.gemini.status === 'proud');
  assert.match(proud.agents.gemini.activity, /验收通过/);
  assert.ok(proud.agents.gemini.statusResetAt);

  const calmed = await nextState(events, (state) => state.workflow.phase === 'done' && state.agents.gemini.status === 'idle');
  assert.equal(calmed.agents.gemini.activity, '乖乖待命中，等主人派活~');
  assert.equal(calmed.agents.gemini.statusResetAt, null);
  assert.deepEqual(calmed.visibleAgents, ['gemini']);
  await events.return();
});
