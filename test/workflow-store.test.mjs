import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { AGENTS, WorkflowStore, computeVisibleAgents, normalizeProjectId, resolveDataDir } from '../shared/workflow-store.mjs';
import { SettingsStore } from '../shared/settings-store.mjs';
import { demoSteps } from '../shared/workflow-demo.mjs';
import { startServer } from '../sidecars/overlay/main.mjs';
import { QuotaService, parseAgyUsageOutput } from '../shared/quota-service.mjs';
import { QuotaService as OverlayQuotaService } from '../sidecars/overlay/quota-service.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = promisify(execFile);

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-workflow-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return {
    dir, store: new WorkflowStore(dir), settingsStore: new SettingsStore(dir),
    watcherOptions: {
      codexHome: path.join(dir, 'codex'), claudeHome: path.join(dir, 'claude'), deepseekHome: path.join(dir, 'deepseek'),
    },
    quotaOptions: { env: {}, agyCommand: null, fetchImpl: () => assert.fail('Unexpected network request') },
  };
}

function session(home, folder, subpath, ...entries) {
  const file = path.join(home, folder, subpath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, entries.map((entry) => JSON.stringify(entry) + '\n').join(''));
  return file;
}

test('starts, normalizes and resets workflows with collision-free task IDs', (t) => {
  const { store, dir, settingsStore } = fixture(t);
  const initial = store.read();
  assert.equal(initial.version, 2);
  assert.equal(initial.workflow.title, '待命中 · 多 AI 协作舞台');
  assert.deepEqual(Object.keys(initial.agents), AGENTS);
  assert.deepEqual(AGENTS.map((id) => initial.agents[id].role), [
    '常驻主宠 · 总架构师 & 验收', '后端引擎 & 逻辑', '前端视觉 & 交互', '深度推理 & 算法分析',
  ]);
  assert.deepEqual(AGENTS.map((id) => initial.agents[id].pinnedSummon), [true, false, false, false]);
  assert.deepEqual(computeVisibleAgents(initial, settingsStore.read()), ['gemini']);
  const started = store.startWorkflow({
    title: 'Release',
    geminiActivity: 'Plan the release',
    tasks: [{ title: 'Engine', assignee: 'codex' }, { id: 't-1', title: 'Design', assignee: 'claude' }],
  });
  assert.equal(started.workflow.phase, 'planning');
  assert.notEqual(started.workflow.id, initial.workflow.id);
  assert.equal(started.agents.gemini.activity, 'Plan the release');
  assert.equal(started.agents.gemini.status, 'planning');
  assert.equal(started.agents.codex.status, 'idle');
  assert.deepEqual(started.tasks.map((task) => task.id), ['t-2', 't-1']);
  assert.deepEqual(new WorkflowStore({ dataDir: dir }).read(), started);
  const legacy = { version: 1, workflow: { title: 'Partial' }, agents: { codex: { status: 'working' } } };
  fs.writeFileSync(store.statePath, JSON.stringify(legacy));
  assert.equal(store.read().activeProject.name, '默认工作区');
  const migrated = JSON.parse(fs.readFileSync(store.statePath, 'utf8'));
  assert.equal(migrated.version, 2);
  assert.equal(migrated.projects.default.workflow.title, 'Partial');
  assert.equal(store.read().agents.codex.name, 'Codex');
  assert.equal(store.read().agents.codex.summoned, true);
  assert.equal(store.read().agents.deepseek.summoned, false);
  assert.equal(store.read().agents.claude.status, 'idle');
  assert.deepEqual(store.read().tasks, []);
  const reset = store.reset();
  assert.equal(reset.workflow.phase, 'idle');
  assert.equal(reset.workflow.startedAt, null);
  assert.deepEqual(reset.handoffs, []);
  assert.equal(reset.activeHandoff, null);
  assert.deepEqual(store.read(), reset);
});

test('isolates project tasks, handoffs, summons and resets across selection and auto-follow', (t) => {
  const { store } = fixture(t);
  const workspacePath = 'C:\\source\\Project One\\';
  assert.equal(normalizeProjectId(workspacePath), 'project-one');
  assert.equal(normalizeProjectId('/src/测试.项目'), '测试-项目');
  assert.equal(normalizeProjectId('C:\\'), 'default');
  store.startWorkflow({ workspacePath, title: 'First', tasks: [{ id: 'shared', title: 'Build', assignee: 'codex' }] });
  store.startWorkflow({ project: 'project-two', title: 'Second', tasks: [{ id: 'shared', title: 'Design', assignee: 'claude' }] });
  const selected = store.selectProject({ projectId: 'project-two', autoFollow: false });
  assert.equal(selected.activeProjectId, 'project-two');
  const scoped = store.updateTask({ workspacePath, taskId: 'shared', status: 'done' });
  assert.equal(scoped.activeProjectId, 'project-two');
  assert.equal(scoped.workflow.title, 'First');
  store.recordHandoff({ workspacePath, from: 'gemini', to: 'codex', summary: 'First only', durationMs: 0 });
  store.applySummon({ workspacePath, action: 'summon_all' });
  store.summonAgent({ project: 'project-two', agentId: 'deepseek', autoDismissMs: 0 });
  const all = store.readAll();
  assert.equal(all.projects['project-one'].activeHandoff, null);
  assert.equal(all.projects['project-one'].handoffs[0].summary, 'First only');
  assert.equal(all.projects['project-two'].agents.deepseek.summoned, false);
  assert.equal(all.projects['project-two'].tasks[0].status, 'pending');
  assert.equal(all.projects['project-two'].handoffs.length, 0);
  const timestamps = store.read().projects.map(({ updatedAt }) => updatedAt);
  assert.deepEqual(timestamps, [...timestamps].sort().reverse());
  const first = store.read('project-one').projects.find(({ id }) => id === 'project-one');
  assert.deepEqual(first, {
    id: 'project-one', name: 'Project One', workspacePath, phase: 'coding', activeAgents: AGENTS,
    taskCount: 1, doneCount: 1, updatedAt: all.projects['project-one'].updatedAt,
  });
  store.applySummon({ workspacePath, action: 'dismiss_all' });
  assert.equal(store.read('project-one').agents.codex.summoned, false);
  store.finishWorkflow({ project: 'project-two' });
  store.reset({ workspacePath });
  assert.equal(store.read().workflow.phase, 'done');
  assert.equal(store.read('project-one').workflow.phase, 'idle');
  store.selectProject({ autoFollow: true });
  store.setAgent({ workspacePath, agentId: 'claude', status: 'drawing' });
  assert.equal(store.read().activeProjectId, 'project-one');
  assert.throws(() => store.selectProject({ projectId: 'absent' }), /Unknown project/);
});

test('matches the longest project name or ID at title boundaries', (t) => {
  const { store } = fixture(t);
  store.ensureProject({ project: 'alpha' });
  store.ensureProject({ project: 'dashboard', projectName: 'Alpha Dashboard' });
  store.ensureProject({ project: 'regex', projectName: 'C++ (Tools)' });
  assert.equal(store.read().activeProjectId, 'default');
  assert.equal(store.matchProjectByWindowTitle('NotAlpha DashboardX - Antigravity').matched, false);
  assert.deepEqual(store.matchProjectByWindowTitle('C:\\code\\ALPHA DASHBOARD - Antigravity'), {
    matched: true, projectId: 'dashboard', changed: true,
  });
  assert.equal(store.matchProjectByWindowTitle('dashboard — Antigravity').changed, false);
  assert.equal(store.matchProjectByWindowTitle('C++ (Tools) — Antigravity').projectId, 'regex');
  store.selectProject({ autoFollow: false });
  assert.deepEqual(store.matchProjectByWindowTitle('/code/alpha - Antigravity'), {
    matched: false, projectId: 'regex', changed: false,
  });
});

test('uses registered workspace aliases and keeps same-name folders separate', (t) => {
  const { store } = fixture(t);
  store.startWorkflow({ project: 'client', workspacePath: 'C:\\Work\\App', title: 'Client' });
  assert.equal(store.resolveProjectId({ workspacePath: 'c:/work/app/' }), 'client');
  assert.equal(store.setAgent({ workspacePath: 'c:/work/app/', agentId: 'codex', status: 'writing' }).workflow.title, 'Client');
  store.startWorkflow({ workspacePath: '/work/app', title: 'Linux workspace' });
  const other = store.startWorkflow({ workspacePath: '/other/app', title: 'Other workspace' });
  assert.notEqual(other.activeProjectId, 'app');
  assert.equal(store.resolveProjectId({ workspacePath: '/other/app' }), other.activeProjectId);
  assert.equal(store.read('app').workflow.title, 'Linux workspace');
  assert.equal(store.read('client').agents.codex.status, 'writing');
  assert.equal(other.agents.codex.status, 'idle');
});

