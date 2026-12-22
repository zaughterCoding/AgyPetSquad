import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { watch } from 'node:fs';
import { mkdir, readFile, readdir, realpath, rename, writeFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  AGENTS, VALID_AGENT_STATUSES, VALID_TASK_STATUSES, WorkflowInputError, WorkflowStore,
  computeVisibleAgents, resolveDataDir,
} from '../../shared/workflow-store.mjs';
import { demoSteps } from '../../shared/workflow-demo.mjs';
import { QuotaService } from './quota-service.mjs';
import { SessionActivityWatcher } from './session-watcher.mjs';
import { SettingsStore } from '../../shared/settings-store.mjs';

const PLUGIN_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ASSETS_ROOT = path.join(PLUGIN_ROOT, 'assets');
const STATIC_PAGES = new Map([
  ['/', 'index.html'], ['/index.html', 'index.html'], ['/styles.css', 'styles.css'], ['/app.js', 'app.js'],
  ['/hud.html', 'hud.html'], ['/hud.css', 'hud.css'], ['/hud.js', 'hud.js'],
  ['/pet.html', 'pet.html'], ['/pet.css', 'pet.css'], ['/pet.js', 'pet.js'],
]);
const MIME = {
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp',
};
const agent = z.enum(AGENTS);
const status = z.enum(VALID_AGENT_STATUSES);
const id = z.string().trim().min(1);
const projectFields = { project: z.string().optional(), workspacePath: z.string().optional(), projectName: z.string().optional() };
const projectScope = z.object(projectFields);
const selectProjectBody = z.object({ projectId: id.optional(), autoFollow: z.boolean().optional() });
const windowHintBody = z.object({ windowTitle: id });
const agentBody = z.object({
  ...projectFields, agentId: agent, status, activity: z.string().optional(), currentTaskId: id.nullish(),
});
const taskBody = z.object({
  ...projectFields, taskId: id.optional(), id: id.optional(), title: id.optional(), assignee: agent.optional(),
  status: z.enum(VALID_TASK_STATUSES).optional(), detail: z.string().optional(), activity: z.string().optional(),
}).refine((task) => task.taskId || task.id || task.title, 'Provide a task ID or title');
const handoffBody = z.object({
  ...projectFields, from: agent, to: agent, summary: id, taskId: id.nullish(), artifact: z.string().optional(),
  fromStatus: status.optional(), toStatus: status.optional(), fromActivity: z.string().optional(),
  toActivity: z.string().optional(), durationMs: z.number().min(0).max(8e15).optional(),
});
const summonBody = z.object({
  ...projectFields, action: z.enum(['summon', 'dismiss', 'summon_all', 'dismiss_all', 'rally', 'solo']),
  agentId: agent.optional(), status: status.optional(), activity: z.string().optional(), pinned: z.boolean().optional(),
});

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function requestBody(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new HttpError(415, 'Expected application/json');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 65536) {
      req.resume();
      throw new HttpError(413, 'Request body too large');
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

async function optionalProjectScope(req) {
  if (!req.headers['transfer-encoding'] && Number(req.headers['content-length'] ?? 0) === 0) return {};
  return projectScope.parse(await requestBody(req));
}

async function manifestInfo() {
  const root = path.join(ASSETS_ROOT, 'characters');
  const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
  const availableFiles = {};
  for (const id of AGENTS) {
    try {
      const files = await readdir(path.join(root, id), { withFileTypes: true });
      availableFiles[id] = files
        .filter((file) => file.isFile() && /\.(png|webp|svg)$/i.test(file.name))
        .map((file) => file.name).sort();
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      availableFiles[id] = [];
    }
  }
  return { manifest, availableFiles };
}

async function sendStatic(res, pathname, head) {
  let file;
  if (STATIC_PAGES.has(pathname)) {
    file = path.join(PLUGIN_ROOT, 'ui', STATIC_PAGES.get(pathname));
  } else if (pathname.startsWith('/assets/')) {
    const segments = pathname.slice('/assets/'.length).split('/');
    if (segments.some((part) => !part || part === '.' || part === '..' || /[\\:\0]/.test(part) || /[. ]$/.test(part))) {
      throw new HttpError(403, 'Invalid asset path');
    }
    const root = await realpath(ASSETS_ROOT);
    file = await realpath(path.join(root, ...segments));
    const relative = path.relative(root, file);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new HttpError(403, 'Invalid asset path');
    }
  } else {
    throw new HttpError(404, 'Not found');
  }
  if (!(await stat(file)).isFile()) throw new HttpError(404, 'Not found');
  const body = head ? undefined : await readFile(file);
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once('error', onError);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', onError);
      resolve(server.address().port);
    });
  });
}