test('tracks task transitions, reassignment, review and completion', (t) => {
  const { store } = fixture(t);
  store.startWorkflow({
    title: 'Release',
    tasks: [{ id: 'engine', title: 'Engine', assignee: 'codex' }, { id: 'tests', title: 'Tests', assignee: 'codex' }],
  });
  let state = store.updateTask({ taskId: 'engine', status: 'in_progress', activity: 'Implementing' });
  const startedAt = state.tasks[0].startedAt;
  assert.ok(Date.parse(startedAt));
  assert.equal(state.workflow.phase, 'coding');
  assert.equal(state.agents.codex.activity, 'Implementing');
  store.updateTask({ taskId: 'tests', status: 'in_progress' });
  state = store.updateTask({ taskId: 'engine', status: 'done' });
  assert.equal(state.tasks[0].startedAt, startedAt);
  assert.ok(Date.parse(state.tasks[0].finishedAt));
  assert.equal(state.agents.codex.status, 'writing');
  assert.equal(state.agents.codex.currentTaskId, 'tests');
  assert.equal(state.agents.codex.dismissAt, null);
  state = store.updateTask({ taskId: 'tests', status: 'in_progress', assignee: 'claude', detail: 'Validate animation' });
  assert.equal(state.agents.codex.status, 'idle');
  assert.equal(state.agents.claude.status, 'drawing');
  assert.equal(state.workflow.phase, 'designing');
  state = store.updateTask({ taskId: 'tests', status: 'blocked' });
  assert.equal(state.workflow.phase, 'blocked');
  assert.equal(state.agents.claude.status, 'blocked');
  state = store.updateTask({ taskId: 'tests', status: 'review' });
  assert.equal(state.workflow.phase, 'reviewing');
  assert.equal(state.agents.gemini.currentTaskId, 'tests');
  assert.equal(state.agents.gemini.status, 'reviewing');
  assert.equal(state.agents.claude.status, 'idle');
  state = store.finishWorkflow({ summary: 'Accepted', markAllDone: false });
  assert.equal(state.tasks[1].status, 'review');
  assert.match(state.agents.gemini.activity, /Accepted/);
  state = store.finishWorkflow();
  assert.equal(state.workflow.phase, 'done');
  assert.ok(Date.parse(state.workflow.finishedAt));
  assert.ok(state.tasks.every((task) => task.status === 'done' && task.finishedAt));
  assert.ok(['gemini', 'codex', 'claude'].every((id) => state.agents[id].status === 'proud' && state.agents[id].currentTaskId === null));
  assert.equal(state.agents.deepseek.status, 'idle');
  assert.throws(() => store.updateTask({ taskId: 'missing', status: 'done' }), /Unknown task/);
});

test('records handoffs, limits history and clears expired animations', async (t) => {
  const { store } = fixture(t);
  const state = store.recordHandoff({
    from: 'gemini', to: 'codex', summary: 'API contract', artifact: 'schema.json', taskId: 't-1',
    fromActivity: 'Ready to deliver', toActivity: 'Received', durationMs: 70,
  });
  assert.equal(state.workflow.phase, 'coding');
  assert.equal(state.activeHandoff.artifact, 'schema.json');
  assert.equal(state.agents.gemini.status, 'delegating');
  assert.equal(state.agents.codex.activity, 'Received');
  assert.equal(state.agents.codex.currentTaskId, 't-1');
  await delay(85);
  assert.equal(store.read().activeHandoff, null);
  assert.equal(store.read().handoffs.length, 1);
  for (let index = 0; index < 52; index++) {
    store.recordHandoff({ from: 'codex', to: 'claude', summary: `Iteration ${index}`, toStatus: 'blocked', fromStatus: 'idle' });
  }
  const latest = store.read();
  assert.equal(latest.handoffs.length, 50);
  assert.equal(latest.workflow.handoffCount, 53);
  assert.equal(new Set(latest.handoffs.map((item) => item.id)).size, 50);
  assert.equal(latest.handoffs[0].summary, 'Iteration 2');
  assert.equal(latest.workflow.phase, 'blocked');
  assert.equal(latest.agents.codex.status, 'idle');
  assert.throws(() => store.recordHandoff({ from: 'codex', to: 'codex', summary: 'Invalid' }), /different agents/);
  store.reset();
  for (const [to, status] of [['claude', 'drawing'], ['deepseek', 'deepthink']]) {
    const dispatched = store.recordHandoff({ from: 'gemini', to, summary: `Dispatch ${to}` });
    assert.equal(dispatched.agents[to].status, status);
    assert.equal(dispatched.agents[to].summoned, true);
    assert.equal(dispatched.agents[to].summonedAt, dispatched.updatedAt);
    assert.equal(dispatched.agents[to].summonedAt, dispatched.updatedAt);
  }
});

test('summons all four agents in the requested demo sequence and dismisses companions after 15 seconds', (t) => {
  const { store, settingsStore } = fixture(t);
  store.summonAll();
  const settings = settingsStore.read();
  assert.deepEqual(demoSteps.map(([ms]) => ms), [0, 2500, 7500, 12500, 17500, 21500]);
  let state = demoSteps[0][1](store);
  assert.equal(state.agents.gemini.status, 'planning');
  assert.deepEqual(computeVisibleAgents(state, settings), ['gemini']);
  assert.deepEqual(state.tasks.map(({ assignee }) => assignee), ['codex', 'deepseek', 'claude', 'gemini']);
  for (const [index, id, status] of [[1, 'codex', 'writing'], [2, 'deepseek', 'deepthink'], [3, 'claude', 'drawing']]) {
    state = demoSteps[index][1](store);
    assert.equal(state.agents[id].status, status);
    assert.equal(state.agents[id].summoned, true);
    assert.equal(computeVisibleAgents(state, settings).length, index + 1);
  }
  assert.equal(state.agents.codex.status, 'done');
  const review = demoSteps[4][1](store);
  assert.equal(review.agents.gemini.status, 'reviewing');
  assert.equal(review.tasks.filter((task) => task.status === 'done').length, 3);
  const finished = demoSteps[5][1](store);
  assert.ok(Object.values(finished.agents).every((agent) => agent.status === 'proud' && agent.summoned));
  const doneAt = Date.parse(finished.updatedAt);
  for (const id of AGENTS.slice(1)) assert.equal(Date.parse(finished.agents[id].dismissAt), doneAt + 15000);
  let time = doneAt + 14999;
  t.mock.method(Date, 'now', () => time);
  assert.deepEqual(computeVisibleAgents(store.read(), settings), AGENTS);
  time++;
  assert.deepEqual(computeVisibleAgents(store.read(), settings), ['gemini']);
});

test('keeps an active pose when pinning companions and applies the selected visibility mode', (t) => {
  const { store, settingsStore } = fixture(t);
  const settings = settingsStore.update({ enabledAgents: { claude: false }, companionMode: 'always' });
  store.startWorkflow({ title: 'Dispatch', tasks: [{ id: 'active', title: 'Implement', assignee: 'codex' }] });
  const active = store.updateTask({ taskId: 'active', status: 'in_progress' });
  assert.deepEqual(computeVisibleAgents(active, settings), ['gemini', 'codex', 'deepseek']);
  const all = store.summonAll({ agentIds: ['codex', 'deepseek'] });
  assert.equal(all.agents.codex.status, 'writing');
  assert.equal(all.agents.deepseek.status, 'idle');
  assert.ok(all.agents.codex.pinnedSummon && all.agents.deepseek.pinnedSummon);
  const done = store.updateTask({ taskId: 'active', status: 'done' });
  assert.equal(done.agents.codex.status, 'done');
  assert.equal(done.agents.codex.dismissAt, null);
  assert.equal(store.finishWorkflow().agents.deepseek.dismissAt, null);
  assert.deepEqual(computeVisibleAgents(store.dismissCompanions(), settings), ['gemini']);
});

test('keeps a companion summoned while its task is active or in review', (t) => {
  const { store } = fixture(t);
  store.startWorkflow({ title: 'Task', tasks: [{ id: 'job', title: 'Investigate', assignee: 'deepseek' }] });
  store.updateTask({ taskId: 'job', status: 'in_progress' });
  store.summonAgent({ agentId: 'deepseek', autoDismissMs: 0 });
  assert.equal(store.read().agents.deepseek.summoned, true);
  store.updateTask({ taskId: 'job', status: 'review' });
  assert.equal(store.read().agents.deepseek.summoned, true);
  store.updateTask({ taskId: 'job', status: 'done', autoDismissMs: 0 });
  assert.equal(store.read().agents.deepseek.summoned, false);
  assert.equal(store.dismissAgent({ agentId: 'gemini' }).agents.gemini.summoned, true);
});

test('persists settings atomically, validates patches and masks stored and environment keys', (t) => {
  const { settingsStore, dir } = fixture(t);
  const previous = process.env.DEEPSEEK_API_KEY;
  t.after(() => {
    if (previous === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = previous;
  });
  delete process.env.DEEPSEEK_API_KEY;
  assert.deepEqual(settingsStore.read(), {
    enabledAgents: { gemini: true, codex: true, claude: true, deepseek: true },
    companionMode: 'summon', autoDismissSec: 15, petScale: 1.45, ambientEnabled: true, deepseekApiKey: '', geminiQuotaNote: '',
  });
  assert.equal(settingsStore.toPublic().hasDeepseekApiKey, false);
  process.env.DEEPSEEK_API_KEY = 'env-secret';
  assert.equal(settingsStore.toPublic().hasDeepseekApiKey, true);
  const all = settingsStore.update({
    enabledAgents: { gemini: false, codex: false }, companionMode: 'always', autoDismissSec: 300, petScale: 1.65, deepseekApiKey: 'test-secret',
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')), all);
  assert.deepEqual(new SettingsStore(dir).read(), all);
  assert.equal(all.enabledAgents.gemini, true);
  assert.equal(all.enabledAgents.codex, false);
  assert.equal(all.petScale, 1.65);
  const publicSettings = settingsStore.toPublic();
  assert.equal(publicSettings.hasDeepseekApiKey, true);
  assert.equal(Object.hasOwn(publicSettings, 'deepseekApiKey'), false);
  assert.doesNotMatch(JSON.stringify(publicSettings), /test-secret|env-secret/);
  for (const patch of [{ companionMode: 'auto' }, { autoDismissSec: -1 }, { petScale: 0.69 }, { petScale: 2.61 },
    { petScale: Infinity }, { ambientEnabled: 'false' },
    { deepseekApiKey: 111 }, { enabledAgents: { claude: 'false' } }, { enabledAgents: { extra: true } }]) {
    assert.throws(() => settingsStore.update(patch), /Invalid settings patch/);
  }
  assert.deepEqual(settingsStore.read(), all);
  assert.equal(settingsStore.update({ petScale: 0.7, ambientEnabled: false }).petScale, 0.7);
  assert.equal(new SettingsStore(dir).read().ambientEnabled, false);
  assert.equal(settingsStore.update({ petScale: 2.6 }).petScale, 2.6);
  assert.deepEqual(fs.readdirSync(dir), ['settings.json']);
});

test('writes complete snapshots, recovers from Windows rename errors and keeps the last good state on failure', (t) => {
  const { store, dir } = fixture(t);
  store.reset();
  const rename = fs.renameSync;
  let failures = 0;
  t.mock.method(fs, 'renameSync', (source, target) => {
    if (source.endsWith('.tmp') && target === store.statePath && fs.existsSync(target)) {
      failures++;
      throw Object.assign(new Error('File busy'), { code: 'EPERM' });
    }
    if (source.endsWith('.tmp') && target === store.statePath) {
      assert.equal(store.read().workflow.phase, 'idle');
    }
    return rename(source, target);
  });
  const state = store.startWorkflow({ title: 'Atomic' });
  assert.ok(failures > 0);
  const saved = JSON.parse(fs.readFileSync(store.statePath, 'utf8'));
  assert.equal(saved.version, 2);
  assert.deepEqual(saved.projects.default.workflow, state.workflow);
  assert.deepEqual(new WorkflowStore(dir).read(), state);
  assert.deepEqual(fs.readdirSync(dir), ['state.json']);
  t.mock.restoreAll();
  t.mock.method(fs, 'renameSync', (source, target) => {
    if (source.endsWith('.tmp') && target === store.statePath) throw Object.assign(new Error('I/O failure'), { code: 'EIO' });
    return rename(source, target);
  });
  assert.throws(() => store.reset(), /I\/O failure/);
  assert.deepEqual(store.read(), state);
  assert.deepEqual(fs.readdirSync(dir), ['state.json']);
});

test('serializes writes from different processes', async (t) => {
  const { store, dir } = fixture(t);
  const moduleUrl = new URL('../shared/workflow-store.mjs', import.meta.url).href;
  const script = `
    import { WorkflowStore } from ${JSON.stringify(moduleUrl)};
    const [dir, agent, to] = process.argv.slice(1);
    const store = new WorkflowStore(dir);
    for (let i = 0; i < 12; i++) store.recordHandoff({ from: agent, to, summary: agent + i });
  `;
  await Promise.all([
    run(process.execPath, ['--input-type=module', '-e', script, dir, 'codex', 'claude']),
    run(process.execPath, ['--input-type=module', '-e', script, dir, 'claude', 'gemini']),
  ]);
  assert.equal(store.read().handoffs.length, 24);
  assert.deepEqual(fs.readdirSync(dir), ['state.json']);
});

test('reports the newest Codex token_count quota across local sessions and updates its cache after 10 seconds', async (t) => {
  const { dir, watcherOptions, quotaOptions } = fixture(t);
  const service = new QuotaService({ dataDir: dir, ...watcherOptions, ...quotaOptions });
  assert.equal((await service.getAllQuotas()).codex.status, 'missing');
  const { codexHome } = watcherOptions;
  const newest = session(codexHome, 'sessions', '2026/12/07/newest.jsonl');
  const older = session(codexHome, 'sessions', '2026/12/07/less-recent.jsonl');
  const reset = 1796756400;
  const tokenCount = (timestamp, percent, weeklyOnly = false) => JSON.stringify({
    timestamp, type: 'event_msg', payload: { type: 'token_count', rate_limits: {
      plan_type: weeklyOnly ? 'pro' : 'plus',
      primary: { used_percent: percent, window_minutes: weeklyOnly ? 10080 : 300, resets_at: reset },
      secondary: weeklyOnly ? null : { used_percent: 72, window_minutes: 10080 },
    } },
  });
  fs.appendFileSync(newest, [
    tokenCount('2026-12-07T00:00:00Z', 10), tokenCount('2026-12-07T01:00:00Z', 26.25),
    '{incomplete', '{"timestamp":"2026-12-07T03:00:00Z","payload":{"type":"other","rate_limits":{}}}', '',
  ].join('\n'));
  fs.appendFileSync(older, tokenCount('2026-12-07T00:30:00Z', 77));
  fs.writeFileSync(path.join(codexHome, 'config.toml'), `model = "gpt-test"\nmodel_reasoning_effort = 'high'\n[profiles.default]\nmodel = "ignored"\n`);
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const quota = (await service.getAllQuotas({ forceRefresh: true })).codex;
  assert.deepEqual(quota, {
    available: true, status: 'ok', planType: 'plus', model: 'gpt-test', reasoningEffort: 'high', error: null,
    fiveHour: { usedPercent: 26.25, remainingPercent: 73.75, resetsAt: reset },
    sevenDay: { usedPercent: 72, remainingPercent: 28, resetsAt: null }, updatedAt: '2026-12-07T01:00:00.000Z',
  });
  fs.appendFileSync(older, '\n' + tokenCount('2026-12-07T02:00:00Z', 32, true));
  time += 9999;
  assert.deepEqual((await service.getAllQuotas()).codex, quota);
  time++;
  const weeklyOnly = (await service.getAllQuotas()).codex;
  assert.equal(weeklyOnly.fiveHour, null);
  assert.equal(weeklyOnly.sevenDay.usedPercent, 32);
});

test('fetches Claude OAuth usage, coalesces requests, caches for three minutes and skips expired credentials', async (t) => {
  const { dir, watcherOptions } = fixture(t);
  let calls = 0;
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const reset = '2026-12-07T17:00:00.000Z';
  const options = { dataDir: dir, ...watcherOptions, env: {}, agyCommand: null, fetchImpl: async (url, request) => {
    calls++;
    assert.equal(url, 'https://api.anthropic.com/api/oauth/usage');
    assert.equal(request.headers.Authorization, 'Bearer oauth-secret');
    assert.equal(request.headers['anthropic-beta'], 'oauth-2025-04-20');
    assert.equal(request.redirect, 'error');
    return Response.json({ five_hour: { utilization: 18, resets_at: reset }, seven_day: { utilization: 85, resets_at: null } });
  } };
  const service = new QuotaService(options);
  assert.equal((await service.getAllQuotas()).claude.status, 'no_credentials');
  const file = path.join(watcherOptions.claudeHome, '.credentials.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ claudeAiOauth: {
    accessToken: 'oauth-secret', subscriptionType: 'pro', expiresAt: time + 200000,
  } }));
  const [first, second] = await Promise.all([service.getAllQuotas(), service.getAllQuotas()]);
  assert.deepEqual(first.claude, second.claude);
  assert.equal(first.claude.status, 'ok');
  assert.equal(first.claude.subscriptionType, 'pro');
  assert.deepEqual(first.claude.fiveHour, { usedPercent: 18, remainingPercent: 82, resetsAt: reset });
  assert.equal(first.claude.sevenDay.remainingPercent, 15);
  assert.doesNotMatch(JSON.stringify(first), /oauth-secret/);
  const cache = fs.readFileSync(path.join(dir, 'claude-quota-cache.json'), 'utf8');
  assert.doesNotMatch(cache, /oauth-secret/);
  assert.deepEqual((await new QuotaService(options).getAllQuotas()).claude, first.claude);
  assert.equal(calls, 1);
  time += 179999;
  await service.getAllQuotas();
  assert.equal(calls, 1);
  time++;
  await service.getAllQuotas();
  assert.equal(calls, 2);
  time += 20000;
  assert.equal((await service.getAllQuotas()).claude.status, 'expired');
  assert.equal(calls, 2);
});