export async function startServer({
  dataDir = resolveDataDir(), port = Number(process.env.PET_WORKFLOW_PORT || 17892),
  watcherOptions, quotaOptions, statePollMs = 500, demoScale = 1,
} = {}) {
  const store = new WorkflowStore(dataDir);
  const settingsStore = new SettingsStore(store.dataDir);
  const quotaService = new QuotaService({ ...watcherOptions, ...quotaOptions, dataDir: store.dataDir });
  const sessionWatcher = new SessionActivityWatcher({
    store, settingsStore, onChange: safeBroadcast, ...watcherOptions,
  });
  await mkdir(store.dataDir, { recursive: true });
  const clients = new Set();
  const token = randomUUID();
  let serverPort;
  let lastPublished;
  const demos = new Map();
  let closed = false;
  let watcher;
  let expiryTimer;

  function snapshot(projectId) {
    const settings = settingsStore.read();
    const state = store.read(projectId);
    const demoRunning = demos.has(projectId ?? state.activeProjectId);
    const visibleAgents = computeVisibleAgents(state, demoRunning ? { ...settings, companionMode: 'summon' } : settings);
    for (const id of AGENTS) {
      const agent = state.agents[id];
      const summoned = visibleAgents.includes(id);
      const rollCallEnds = Date.parse(agent.summonedAt) + 1800;
      state.agents[id] = {
        ...agent, summoned, resident: id === 'gemini', autoDismissAt: agent.dismissAt,
        justSummonedUntil: id !== 'gemini' && summoned && rollCallEnds > Date.now()
          ? new Date(rollCallEnds).toISOString() : null,
      };
    }
    const quotas = quotaService.getSnapshot({ settings, state });
    if (quotas?.gemini && !quotas.gemini.metrics && Array.isArray(quotas.gemini.rows)) {
      quotas.gemini.metrics = quotas.gemini.rows.map((row) => ({ ...row, percent: row.remainingPercent }));
    }
    return {
      ...state, settings: settingsStore.toPublic(settings), visibleAgents, quotas,
      demoRunning, serverPort,
    };
  }

  function broadcast(state = snapshot()) {
    if (closed) return;
    const payload = JSON.stringify(state);
    if (payload !== lastPublished) {
      lastPublished = payload;
      for (const client of clients) {
        if (client.writableLength > 256 * 1024) client.destroy();
        else client.write(`event: state\ndata: ${payload}\n\n`);
      }
    }
    clearTimeout(expiryTimer);
    const expiries = [Date.parse(state.activeHandoff?.expiresAt)];
    for (const agent of Object.values(state.agents)) {
      expiries.push(Date.parse(agent.justSummonedUntil));
      if (!state.tasks.some((task) => task.assignee === agent.id && ['in_progress', 'review'].includes(task.status))) {
        expiries.push(Date.parse(agent.statusResetAt));
        if (!agent.pinnedSummon) expiries.push(Date.parse(agent.dismissAt));
      }
    }
    const soonest = Math.min(...expiries.filter(Number.isFinite));
    if (Number.isFinite(soonest)) {
      expiryTimer = setTimeout(safeBroadcast, Math.max(1, Math.min(soonest - Date.now(), 2147483647)));
    }
  }

  function safeBroadcast() {
    try { broadcast(); }
    catch (error) { console.error('Pet Workflow state update failed:', error.message); }
  }

  async function refreshQuotas(forceRefresh = false) {
    await quotaService.getAllQuotas({ settings: settingsStore.read(), forceRefresh });
    const state = snapshot();
    broadcast(state);
    return state;
  }

  function refreshInBackground() {
    void refreshQuotas().catch(() => console.error('Pet Workflow quota update failed.'));
  }

  const autoDismissMs = () => settingsStore.read().autoDismissSec * 1000;

  function stopDemo(projectId) {
    clearTimeout(demos.get(projectId));
    demos.delete(projectId);
  }

  function startDemo(scope) {
    const project = store.resolveProjectId(scope);
    if (demos.has(project)) return project;
    const state = demoSteps[0][1](store, autoDismissMs(), { ...scope, project: scope.project?.trim() || project });
    const workflowId = state.workflow.id;
    const start = Date.now();
    function schedule(index) {
      const [time, apply] = demoSteps[index];
      demos.set(project, setTimeout(() => {
        try {
          if (store.read(project).workflow.id !== workflowId) stopDemo(project);
          else {
            apply(store, autoDismissMs(), { project, followProject: false });
            if (index + 1 === demoSteps.length) stopDemo(project);
            else schedule(index + 1);
          }
        } catch (error) {
          stopDemo(project);
          console.error('Pet Workflow demo failed:', error.message);
        }
        safeBroadcast();
      }, Math.max(0, start + time * demoScale - Date.now())));
    }
    schedule(1);
    return project;
  }

  async function handle(req, res) {
    const host = req.headers.host;
    if (host !== `127.0.0.1:${serverPort}` && host !== `localhost:${serverPort}`) {
      throw new HttpError(403, 'Expected loopback host');
    }
    let pathname;
    try { pathname = decodeURIComponent(req.url.split('?', 1)[0]); }
    catch { throw new HttpError(400, 'Invalid URL'); }
    if (pathname.startsWith('/api/') || req.method === 'POST') {
      const { origin, 'sec-fetch-site': site, 'x-pet-workflow-instance': instance } = req.headers;
      if ((origin && origin !== `http://${host}`) || (site && !['same-origin', 'none'].includes(site))) {
        throw new HttpError(403, 'Expected same-origin request');
      }
      if (instance && instance !== token) throw new HttpError(409, 'Overlay instance changed');
    }
    if (req.method === 'GET') {
      if (pathname === '/api/state') return json(res, 200, snapshot());
      if (pathname === '/api/settings') return json(res, 200, settingsStore.toPublic());
      if (pathname === '/api/quotas') return json(res, 200, (await refreshQuotas()).quotas);
      if (pathname === '/api/manifest') return json(res, 200, await manifestInfo());
      if (pathname === '/api/events') {
        const state = snapshot();
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        broadcast(state);
        res.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
        clients.add(res);
        res.once('close', () => clients.delete(res));
        return;
      }
    }
    if (req.method === 'GET' || req.method === 'HEAD') return sendStatic(res, pathname, req.method === 'HEAD');
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
    let fields;
    let scope;
    switch (pathname) {
      case '/api/project/select':
        store.selectProject(selectProjectBody.parse(await requestBody(req)));
        break;
      case '/api/project/window-hint': {
        const { windowTitle } = windowHintBody.parse(await requestBody(req));
        const { matched, changed, projectId } = store.matchProjectByWindowTitle(windowTitle);
        if (changed) broadcast();
        return json(res, 200, { ok: true, matched, changed, activeProjectId: projectId });
      }
      case '/api/quotas/refresh': {
        const state = await refreshQuotas(true);
        return json(res, 200, { ok: true, quotas: state.quotas, state });
      }
      case '/api/settings': {
        const patch = await requestBody(req);
        const settings = settingsStore.update(patch);
        if (patch.companionMode === 'always') store.clearManualDismissals();
        fields = { settings: settingsStore.toPublic(settings) };
        refreshInBackground();
        break;
      }
      case '/api/summon': {
        const action = summonBody.parse(await requestBody(req));
        scope = action;
        const { enabledAgents } = settingsStore.read();
        store.applySummon(action, AGENTS.filter((id) => enabledAgents[id] !== false));
        break;
      }
      case '/api/demo/start': {
        const project = startDemo(await optionalProjectScope(req));
        scope = { project };
        break;
      }
      case '/api/demo/stop': stopDemo(store.read().activeProjectId); break;
      case '/api/reset': {
        scope = await optionalProjectScope(req);
        const project = store.resolveProjectId(scope);
        stopDemo(project);
        store.reset({ ...scope, project: scope.project?.trim() || project });
        break;
      }
      case '/api/agent':
        scope = agentBody.parse(await requestBody(req));
        store.setAgent(scope);
        break;
      case '/api/handoff':
        scope = handoffBody.parse(await requestBody(req));
        store.recordHandoff({ ...scope, autoDismissMs: autoDismissMs() });
        break;
      case '/api/task': {
        const task = taskBody.parse(await requestBody(req));
        scope = task;
        store.updateTask({ ...task, taskId: task.taskId ?? task.id, autoDismissMs: autoDismissMs() });
        break;
      }
      default: throw new HttpError(404, 'Not found');
    }
    const state = snapshot();
    broadcast(state);
    const projectId = scope && store.resolveProjectId(scope);
    json(res, 200, { ok: true, ...fields, state: projectId && projectId !== state.activeProjectId ? snapshot(projectId) : state });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      const clientError = error instanceof WorkflowInputError || error instanceof z.ZodError;
      const missing = ['ENOENT', 'ENOTDIR'].includes(error.code);
      const status = error.status ?? (clientError ? 400 : missing ? 404 : 500);
      if (status === 500) console.error('Pet Workflow HTTP error:', error.message);
      if (!res.headersSent) json(res, status, { ok: false, error: status === 500 ? 'Internal server error' : status === 404 ? 'Not found' : error.message });
      else res.destroy();
    });
  });
  try { serverPort = await listen(server, port); }
  catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    serverPort = await listen(server, 0);
  }

  const url = `http://127.0.0.1:${serverPort}`;
  const discovery = path.join(store.dataDir, 'overlay-server.json');
  const discoveryTemp = `${discovery}.${token}.tmp`;
  try {
    await writeFile(discoveryTemp, JSON.stringify({ port: serverPort, token }));
    await rename(discoveryTemp, discovery);
  } catch (error) {
    await rm(discoveryTemp, { force: true });
    console.error('Pet Workflow server discovery failed:', error.message);
  }
  try {
    watcher = watch(store.dataDir, (_event, name) => {
      if (!name || ['state.json', 'settings.json', 'gemini-quota.json'].includes(name)) safeBroadcast();
    });
    watcher.on('error', () => watcher.close());
  } catch {
    // Polling also handles filesystems without directory notifications.
  }
  const stateTimer = setInterval(safeBroadcast, statePollMs);
  const quotaTimer = setInterval(refreshInBackground, 10000);
  await sessionWatcher.start();
  refreshInBackground();
  const keepalive = setInterval(() => {
    for (const client of clients) client.write(': keepalive\n\n');
  }, 15000);

  let closePromise;
  function close() {
    if (closePromise) return closePromise;
    closed = true;
    for (const projectId of demos.keys()) stopDemo(projectId);
    clearTimeout(expiryTimer);
    clearInterval(stateTimer);
    clearInterval(quotaTimer);
    clearInterval(keepalive);
    sessionWatcher.close();
    watcher?.close();
    for (const client of clients) client.end();
    closePromise = new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    server.closeAllConnections();
    return closePromise;
  }
  return { server, port: serverPort, url, token, store, sessionWatcher, close };
}