test('brings early finishers back for the final celebration but respects manual dismissals', (t) => {
  const { store, settingsStore } = fixture(t);
  store.startWorkflow({
    title: 'Release',
    tasks: [
      { id: 'a', title: 'API', assignee: 'codex' }, { id: 'b', title: 'UI', assignee: 'claude' },
      { id: 'c', title: 'Never started', assignee: 'deepseek' },
    ],
  });
  store.updateTask({ taskId: 'a', status: 'in_progress' });
  store.updateTask({ taskId: 'a', status: 'done', autoDismissMs: 0 });
  store.updateTask({ taskId: 'b', status: 'in_progress' });
  assert.equal(store.read().agents.codex.summoned, false);
  const finished = store.finishWorkflow();
  assert.deepEqual(computeVisibleAgents(finished, settingsStore.read()), ['gemini', 'codex', 'claude']);
  assert.equal(finished.agents.codex.status, 'proud');
  assert.ok(Date.parse(finished.agents.codex.dismissAt) > Date.now());
  assert.equal(finished.agents.deepseek.status, 'idle');
  store.dismissAgent({ agentId: 'codex' });
  assert.equal(store.finishWorkflow().agents.codex.summoned, false);
});

test('settles ad-hoc dispatches back to idle once everyone rests', (t) => {
  const { store } = fixture(t);
  store.recordHandoff({ from: 'gemini', to: 'codex', summary: 'Dispatch' });
  store.recordHandoff({ from: 'codex', to: 'gemini', summary: 'Delivered', autoDismissMs: 0 });
  assert.equal(store.read().workflow.phase, 'reviewing');
  store.setAgent({ agentId: 'gemini', status: 'idle' });
  const settled = store.read();
  assert.equal(settled.workflow.phase, 'idle');
  assert.equal(settled.workflow.startedAt, null);
  assert.equal(settled.handoffs.length, 2);
  assert.equal(store.recordHandoff({ from: 'gemini', to: 'codex', summary: 'Again' }).workflow.phase, 'coding');
  store.startWorkflow({ title: 'Named', phase: 'reviewing' });
  store.setAgent({ agentId: 'gemini', status: 'idle' });
  assert.equal(store.read().workflow.phase, 'reviewing');
});

test('only asks for a new Claude login when the expired token cannot be renewed', async (t) => {
  const { dir, watcherOptions, quotaOptions } = fixture(t);
  const file = path.join(watcherOptions.claudeHome, '.credentials.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const past = Date.now() - 1000;
  for (const [extra, message] of [
    [{ refreshToken: 'refresh-secret' }, /自动续期/],
    [{ refreshToken: 'refresh-secret', refreshTokenExpiresAt: past }, /重新登录/],
    [{}, /重新登录/],
  ]) {
    fs.writeFileSync(file, JSON.stringify({ claudeAiOauth: { accessToken: 'oauth-secret', expiresAt: past, ...extra } }));
    for (const Service of [QuotaService, OverlayQuotaService]) {
      const { claude } = await new Service({ dataDir: dir, ...watcherOptions, ...quotaOptions }).getAllQuotas();
      assert.equal(claude.status, 'expired');
      assert.match(claude.error ?? claude.message, message);
      assert.doesNotMatch(JSON.stringify(claude), /secret/);
    }
  }
});

test('returns DeepSeek balances with isolated credentials and computes Gemini quota metrics from local state', async (t) => {
  const { dir, watcherOptions, store } = fixture(t);
  const tokens = [];
  const env = {};
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const service = new QuotaService({ dataDir: dir, ...watcherOptions, env, agyCommand: null, fetchImpl: async (url, request) => {
    assert.equal(url, 'https://api.deepseek.com/user/balance');
    assert.equal(request.method, 'GET');
    assert.equal(request.redirect, 'error');
    assert.ok(request.signal instanceof AbortSignal);
    tokens.push(request.headers.Authorization);
    if (tokens.at(-1) === 'Bearer bad-key') throw new Error('request for bad-key failed');
    return Response.json({ is_available: true, balance_infos: [
      { currency: 'USD', total_balance: '0.75', granted_balance: '0.25', topped_up_balance: '0.50' },
    ] });
  } });
  const { deepseek: missing, gemini: managed } = await service.getAllQuotas();
  assert.equal(missing.summary, '未配置 API Key');
  assert.deepEqual(missing.balances, {});
  assert.equal(managed.status, 'managed');
  assert.equal(managed.statusText, 'Antigravity 托管');
  assert.equal(managed.fiveHour, null);
  assert.equal(managed.sevenDay, null);
  assert.equal(managed.projectName, '默认工作区');
  assert.deepEqual([managed.doneTasks, managed.activeTasks, managed.totalTasks], [0, 0, 0]);
  env.DEEPSEEK_API_KEY = 'env-key';
  const fromEnv = await service.getAllQuotas();
  assert.equal(fromEnv.deepseek.status, 'ok');
  assert.deepEqual(fromEnv.deepseek.balances, { USD: { totalBalance: '0.75', grantedBalance: '0.25', toppedUpBalance: '0.50' } });
  assert.equal(fromEnv.deepseek.available, true);
  assert.equal(fromEnv.deepseek.low, true);
  time += 59999;
  await service.getAllQuotas();
  assert.deepEqual(tokens, ['Bearer env-key']);
  time++;
  await service.getAllQuotas();
  assert.deepEqual(tokens, ['Bearer env-key', 'Bearer env-key']);
  const settings = { deepseekApiKey: 'bad-key', geminiQuotaNote: 'Local' };
  store.startWorkflow({ projectName: 'Pet Workflow', title: 'Metrics', tasks: [
    { title: 'Implement', assignee: 'codex' }, { title: 'Review', assignee: 'gemini' },
  ] });
  store.recordHandoff({ from: 'gemini', to: 'codex', summary: 'Implement' });
  store.updateTask({ taskId: 't-1', status: 'done' });
  const state = store.updateTask({ taskId: 't-2', status: 'in_progress' });
  const local = { label: 'Manual', value: '75%', remainingPercent: 75 };
  fs.writeFileSync(path.join(dir, 'gemini-quota.json'), JSON.stringify({ rows: [local] }));
  const quotas = await service.getAllQuotas({ settings, state });
  assert.ok(Date.parse(quotas.fetchedAt));
  assert.deepEqual(quotas.gemini.rows.at(-1), local);
  assert.equal(quotas.gemini.note, 'Local');
  assert.equal(tokens.at(-1), 'Bearer bad-key');
  assert.equal(quotas.deepseek.status, 'api_error');
  assert.doesNotMatch(JSON.stringify(quotas), /bad-key|env-key/);
  assert.equal(quotas.gemini.label, 'Antigravity 主控');
  assert.equal(quotas.gemini.available, true);
  assert.equal(quotas.gemini.status, 'managed');
  assert.equal(quotas.gemini.projectName, 'Pet Workflow');
  assert.deepEqual([quotas.gemini.doneTasks, quotas.gemini.activeTasks, quotas.gemini.totalTasks], [1, 1, 2]);
  assert.deepEqual(quotas.gemini.rows.slice(0, 4).map((row) => row.value), ['1 / 2', '1', state.workflow.phase, 'summon']);
});

test('fetches Gemini 5h and 7d quotas via official agy CLI /usage and caches for three minutes', async (t) => {
  const { dir, watcherOptions } = fixture(t);
  let calls = 0;
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const sample = JSON.stringify({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.48, reset_time: '2026-12-14T17:18:36Z' },
              { id: 'gemini-5h', window: '5h', remaining_fraction: 0.81, reset_time: '2026-12-08T10:36:38Z' },
            ],
          },
          {
            name: 'Claude and GPT models',
            buckets: [{ id: '3p-5h', window: '5h', remaining_fraction: 0, reset_time: '2026-12-08T07:33:46Z' }],
          },
        ],
      },
    },
  });
  const parsed = parseAgyUsageOutput(sample);
  assert.equal(parsed.fiveHour.remainingPercent, 81);
  assert.equal(parsed.sevenDay.remainingPercent, 48);
  const service = new QuotaService({
    dataDir: dir, ...watcherOptions, env: {}, agyCommand: 'agy-mock',
    fetchImpl: () => assert.fail('Unexpected network request'),
    execFileImpl: async (cmd, args, opts) => {
      calls++;
      assert.equal(cmd, 'agy-mock');
      assert.deepEqual(args, ['-p', '/usage', '--output-format', 'json']);
      assert.equal(opts.windowsHide, true);
      return { stdout: sample, stderr: '' };
    },
  });
  const first = (await service.getAllQuotas()).gemini;
  assert.equal(first.status, 'ok');
  assert.equal(first.statusText, 'Antigravity CLI (/usage)');
  assert.equal(first.fiveHour.remainingPercent, 81);
  assert.equal(first.fiveHour.resetsAt, '2026-12-08T10:36:38Z');
  assert.equal(first.sevenDay.remainingPercent, 48);
  assert.equal(first.sevenDay.resetsAt, '2026-12-14T17:18:36Z');
  assert.equal(calls, 1);
  time += 179999;
  await service.getAllQuotas();
  assert.equal(calls, 1);
  time++;
  await service.getAllQuotas();
  assert.equal(calls, 2);
});

function post(url, endpoint, body = {}) {
  return fetch(url + endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

function assertCliSessionsIgnored(state, projectIds) {
  assert.deepEqual(state.visibleAgents, ['gemini']);
  assert.deepEqual(state.projects.map(({ id }) => id).sort(), projectIds);
  for (const id of ['codex', 'claude', 'deepseek']) {
    assert.equal(state.agents[id].summoned, false);
    assert.equal(state.agents[id].status, 'idle');
    assert.equal(state.agents[id].justSummonedUntil, null);
    assert.doesNotMatch(state.agents[id].activity, /正在处理本地会话/);
  }
}

async function nextState(reader, predicate = () => true) {
  for (;;) {
    const { value, done } = await reader.next();
    assert.equal(done, false, 'SSE ended before the expected state');
    if (predicate(value)) return value;
  }
}

async function* stateEvents(body) {
  let buffer = '';
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (frame.startsWith('event: state\ndata: ')) yield JSON.parse(frame.slice('event: state\ndata: '.length));
    }
  }
}

test('serves standalone pet pages and their assets through the overlay sidecar', async (t) => {
  const options = fixture(t);
  const overlay = await startServer({ ...options, dataDir: options.dir, port: 0 });
  t.after(overlay.close);
  for (const [route, contentType] of [
    ['/pet.html', /^text\/html/], ['/pet.html?agent=codex', /^text\/html/],
    ['/pet.css', /^text\/css/], ['/pet.js', /^text\/javascript/],
  ]) {
    const responses = await Promise.all(['GET', 'HEAD'].map((method) => fetch(overlay.url + route, { method })));
    for (const response of responses) {
      assert.equal(response.status, 200, route);
      assert.match(response.headers.get('content-type'), contentType, route);
    }
    const body = await responses[0].text();
    assert.ok(body.length > 0, route);
    if (route.startsWith('/pet.html')) {
      assert.match(body, /<!doctype html>/i);
      assert.match(body, /\/pet\.css/);
      assert.match(body, /\/pet\.js/);
    }
    assert.equal(await responses[1].text(), '');
  }
});

test('serves the HUD and publishes protected project selection and window hints over SSE', { timeout: 8000 }, async (t) => {
  const options = fixture(t);
  const cwd = 'C:\\source\\Project One';
  options.store.ensureProject({ project: 'project-one', workspacePath: cwd });
  const aliasCwd = 'C:\\source\\Native App';
  options.store.ensureProject({ project: 'native-alias', workspacePath: aliasCwd });
  const { codexHome, claudeHome, deepseekHome } = options.watcherOptions;
  session(claudeHome, 'projects', 'external/chat.jsonl', { cwd: 'C:\\source\\External Claude' });
  session(codexHome, 'sessions', 'project.jsonl', { type: 'session_meta', payload: { cwd } });
  session(deepseekHome, 'sessions', 'fresh.jsonl', { cwd: '/code/external-deepseek' });
  const overlay = await startServer({ ...options, dataDir: options.dir, port: 0, demoScale: 0.06 });
  t.after(overlay.close);
  const { url } = overlay;
  for (const method of ['GET', 'HEAD']) {
    const hud = await fetch(url + '/hud.html', { method });
    assert.equal(hud.status, 200);
    assert.match(hud.headers.get('content-type'), /^text\/html/);
  }
  const events = await fetch(url + '/api/events');
  const reader = stateEvents(events.body);
  const startup = await nextState(reader);
  assert.equal(startup.activeProjectId, 'default');
  assert.equal(startup.projects.find(({ id }) => id === 'project-one').workspacePath, cwd);
  assertCliSessionsIgnored(startup, ['default', 'native-alias', 'project-one']);

  const hostile = await fetch(url + '/api/project/select', { method: 'POST', headers: { Origin: 'https://example.com' } });
  assert.equal(hostile.status, 403);
  const stale = await fetch(url + '/api/project/window-hint', {
    method: 'POST', headers: { Origin: url, 'X-Pet-Workflow-Instance': 'stale' },
  });
  assert.equal(stale.status, 409);
  const hint = await fetch(url + '/api/project/window-hint', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url, 'X-Pet-Workflow-Instance': overlay.token },
    body: JSON.stringify({ windowTitle: 'editor.ts - Project One - Antigravity' }),
  });
  assert.deepEqual(await hint.json(), { ok: true, matched: true, changed: true, activeProjectId: 'project-one' });
  const inProject = await nextState(reader, (state) => state.activeProjectId === 'project-one');
  assertCliSessionsIgnored(inProject, ['default', 'native-alias', 'project-one']);

  const selected = await (await post(url, '/api/project/select', { projectId: 'default', autoFollow: false })).json();
  assert.equal(selected.state.autoFollowProject, false);
  assert.equal((await nextState(reader, (state) => !state.autoFollowProject)).activeProjectId, 'default');
  const ignored = await (await post(url, '/api/project/window-hint', { windowTitle: 'Project One - Antigravity' })).json();
  assert.equal(ignored.changed, false);
  assert.equal(ignored.activeProjectId, 'default');
  assert.equal((await post(url, '/api/project/select', { projectId: 'missing' })).status, 400);

  for (const [endpoint, body] of [
    ['/api/task', { workspacePath: cwd, title: 'Implement', assignee: 'codex' }],
    ['/api/agent', { project: 'project-one', agentId: 'claude', status: 'drawing' }],
    ['/api/handoff', { project: 'project-one', from: 'gemini', to: 'codex', summary: 'Private to project' }],
    ['/api/summon', { project: 'project-one', action: 'summon', agentId: 'deepseek' }],
  ]) {
    const result = await (await post(url, endpoint, body)).json();
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.state.activeProjectId, 'default');
    assert.equal(result.state.tasks[0].title, 'Implement');
  }
  assert.equal(options.store.read().tasks.length, 0);
  assert.equal(options.store.read('project-one').handoffs.length, 1);
  assert.equal(options.store.read('project-one').agents.deepseek.summoned, true);

  const demo = await (await post(url, '/api/demo/start', { project: 'project-one' })).json();
  assert.equal(demo.state.demoRunning, true);
  await delay(240);
  assert.equal(options.store.read('project-one').tasks[0].status, 'in_progress');
  assert.equal(options.store.read().activeProjectId, 'default');
  await post(url, '/api/reset', { project: 'project-one' });
  assert.equal(options.store.read('project-one').tasks.length, 0);

  await post(url, '/api/project/select', { autoFollow: true });
  const premature = await (await post(url, '/api/project/window-hint', { windowTitle: 'Late Workspace - Antigravity' })).json();
  assert.equal(premature.matched, false);
  options.store.ensureProject({ workspacePath: '/code/Late Workspace' });
  const lateHint = await (await post(url, '/api/project/window-hint', { windowTitle: 'Late Workspace - Antigravity' })).json();
  assert.equal(lateHint.matched, true);
  const autoSelected = await nextState(reader, (state) => state.activeProjectId === 'late-workspace');
  assertCliSessionsIgnored(autoSelected, ['default', 'late-workspace', 'native-alias', 'project-one']);
  await reader.return();
});