async function run() {
  const dataDir = path.resolve(resolveDataDir());
  await mkdir(dataDir, { recursive: true });
  process.chdir(dataDir);
  const overlay = await startServer({ dataDir });
  console.log(`Pet Workflow overlay preview: ${overlay.url}`);
  const executable = path.join(PLUGIN_ROOT, 'overlay-host', 'dist', 'PetWorkflowOverlay.exe');
  if (process.platform === 'win32' && !process.argv.includes('--preview') && process.env.PET_WORKFLOW_NO_HOST !== '1') {
    if (!(await stat(executable).catch((error) => error.code === 'ENOENT' ? null : Promise.reject(error)))?.isFile()) {
      console.error(`Pet Workflow overlay host is missing at ${executable}. Run npm run build:overlay.`);
    } else {
      const child = spawn(executable, ['--url', overlay.url, '--hud-url', `${overlay.url}/hud.html`, '--prefs', path.join(dataDir, 'window-prefs.json'),
        '--parent-pid', String(process.pid), '--instance-token', overlay.token], { stdio: 'ignore' });
      child.on('error', (error) => console.error('Pet Workflow overlay host failed:', error.message));
      child.on('exit', (code) => {
        if (code) console.error(`Pet Workflow overlay host exited with code ${code}.`);
      });
      // The host watches our PID and closes its tray and WebView2 when we exit.
      child.unref();
    }
  }
  const shutdown = () => overlay.close();
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await run();
}