test('serves state, manifest, assets and handoffs, including when the requested port is occupied', async (t) => {
  const options = fixture(t);
  const cwd = process.cwd();
  const first = await startServer({ ...options, dataDir: path.join(options.dir, 'first'), port: 0 });
  t.after(first.close);
  const overlay = await startServer({ ...options, dataDir: options.dir, port: first.port });
  t.after(overlay.close);
  assert.notEqual(overlay.port, first.port);
  assert.equal(process.cwd(), cwd);
  const state = await (await fetch(overlay.url + '/api/state')).json();
  assert.equal(state.workflow.phase, 'idle');
  assert.equal(state.serverPort, overlay.port);
  assert.equal(state.demoRunning, false);
  const { manifest, availableFiles } = await (await fetch(overlay.url + '/api/manifest')).json();
  assert.deepEqual(Object.keys(availableFiles), AGENTS);
  for (const id of AGENTS) {
    assert.equal(manifest.characters[id].id, id);
    assert.ok(availableFiles[id].some((file) => /^(front\.png|idle\.webp)$/.test(file)));
  }
  assert.match((await fetch(overlay.url)).headers.get('content-type'), /text\/html/);
  assert.equal((await fetch(overlay.url + '/assets/logo.png')).headers.get('content-type'), 'image/png');
  assert.equal((await fetch(overlay.url + '/assets/%2e%2e%2fpackage.json')).status, 403);
  const task = await (await post(overlay.url, '/api/task', { title: 'Engine', assignee: 'codex' })).json();
  assert.equal(task.state.tasks[0].id, 't-1');
  const handoff = await (await post(overlay.url, '/api/handoff', {
    from: 'gemini', to: 'codex', summary: 'Schema', taskId: 't-1', artifact: 'schema.json',
  })).json();
  assert.equal(handoff.ok, true);
  assert.equal(handoff.state.activeHandoff.summary, 'Schema');
  assert.equal((await post(overlay.url, '/api/agent', { agentId: 'codex', status: 'unknown' })).status, 400);
  assert.equal((await fetch(overlay.url + '/api/reset', { method: 'POST', headers: { Origin: 'https://example.com' } })).status, 403);
});

test('serves protected settings, summons and quota refresh with redacted snapshots', async (t) => {
  const options = fixture(t);
  const requests = [];
  options.quotaOptions.fetchImpl = async (url, { headers }) => {
    requests.push({ url, headers });
    return Response.json({ is_available: true, balance_infos: [{ currency: 'USD', total_balance: '6.00' }] });
  };
  const { url, token, close } = await startServer({ ...options, dataDir: options.dir, port: 0 });
  t.after(close);
  assert.equal((await (await fetch(url + '/api/settings')).json()).autoDismissSec, 15);
  const update = await (await post(url, '/api/settings', {
    enabledAgents: { gemini: false, claude: false }, deepseekApiKey: 'http-test-key', geminiQuotaNote: 'Local',
  })).json();
  assert.equal(update.ok, true);
  assert.deepEqual(update.settings, update.state.settings);
  assert.equal(update.settings.enabledAgents.gemini, true);
  assert.equal(update.settings.hasDeepseekApiKey, true);
  assert.equal(JSON.stringify(update).includes('http-test-key'), false);
  assert.equal((await post(url, '/api/settings', { autoDismissSec: -1 })).status, 400);
  const resetsAt = '2026-12-12T00:00:00.000Z';
  fs.writeFileSync(path.join(options.dir, 'gemini-quota.json'), JSON.stringify({
    fiveHour: { usedPercent: 12.5, resetsAt }, sevenDay: { remainingPercent: 104 },
    planType: 'pro', model: 'gemini', statusText: '本地记录',
  }));
  const quotas = await (await fetch(url + '/api/quotas')).json();
  assert.equal(quotas.deepseek.balances.find((item) => item.currency === 'USD')?.total, '6.00');
  assert.equal(quotas.gemini.note, 'Local');
  assert.equal(quotas.gemini.status, 'ok');
  assert.equal(quotas.gemini.statusText, '本地记录');
  assert.equal(quotas.gemini.planType, 'pro');
  assert.equal(quotas.gemini.model, 'gemini');
  assert.deepEqual(quotas.gemini.fiveHour, { usedPercent: 12.5, remainingPercent: 87.5, resetsAt });
  assert.deepEqual(quotas.gemini.sevenDay, { usedPercent: 0, remainingPercent: 100, resetsAt: null });
  const refreshed = await (await post(url, '/api/quotas/refresh')).json();
  assert.equal(refreshed.ok, true);
  assert.deepEqual(refreshed.quotas, refreshed.state.quotas);
  assert.equal(requests.length, 2);
  assert.ok(requests.every(({ url, headers }) =>
    url === 'https://api.deepseek.com/user/balance' && headers.Authorization === 'Bearer http-test-key'));
  const summon = await fetch(url + '/api/summon', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Pet-Workflow-Instance': token, Origin: url },
    body: JSON.stringify({ action: 'summon_all' }),
  });
  assert.equal(summon.status, 200);
  const group = await summon.json();
  assert.deepEqual(group.state.visibleAgents, ['gemini', 'codex', 'deepseek']);
  assert.equal(group.state.agents.deepseek.pinnedSummon, true);
  const dismissed = await (await post(url, '/api/summon', { action: 'dismiss_all' })).json();
  assert.deepEqual(dismissed.state.visibleAgents, ['gemini']);
  assert.equal((await post(url, '/api/summon', { action: 'summon' })).status, 400);
  for (const endpoint of ['/api/settings', '/api/quotas']) {
    assert.equal((await fetch(url + endpoint, { headers: { Origin: 'https://example.com' } })).status, 403);
  }
});

test('serves settings, quotas and summon actions and broadcasts changes and lifetime deadlines over SSE', { timeout: 8000 }, async (t) => {
  const options = fixture(t);
  let requests = 0;
  const overlay = await startServer({ ...options, dataDir: options.dir, port: 0, statePollMs: 15000,
    quotaOptions: { env: {}, agyCommand: null, fetchImpl: async (url, request) => {
      assert.equal(url, 'https://api.deepseek.com/user/balance');
      assert.equal(request.headers.Authorization, 'Bearer settings-test-key');
      requests++;
      return Response.json({ is_available: true, balance_infos: [{ currency: 'CNY', total_balance: String(requests) }] });
    } },
  });
  const connection = new AbortController();
  t.after(async () => { connection.abort(); await overlay.close(); });
  const response = await fetch(overlay.url + '/api/events', { signal: AbortSignal.any([connection.signal, AbortSignal.timeout(6500)]) });
  const events = stateEvents(response.body);
  assert.deepEqual((await nextState(events)).visibleAgents, ['gemini']);
  const updated = await (await post(overlay.url, '/api/settings', {
    autoDismissSec: 1, deepseekApiKey: 'settings-test-key', enabledAgents: { claude: false },
  })).json();
  assert.equal(updated.ok, true);
  assert.equal(updated.settings.hasDeepseekApiKey, true);
  const quotas = await (await fetch(overlay.url + '/api/quotas')).json();
  assert.equal(quotas.deepseek.balances.find((item) => item.currency === 'CNY')?.total, '1');
  assert.equal(requests, 1);
  const publicSettings = await (await fetch(overlay.url + '/api/settings')).json();
  const state = await (await fetch(overlay.url + '/api/state')).json();
  assert.deepEqual(publicSettings, updated.settings);
  assert.deepEqual(state.settings, publicSettings);
  const overSse = await nextState(events, (s) => s.quotas.deepseek.status === 'ok');
  assert.doesNotMatch(JSON.stringify([updated, publicSettings, state, overSse]), /settings-test-key|"deepseekApiKey"/);
  assert.deepEqual(quotas, state.quotas);
  assert.equal(requests, 1);
  const fresh = await (await post(overlay.url, '/api/quotas/refresh')).json();
  assert.equal(fresh.ok, true);
  assert.equal(fresh.quotas.deepseek.balances.find((item) => item.currency === 'CNY')?.total, '2');
  assert.equal(requests, 2);
  await nextState(events, (s) => s.quotas.deepseek.balances.find((item) => item.currency === 'CNY')?.total === '2');
  assert.equal((await post(overlay.url, '/api/settings', { autoDismissSec: -1 })).status, 400);
  assert.equal((await post(overlay.url, '/api/summon', { action: 'dismiss' })).status, 400);
  const rally = await (await post(overlay.url, '/api/summon', { action: 'rally' })).json();
  assert.deepEqual(rally.state.visibleAgents, ['gemini', 'codex', 'deepseek']);
  const solo = await (await post(overlay.url, '/api/summon', { action: 'solo' })).json();
  assert.deepEqual(solo.state.visibleAgents, ['gemini']);
  const summon = await (await post(overlay.url, '/api/summon', {
    action: 'summon', agentId: 'deepseek', activity: 'Check edge cases', status: 'deepthink',
  })).json();
  assert.equal(summon.state.agents.deepseek.activity, 'Check edge cases');
  assert.ok(summon.state.agents.deepseek.justSummonedUntil);
  const portalEnded = await nextState(events, (s) => s.agents.deepseek.status === 'deepthink' && s.agents.deepseek.justSummonedUntil === null);
  assert.deepEqual(portalEnded.visibleAgents, ['gemini', 'deepseek']);
  const completed = await (await post(overlay.url, '/api/task', { title: 'Analyze', assignee: 'deepseek', status: 'done' })).json();
  assert.ok(completed.state.agents.deepseek.autoDismissAt);
  const dismissed = await nextState(events, (s) => s.tasks[0]?.status === 'done' && !s.agents.deepseek.summoned);
  assert.deepEqual(dismissed.visibleAgents, ['gemini']);
  assert.equal(dismissed.agents.deepseek.status, 'idle');
  await events.return();
});

test('streams workflow and Codex quota changes over SSE while ignoring standalone CLI activity', { timeout: 7000 }, async (t) => {
  const options = fixture(t);
  options.settingsStore.update({ autoDismissSec: 1 });
  const overlay = await startServer({
    ...options, dataDir: options.dir, port: 0, demoScale: 0.025, statePollMs: 10000,
  });
  const connection = new AbortController();
  t.after(async () => { connection.abort(); await overlay.close(); });
  const sse = await fetch(overlay.url + '/api/events', { signal: AbortSignal.any([connection.signal, AbortSignal.timeout(5500)]) });
  assert.match(sse.headers.get('content-type'), /text\/event-stream/);
  const events = stateEvents(sse.body);
  assert.equal((await nextState(events)).workflow.phase, 'idle');
  const { codexHome, claudeHome } = options.watcherOptions;
  session(codexHome, 'sessions', 'active.jsonl',
    { type: 'session_meta', payload: { cwd: '/code/unrelated-codex' } },
    { payload: { type: 'token_count', rate_limits: { primary: { used_percent: 14 } } } });
  session(claudeHome, 'projects', 'external/active.jsonl', { cwd: '/code/unrelated-claude' });
  const refreshed = await (await post(overlay.url, '/api/quotas/refresh')).json();
  assert.equal(refreshed.quotas.codex.fiveHour.remainingPercent, 86);
  assertCliSessionsIgnored(refreshed.state, ['default']);
  const quotaUpdate = await nextState(events, (state) => state.quotas.codex.status === 'ok');
  assertCliSessionsIgnored(quotaUpdate, ['default']);
  options.store.recordHandoff({ from: 'gemini', to: 'codex', summary: 'External write', durationMs: 350 });
  await nextState(events, (state) => state.activeHandoff?.summary === 'External write');
  await nextState(events, (state) => state.handoffs.length === 1 && state.activeHandoff === null);
  const demo = await (await post(overlay.url, '/api/demo/start')).json();
  assert.equal(demo.ok, true);
  assert.equal(demo.state.demoRunning, true);
  assert.deepEqual(demo.state.visibleAgents, ['gemini']);
  const final = await nextState(events, (state) => state.workflow.phase === 'done');
  assert.equal(final.demoRunning, false);
  assert.deepEqual(final.handoffs.map(({ from, to }) => [from, to]), [
    ['gemini', 'codex'], ['gemini', 'deepseek'], ['codex', 'claude'], ['deepseek', 'gemini'], ['claude', 'gemini'],
  ]);
  assert.equal(final.tasks.filter((task) => task.status === 'done').length, 4);
  assert.ok(AGENTS.every((id) => final.agents[id].status === 'proud'));
  assert.deepEqual(final.visibleAgents, AGENTS);
  const expired = await nextState(events, (state) => state.workflow.phase === 'done' && state.visibleAgents.length === 1);
  assertCliSessionsIgnored(expired, ['default']);
  assert.equal(expired.agents.deepseek.autoDismissAt, null);
  await post(overlay.url, '/api/demo/start');
  const stopped = await (await post(overlay.url, '/api/demo/stop')).json();
  assert.equal(stopped.state.demoRunning, false);
  const reset = await (await post(overlay.url, '/api/reset')).json();
  assert.equal(reset.state.workflow.phase, 'idle');
  assert.equal((await nextState(events, (state) => state.workflow.id === reset.state.workflow.id)).tasks.length, 0);
  await events.return();
});

test('calls all ten MCP tools and scopes workflows and demos with and without a running sidecar', { timeout: 8000 }, async (t) => {
  const options = fixture(t);
  const transport = new StdioClientTransport({
    command: process.execPath, args: [path.join(root, 'mcp', 'server.mjs')],
    env: { PET_WORKFLOW_DATA_DIR: options.dir },
  });
  const client = new Client({ name: 'pet-workflow-tests', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(transport);
  assert.deepEqual(client.getServerVersion(), { name: 'agy-pet-squad', version: '0.2.3' });
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name).sort(), [
    'workflow_demo', 'workflow_finish', 'workflow_get_state', 'workflow_handoff', 'workflow_select_project', 'workflow_set_agent',
    'workflow_settings', 'workflow_start', 'workflow_summon', 'workflow_update_task',
  ]);
  async function call(name, args = {}) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, undefined, result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  const started = await call('workflow_start', { title: 'Test', tasks: [{ title: 'Reason through edge cases', assignee: 'deepseek' }] });
  assert.deepEqual(started.taskIds, ['t-1']);
  assert.equal((await call('workflow_get_state')).workflow.title, 'Test');
  const updatedSettings = await call('workflow_settings', { companionMode: 'always', autoDismissSec: 23, enabledAgents: { claude: false } });
  assert.equal(updatedSettings.settings.companionMode, 'always');
  assert.equal(updatedSettings.settings.enabledAgents.claude, false);
  await call('workflow_settings', { companionMode: 'summon' });
  assert.equal((await call('workflow_summon', { action: 'summon_all' })).agents.claude.summoned, false);
  assert.equal((await call('workflow_summon', { action: 'dismiss_all' })).agents.deepseek.summoned, false);
  const summoned = await call('workflow_summon', { action: 'summon', agentId: 'deepseek', status: 'searching', activity: 'Analyze' });
  assert.equal(summoned.agents.deepseek.activity, 'Analyze');
  assert.equal((await call('workflow_set_agent', { agentId: 'deepseek', status: 'thinking' })).agent.status, 'thinking');
  const handoff = await call('workflow_handoff', { from: 'gemini', to: 'deepseek', toStatus: 'reading', summary: 'Context' });
  assert.equal(handoff.agents.deepseek, 'reading');
  const task = await call('workflow_update_task', { taskId: 't-1', status: 'in_progress' });
  assert.equal(task.agents.deepseek, 'deepthink');
  assert.equal((await call('workflow_finish')).workflow.phase, 'done');
  assert.equal(Date.parse(options.store.read().agents.deepseek.dismissAt) - Date.parse(options.store.read().updatedAt), 23000);
  options.settingsStore.update({ enabledAgents: { claude: true } });
  const offlineDemo = await call('workflow_demo');
  assert.equal(offlineDemo.workflow.phase, 'reviewing');
  assert.equal(options.store.read().handoffs.length, 5);
  const overlay = await startServer({ ...options, dataDir: options.dir, port: 0 });
  t.after(overlay.close);
  assert.equal((await call('workflow_demo')).demoRunning, true);
  assert.equal((await call('workflow_demo', { action: 'reset' })).workflow.phase, 'idle');
  assert.equal((await call('workflow_get_state')).tasks.length, 0);

  const workspacePath = 'C:\\src\\Tool Project';
  const readOverlay = async () => (await fetch(overlay.url + '/api/state')).json();
  await call('workflow_select_project', { projectId: 'default', autoFollow: false });
  await call('workflow_start', { workspacePath, title: 'Scoped', tasks: [{ title: 'Build', assignee: 'codex' }] });
  assertCliSessionsIgnored(await readOverlay(), ['default', 'tool-project']);
  await call('workflow_select_project', { projectId: 'tool-project' });
  const planned = await readOverlay();
  assert.equal(planned.agents.gemini.status, 'planning');
  assert.equal(planned.quotas.gemini.projectName, 'Tool Project');
  assertCliSessionsIgnored(planned, ['default', 'tool-project']);
  await call('workflow_update_task', { project: 'tool-project', taskId: 't-1', status: 'in_progress' });
  const dispatched = await readOverlay();
  assert.deepEqual(dispatched.visibleAgents, ['gemini', 'codex']);
  assert.equal(dispatched.agents.codex.status, 'writing');
  await call('workflow_handoff', { project: 'tool-project', from: 'codex', to: 'claude', summary: 'Design UI' });
  const handedOff = await readOverlay();
  assert.equal(handedOff.agents.claude.summoned, true);
  assert.equal(handedOff.agents.claude.activity, '接收成果：Design UI');
  await call('workflow_set_agent', { workspacePath, agentId: 'claude', status: 'reviewing', activity: 'Review UI' });
  assert.equal((await readOverlay()).agents.claude.status, 'reviewing');
  await call('workflow_summon', { workspacePath, action: 'summon', agentId: 'deepseek', status: 'thinking', pinned: true });
  const summonedOverlay = await readOverlay();
  assert.deepEqual(summonedOverlay.visibleAgents, AGENTS);
  assert.equal(summonedOverlay.agents.deepseek.status, 'thinking');
  assert.equal(summonedOverlay.agents.deepseek.pinnedSummon, true);
  await call('workflow_select_project', { projectId: 'default' });
  assert.equal((await call('workflow_finish', { project: 'tool-project' })).workflow.phase, 'done');
  const read = await call('workflow_get_state', { workspacePath, includeAllProjects: true });
  assert.equal(read.workflow.title, 'Scoped');
  assert.equal(read.activeProjectId, 'default');
  assert.equal(read.projectsMap.default.tasks.length, 0);
  assert.equal(read.projectsMap['tool-project'].handoffs.length, 1);
  assert.equal((await call('workflow_demo', { workspacePath })).demoRunning, true);
  assert.equal((await call('workflow_demo', { project: 'tool-project', action: 'reset' })).workflow.phase, 'idle');
  assert.equal((await call('workflow_select_project', { projectId: 'tool-project', autoFollow: true })).activeProjectId, 'tool-project');
});

test('resolves environment-selected data directories', () => {
  const { name } = JSON.parse(fs.readFileSync(path.join(root, 'plugin.json'), 'utf8'));
  assert.equal(resolveDataDir(), process.env.PET_WORKFLOW_DATA_DIR
    || path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', name));
});

test('installer installs AgyPetSquad, preserves custom art, handles legacy cleanup and uninstalls', { timeout: 10000 }, async (t) => {
  const { dir } = fixture(t);
  const source = path.join(dir, 'plugin-source');
  const home = path.join(dir, 'home');
  const installed = path.join(home, '.gemini', 'config', 'plugins', 'agy-pet-squad');
  const legacy = path.join(home, '.gemini', 'config', 'plugins', 'pet-workflow');
  for (const folder of ['scripts', 'shared', 'mcp', 'sidecars', 'skills/codex-bridge', 'ui', 'assets/characters/codex', 'overlay-host/dist', 'node_modules']) {
    fs.mkdirSync(path.join(source, folder), { recursive: true });
  }
  for (const name of ['plugin.json', 'mcp_config.json', 'package.json', 'LICENSE', 'NOTICE.md', 'skills/codex-bridge/SKILL.md', 'overlay-host/dist/PetWorkflowOverlay.exe']) {
    fs.writeFileSync(path.join(source, name), '');
  }
  const command = path.join(source, 'scripts', 'install-local.mjs');
  for (const name of ['install-local.mjs', 'plugin-files.mjs']) {
    fs.copyFileSync(path.join(root, 'scripts', name), path.join(source, 'scripts', name));
  }
  const install = (...args) => run(process.execPath, [command, ...args], { env: { ...process.env, USERPROFILE: home, HOME: home } });
  const art = (root, name) => path.join(root, 'assets', 'characters', 'codex', name);
  fs.writeFileSync(art(source, 'front.png'), 'stock front v1');
  fs.writeFileSync(art(source, 'side.png'), 'stock side v1');
  fs.writeFileSync(path.join(source, 'NOTICE.md'), 'Asset attribution');
  fs.mkdirSync(path.dirname(art(legacy, 'legacy.png')), { recursive: true });
  fs.writeFileSync(art(legacy, 'legacy.png'), 'custom legacy art');
  const pluginData = path.join(home, '.gemini', 'antigravity', 'plugin_data');
  const data = (folder, file) => path.join(pluginData, folder, file);
  fs.mkdirSync(path.join(pluginData, 'pet-workflow'), { recursive: true });
  fs.writeFileSync(data('pet-workflow', 'settings.json'), 'old settings');
  fs.writeFileSync(data('pet-workflow', 'overlay-server.json'), 'stale server');
  await install('--keep-legacy');
  assert.equal(fs.readFileSync(data('agy-pet-squad', 'settings.json'), 'utf8'), 'old settings');
  assert.equal(fs.existsSync(data('agy-pet-squad', 'overlay-server.json')), false);
  fs.writeFileSync(data('agy-pet-squad', 'settings.json'), 'new settings');
  assert.equal(fs.existsSync(legacy), true);
  assert.equal(fs.readFileSync(path.join(installed, 'NOTICE.md'), 'utf8'), 'Asset attribution');
  assert.equal(fs.existsSync(path.join(installed, 'skills', 'codex-bridge', 'SKILL.md')), true);
  await install();
  assert.equal(fs.existsSync(legacy), false);
  assert.equal(fs.readFileSync(data('agy-pet-squad', 'settings.json'), 'utf8'), 'new settings');
  assert.equal(fs.readFileSync(art(installed, 'legacy.png'), 'utf8'), 'custom legacy art');
  fs.writeFileSync(art(installed, 'front.png'), 'custom front');
  fs.writeFileSync(art(installed, 'working.png'), 'custom working');
  fs.writeFileSync(art(source, 'front.png'), 'stock front v2');
  fs.writeFileSync(art(source, 'side.png'), 'stock side v2');
  await install();
  assert.equal(fs.readFileSync(art(installed, 'front.png'), 'utf8'), 'custom front');
  assert.equal(fs.readFileSync(art(installed, 'working.png'), 'utf8'), 'custom working');
  assert.equal(fs.readFileSync(art(installed, 'side.png'), 'utf8'), 'stock side v2');
  await install('--overwrite-art');
  assert.equal(fs.readFileSync(art(installed, 'front.png'), 'utf8'), 'stock front v2');
  assert.equal(fs.existsSync(art(installed, 'working.png')), false);
  await install('--uninstall');
  assert.equal(fs.existsSync(installed), false);
});

test('always mode brings back companions that were dismissed by hand', async (t) => {
  const { dir, store, settingsStore, quotaOptions, watcherOptions } = fixture(t);
  store.applySummon({ action: 'dismiss_all' });
  assert.deepEqual(computeVisibleAgents(store.read(), { ...settingsStore.read(), companionMode: 'always' }), ['gemini']);
  const overlay = await startServer({ dataDir: dir, port: 0, noWindow: true, quotaOptions, watcherOptions });
  t.after(() => overlay.close());
  const response = await fetch(overlay.url + '/api/settings', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companionMode: 'always' }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(computeVisibleAgents(store.read(), settingsStore.read()), [...AGENTS]);
});

test('settings report where the DeepSeek key comes from without exposing it', (t) => {
  const { settingsStore } = fixture(t);
  const saved = process.env.DEEPSEEK_API_KEY;
  t.after(() => { if (saved === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = saved; });
  delete process.env.DEEPSEEK_API_KEY;
  assert.equal(settingsStore.toPublic().deepseekKeySource, null);
  process.env.DEEPSEEK_API_KEY = 'env-key';
  assert.equal(settingsStore.toPublic().deepseekKeySource, 'env');
  settingsStore.update({ deepseekApiKey: 'saved-key' });
  const settings = settingsStore.toPublic();
  assert.equal(settings.deepseekKeySource, 'settings');
  assert.equal(JSON.stringify(settings).includes('saved-key'), false);
});

test('dispatch quota script treats a renewable Claude token as signed in', async (t) => {
  const { dir } = fixture(t);
  const script = path.join(root, 'skills', 'dual-ai-orchestrator', 'scripts', 'quota-tracker.mjs');
  const check = async (oauth) => {
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', '.credentials.json'), JSON.stringify({ claudeAiOauth: oauth }));
    const { stdout } = await run(process.execPath, [script, 'check'], {
      env: { ...process.env, USERPROFILE: dir, HOME: dir, CLAUDE_HOME: '', CLAUDE_CONFIG_DIR: '', CODEX_HOME: '' },
    });
    return JSON.parse(stdout).claude;
  };
  const expired = { accessToken: 'test', expiresAt: 1 };
  assert.deepEqual([(await check({ ...expired, refreshToken: 'test' })).status, (await check({ ...expired, refreshToken: 'test' })).activated], ['renewable', true]);
  assert.equal((await check({ ...expired, refreshToken: 'test', refreshTokenExpiresAt: 1 })).activated, false);
  assert.equal((await check(expired)).status, 'expired');
});
