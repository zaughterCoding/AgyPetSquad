import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const AGENTS = Object.freeze(['gemini', 'codex', 'claude', 'deepseek']);
export const VALID_AGENT_STATUSES = Object.freeze([
  'idle', 'sleeping', 'tired', 'planning', 'thinking', 'deepthink', 'reading', 'working', 'writing',
  'running', 'searching', 'designing', 'drawing', 'reviewing', 'delegating', 'handoff', 'asking', 'blocked', 'done', 'proud',
]);
export const VALID_TASK_STATUSES = Object.freeze(['pending', 'in_progress', 'review', 'blocked', 'done']);
export const DEFAULT_AUTO_DISMISS_MS = 15000;
const PHASES = ['idle', 'planning', 'coding', 'designing', 'reasoning', 'reviewing', 'blocked', 'done'];
const PROFILES = {
  gemini: { name: '氖基米', role: '常驻主宠 · 总架构师 & 验收', activity: '乖乖待命中，等主人派活~' },
  codex: { name: 'Codex', role: '后端引擎 & 逻辑', activity: '龙翼收拢待命中...' },
  claude: { name: 'Claude', role: '前端视觉 & 交互', activity: '整理调色板待命中~' },
  deepseek: { name: 'DeepSeek', role: '深度推理 & 算法分析', activity: '深海待命中…' },
};
const CELEBRATIONS = {
  gemini: '验收通过！四位伙伴圆满完工 ✨',
  codex: '后端顺利交付，龙翼撒花！',
  claude: '界面与动效完成，调色板撒花！',
  deepseek: '推理与算法验证完成！',
};
export const WORK_STATUS = Object.freeze({ gemini: 'working', codex: 'writing', claude: 'drawing', deepseek: 'deepthink' });
const PHASE_BY_STATUS = {
  planning: 'planning', working: 'coding', writing: 'coding', designing: 'designing',
  running: 'coding', drawing: 'designing', deepthink: 'reasoning', reviewing: 'reviewing', blocked: 'blocked',
};
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const busy = (error) => ['EPERM', 'EBUSY', 'EACCES'].includes(error.code);
const now = () => new Date().toISOString();

// Antigravity deletes plugin_data folders that match no installed plugin, so this must equal the name in plugin.json.
export function resolveDataDir() {
  return process.env.PET_WORKFLOW_DATA_DIR || path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-pet-squad');
}

export class WorkflowInputError extends Error {}

function projectBasename(value) {
  return value?.trim().split(/[\\/]/).filter(Boolean).at(-1)?.replace(/^[a-z]:$/i, '') ?? '';
}

export function normalizeProjectId(projectOrPath) {
  if (typeof projectOrPath !== 'string') return 'default';
  return projectBasename(projectOrPath).normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}_-]+/gu, '-').replace(/^[-_]+|[-_]+$/g, '') || 'default';
}

function workspaceKey(workspacePath) {
  if (!workspacePath?.trim()) return '';
  const value = workspacePath.trim();
  return /^(?:[a-z]:|\\\\)/i.test(value)
    ? path.win32.normalize(value).replace(/\\+$/, '').toLowerCase()
    : path.posix.normalize(value).replace(/\/$/, '') || '/';
}

export function resolveProjectId(state, { project, workspacePath } = {}) {
  if (project?.trim()) return normalizeProjectId(project);
  const key = workspaceKey(workspacePath);
  if (!key) return state.activeProjectId;
  const registered = Object.values(state.projects).find((item) => workspaceKey(item.workspacePath) === key);
  if (registered) return registered.id;
  const id = normalizeProjectId(workspacePath);
  const existing = Object.hasOwn(state.projects, id) ? state.projects[id] : undefined;
  return id === 'default' || existing?.workspacePath ? `${id}-${createHash('sha256').update(key).digest('hex').slice(0, 12)}` : id;
}

export function readJson(file) {
  for (const candidate of [file, `${file}.bak`, file]) {
    try { return JSON.parse(fs.readFileSync(candidate, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

export function writeAtomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  const backup = `${file}.bak`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600, flush: true });
    for (const delay of [10, 25, 50, 100, 0]) {
      try {
        fs.renameSync(temp, file);
        break;
      } catch (error) {
        if (!busy(error)) throw error;
        if (delay) {
          sleep(delay);
          continue;
        }
        // Keep the previous snapshot readable while replacing a busy destination.
        if (fs.existsSync(file)) fs.renameSync(file, backup);
        try { fs.renameSync(temp, file); }
        catch (replaceError) {
          if (fs.existsSync(backup)) fs.renameSync(backup, file);
          throw replaceError;
        }
      }
    }
    fs.rmSync(backup, { force: true });
    return value;
  } finally {
    fs.rmSync(temp, { force: true, maxRetries: 2 });
  }
}

export function computeVisibleAgents(state, settings) {
  return AGENTS.filter((id) => id === 'gemini' || (settings.enabledAgents[id] !== false
    && (state.agents[id].summoned || (settings.companionMode === 'always' && state.agents[id].source !== 'manual-dismiss'))));
}

const PLACEHOLDER_TITLE = '待命中 · 多 AI 协作舞台';
const RESTING_STATUSES = ['idle', 'sleeping', 'tired'];

function requireChoice(value, choices, name) {
  if (!choices.includes(value)) throw new WorkflowInputError(`Invalid ${name}: ${value}`);
}

function requireText(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw new WorkflowInputError(`${name} is required`);
}

function makeIdle(time = now()) {
  return {
    updatedAt: time,
    workflow: {
      id: `wf-${randomUUID()}`, title: PLACEHOLDER_TITLE,
      phase: 'idle', startedAt: null, finishedAt: null, handoffCount: 0,
    },
    agents: Object.fromEntries(AGENTS.map((id) => [id, {
      id, ...PROFILES[id], status: 'idle', currentTaskId: null, source: 'orchestrator',
      summoned: id === 'gemini', pinnedSummon: id === 'gemini',
      summonedAt: id === 'gemini' ? time : null, dismissAt: null, statusResetAt: null, updatedAt: time,
    }])),
    tasks: [],
    handoffs: [],
    activeHandoff: null,
  };
}

function makeTask(task, id) {
  requireText(task.title, 'Task title');
  requireChoice(task.assignee, AGENTS, 'assignee');
  return {
    id, title: task.title, assignee: task.assignee, status: 'pending',
    detail: task.detail ?? '', startedAt: null, finishedAt: null,
  };
}

function nextTaskId(ids) {
  let index = 1;
  while (ids.has(`t-${index}`)) index++;
  return `t-${index}`;
}

function setAgent(state, id, changes, time) {
  Object.assign(state.agents[id], { statusResetAt: null }, changes, { updatedAt: time });
}

function arrival(agent, time) {
  return { summoned: true, summonedAt: agent.summoned ? agent.summonedAt ?? time : time, dismissAt: null, statusResetAt: null };
}

function departure(id) {
  return {
    summoned: false, pinnedSummon: false, dismissAt: null, statusResetAt: null, status: 'idle',
    currentTaskId: null, activity: PROFILES[id].activity,
  };
}

function deadline(time, ms) {
  if (ms === null) return null;
  if (!Number.isFinite(ms) || ms < 0 || ms > 8e15) throw new WorkflowInputError('Invalid dismissal delay');
  return new Date(Date.parse(time) + ms).toISOString();
}

function hasTask(state, id, statuses) {
  return state.tasks.some((task) => task.assignee === id && statuses.includes(task.status));
}

function syncTaskAgent(state, id, taskId, source, time) {
  const agent = state.agents[id];
  const active = state.tasks.filter((task) =>
    (task.assignee === id && ['in_progress', 'blocked'].includes(task.status))
    || (id === 'gemini' && task.status === 'review'));
  const task = active.find((item) => item.id === taskId)
    ?? active.find((item) => item.id === agent.currentTaskId) ?? active[0];
  if (task) {
    if (task.id === agent.currentTaskId && task.id !== taskId) return;
    const status = { in_progress: WORK_STATUS[id], blocked: 'blocked', review: 'reviewing' }[task.status];
    setAgent(state, id, { ...arrival(agent, time), status, activity: task.detail || task.title, currentTaskId: task.id, source }, time);
  } else if (agent.currentTaskId === taskId) {
    setAgent(state, id, { status: 'idle', activity: PROFILES[id].activity, currentTaskId: null, source }, time);
  }
}

function updatePhase(state, status) {
  if (state.tasks.some((task) => task.status === 'blocked') || status === 'blocked'
      || AGENTS.some((id) => state.agents[id].status === 'blocked')) {
    state.workflow.phase = 'blocked';
    return;
  }
  const active = state.tasks.find((task) => task.status === 'in_progress');
  const current = AGENTS.map((id) => PHASE_BY_STATUS[state.agents[id].status]).find(Boolean);
  const phase = PHASE_BY_STATUS[status]
    ?? (state.tasks.some((task) => task.status === 'review') ? 'reviewing' : undefined)
    ?? PHASE_BY_STATUS[WORK_STATUS[active?.assignee]] ?? current;
  if (phase) state.workflow.phase = phase;
  else if (state.workflow.phase === 'blocked') state.workflow.phase = 'planning';
}

// Dispatches without startWorkflow never get a finishWorkflow, so settle them once everyone is resting.
function settleAdHocWorkflow(workflow, tasks, agents) {
  if (workflow.title !== PLACEHOLDER_TITLE || tasks.length || ['idle', 'done'].includes(workflow.phase)) return;
  if (!AGENTS.every((id) => RESTING_STATUSES.includes(agents[id].status))) return;
  Object.assign(workflow, { phase: 'idle', startedAt: null, finishedAt: null });
}

function participated(state, id) {
  const since = Date.parse(state.workflow.startedAt) || 0;
  return state.tasks.some((task) => task.assignee === id && task.startedAt)
    || state.handoffs.some((item) => [item.from, item.to].includes(id) && Date.parse(item.timestamp) >= since);
}

function removeLock(directory, owner) {
  try {
    fs.unlinkSync(path.join(directory, owner));
    fs.rmdirSync(directory);
  } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY'].includes(error.code)) throw error;
  }
}

function clearDeadOwner(directory) {
  let owner;
  try {
    [owner] = fs.readdirSync(directory);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!owner) {
    try { fs.rmdirSync(directory); }
    catch (error) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error; }
    return;
  }
  if (!/^\d+-[a-f0-9-]+$/.test(owner)) return;
  try {
    process.kill(Number(owner.split('-')[0]), 0);
  } catch (error) {
    if (error.code === 'ESRCH') removeLock(directory, owner);
  }
}

export function withFileLock(dataDir, name, change) {
  fs.mkdirSync(dataDir, { recursive: true });
  const lock = path.join(dataDir, `${name}.lock`);
  const owner = `${process.pid}-${randomUUID()}`;
  const candidate = path.join(dataDir, `.${owner}.lock`);
  fs.mkdirSync(candidate);
  let acquired = false;
  try {
    fs.writeFileSync(path.join(candidate, owner), '');
    const deadline = Date.now() + 2000;
    while (!acquired) {
      try {
        fs.renameSync(candidate, lock);
        acquired = true;
      } catch (error) {
        if ((!busy(error) && !['EEXIST', 'ENOTEMPTY'].includes(error.code)) || Date.now() >= deadline) throw error;
        clearDeadOwner(lock);
        sleep(15);
      }
    }
    return change();
  } finally {
    removeLock(acquired ? lock : candidate, owner);
  }
}

function normalizeProject(saved, initial, id, currentTime) {
  const workflow = { ...initial.workflow, ...saved.workflow };
  workflow.handoffCount = saved.workflow?.handoffCount ?? (Array.isArray(saved.handoffs) ? saved.handoffs.length : 0);
  if (!PHASES.includes(workflow.phase)) workflow.phase = 'idle';
  const tasks = Array.isArray(saved.tasks)
    ? saved.tasks.filter((task) => task?.id && AGENTS.includes(task.assignee)).map((task) => ({
      detail: '', startedAt: null, finishedAt: null, ...task,
      status: VALID_TASK_STATUSES.includes(task.status) ? task.status : 'pending',
    }))
    : [];
  const agents = Object.fromEntries(AGENTS.map((id) => {
    const previous = saved.agents?.[id];
    const profile = initial.agents[id];
    const agent = Object.fromEntries(Object.entries(profile).map(([key, value]) => [key, previous?.[key] ?? value]));
    Object.assign(agent, { id, name: profile.name, role: profile.role });
    if (!VALID_AGENT_STATUSES.includes(agent.status)) agent.status = 'idle';
    const busyTask = tasks.some((task) => task.assignee === id && ['in_progress', 'review'].includes(task.status));
    if (id === 'gemini') Object.assign(agent, { summoned: true, pinnedSummon: true, dismissAt: null });
    else {
      agent.summoned = previous?.summoned ?? !['idle', 'done', 'proud', 'sleeping', 'tired'].includes(agent.status);
      agent.pinnedSummon = previous?.pinnedSummon ?? previous?.keepOnStage ?? false;
      agent.dismissAt = previous && 'dismissAt' in previous ? previous.dismissAt : previous?.autoDismissAt ?? null;
      if (agent.summoned) agent.summonedAt ??= agent.updatedAt;
      if (!agent.pinnedSummon && Date.parse(agent.dismissAt) <= currentTime && !busyTask) {
        Object.assign(agent, departure(id));
      }
    }
    const resetAt = Date.parse(agent.statusResetAt);
    const legacyStaleProud = !agent.statusResetAt && agent.pinnedSummon && agent.status === 'proud'
      && workflow.phase === 'done' && Date.parse(agent.updatedAt) + DEFAULT_AUTO_DISMISS_MS <= currentTime;
    if (agent.summoned && !busyTask && ['done', 'proud'].includes(agent.status)
        && ((Number.isFinite(resetAt) && resetAt <= currentTime) || legacyStaleProud)) {
      Object.assign(agent, { status: 'idle', activity: profile.activity, currentTaskId: null, statusResetAt: null });
    }
    return [id, agent];
  }));
  settleAdHocWorkflow(workflow, tasks, agents);
  const expiresAt = Date.parse(saved.activeHandoff?.expiresAt);
  return {
    id, name: saved.name ?? (id === 'default' ? '默认工作区' : id), workspacePath: saved.workspacePath ?? '',
    updatedAt: saved.updatedAt ?? initial.updatedAt, workflow, agents, tasks,
    handoffs: Array.isArray(saved.handoffs) ? saved.handoffs.slice(-50) : [],
    activeHandoff: expiresAt > currentTime ? saved.activeHandoff : null,
  };
}

function projectInfo({ id, name, workspacePath, updatedAt }) {
  return { id, name, workspacePath, updatedAt };
}

function view(state, projectId = state.activeProjectId) {
  const project = Object.hasOwn(state.projects, projectId) ? state.projects[projectId] : undefined;
  if (!project) throw new WorkflowInputError(`Unknown project: ${projectId}`);
  const { workflow, agents, tasks, handoffs, activeHandoff } = project;
  return {
    version: 2, updatedAt: project.updatedAt, workflow, agents, tasks, handoffs, activeHandoff,
    activeProjectId: state.activeProjectId, activeProject: projectInfo(state.projects[state.activeProjectId]),
    autoFollowProject: state.autoFollowProject,
    projects: Object.values(state.projects).map((item) => ({
      ...projectInfo(item), phase: item.workflow.phase,
      activeAgents: AGENTS.filter((id) => item.agents[id].summoned),
      taskCount: item.tasks.length, doneCount: item.tasks.filter((task) => task.status === 'done').length,
    })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
  };
}

function ensureBucket(state, { project, workspacePath, projectName }, time) {
  const id = resolveProjectId(state, { project, workspacePath });
  const existing = Object.hasOwn(state.projects, id) ? state.projects[id] : undefined;
  const name = projectName?.trim() || (existing?.workspacePath ? existing.name : projectBasename(workspacePath))
    || existing?.name || (id === 'default' ? '默认工作区' : projectBasename(project) || id);
  const folder = workspacePath?.trim() || existing?.workspacePath || '';
  if (existing?.name === name && existing.workspacePath === folder) return { id, changed: false };
  state.projects[id] = { ...(existing ?? makeIdle(time)), id, name, workspacePath: folder, updatedAt: time };
  return { id, changed: true };
}

export class WorkflowStore {
  constructor(options = {}) {
    this.dataDir = path.resolve((typeof options === 'string' ? options : options.dataDir) ?? resolveDataDir());
    this.statePath = path.join(this.dataDir, 'state.json');
    this.idle = makeIdle();
  }

  #normalize(saved) {
    const currentTime = Date.now();
    const projects = Object.assign(Object.create(null), { default: {} },
      saved?.version === 2 ? saved.projects : { default: saved ?? {} });
    for (const [id, project] of Object.entries(projects)) {
      projects[id] = normalizeProject(project ?? {}, this.idle, id, currentTime);
    }
    const activeProjectId = Object.hasOwn(projects, saved?.activeProjectId) ? saved.activeProjectId : 'default';
    return {
      version: 2, updatedAt: saved?.updatedAt ?? this.idle.updatedAt, activeProjectId,
      autoFollowProject: saved?.autoFollowProject !== false, projects,
    };
  }

  readAll() {
    const saved = readJson(this.statePath);
    if (!saved || saved.version === 2) return this.#normalize(saved);
    return withFileLock(this.dataDir, 'state', () => {
      const latest = readJson(this.statePath);
      const state = this.#normalize(latest);
      return latest && latest.version !== 2 ? writeAtomicJson(this.statePath, state) : state;
    });
  }

  read(projectId) {
    return view(this.readAll(), projectId?.trim() ? normalizeProjectId(projectId) : undefined);
  }

  resolveProjectId(scope) {
    return resolveProjectId(this.readAll(), scope);
  }

  #transaction(change) {
    return withFileLock(this.dataDir, 'state', () => {
      const saved = readJson(this.statePath);
      const state = this.#normalize(saved);
      const time = now();
      const { changed, result } = change(state, time);
      if (changed || (saved && saved.version !== 2)) {
        state.updatedAt = time;
        writeAtomicJson(this.statePath, state);
      }
      return result;
    });
  }

  #change(scope, change) {
    return this.#transaction((state, time) => {
      const { id } = ensureBucket(state, scope, time);
      const project = state.projects[id];
      state.projects[id] = { ...project, ...change(project, time), updatedAt: time };
      if (state.autoFollowProject && scope.followProject !== false) state.activeProjectId = id;
      return { changed: true, result: view(state, id) };
    });
  }

  selectProject({ projectId, autoFollow } = {}) {
    return this.#transaction((state) => {
      const id = projectId === undefined ? state.activeProjectId : normalizeProjectId(projectId);
      if (!Object.hasOwn(state.projects, id)) throw new WorkflowInputError(`Unknown project: ${id}`);
      const changed = id !== state.activeProjectId || (autoFollow !== undefined && autoFollow !== state.autoFollowProject);
      state.activeProjectId = id;
      state.autoFollowProject = autoFollow ?? state.autoFollowProject;
      return { changed, result: view(state) };
    });
  }

  ensureProject(scope = {}) {
    return this.#transaction((state, time) => {
      const { id, changed } = ensureBucket(state, scope, time);
      return { changed, result: view(state, id) };
    });
  }

  matchProjectByWindowTitle(windowTitle) {
    return this.#transaction((state) => {
      let projectId = state.activeProjectId;
      let longest = 0;
      if (state.autoFollowProject) {
        for (const { id, name } of Object.values(state.projects)) {
          if (id === 'default') continue;
          for (const term of [name, id]) {
            if (term.length <= longest) continue;
            const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            if (new RegExp(`(?:^|[^\\p{L}\\p{N}\\p{M}_])${escaped}(?=$|[^\\p{L}\\p{N}\\p{M}_])`, 'iu').test(windowTitle)) {
              longest = term.length;
              projectId = id;
            }
          }
        }
      }
      const changed = projectId !== state.activeProjectId;
      state.activeProjectId = projectId;
      return { changed, result: { matched: longest > 0, projectId, changed } };
    });
  }

  reset(scope = {}) {
    return this.#change(scope, (_state, time) => makeIdle(time));
  }

  startWorkflow({ title, tasks = [], phase = 'planning', geminiActivity, source = 'orchestrator', ...scope }) {
    requireText(title, 'Workflow title');
    requireChoice(phase, PHASES, 'phase');
    const ids = new Set();
    for (const task of tasks) {
      if (task.id === undefined) continue;
      requireText(task.id, 'Task ID');
      if (ids.has(task.id)) throw new WorkflowInputError(`Duplicate task ID: ${task.id}`);
      ids.add(task.id);
    }
    const nextTasks = tasks.map((task) => {
      const id = task.id ?? nextTaskId(ids);
      ids.add(id);
      return makeTask(task, id);
    });
    return this.#change(scope, (_state, time) => {
      const state = makeIdle(time);
      Object.assign(state.workflow, { title, phase, startedAt: time });
      state.tasks = nextTasks;
      setAgent(state, 'gemini', {
        status: phase === 'planning' ? 'planning' : 'working',
        activity: geminiActivity ?? '正在拆解需求与分配任务…', source,
      }, time);
      return state;
    });
  }

  updateTask({ taskId, title, status, assignee, detail, activity,
    autoDismissMs = DEFAULT_AUTO_DISMISS_MS, source = 'orchestrator', ...scope }) {
    if (status !== undefined) requireChoice(status, VALID_TASK_STATUSES, 'task status');
    if (assignee !== undefined) requireChoice(assignee, AGENTS, 'assignee');
    if (title !== undefined) requireText(title, 'Task title');
    if (taskId !== undefined) requireText(taskId, 'Task ID');
    return this.#change(scope, (state, time) => {
      let task = state.tasks.find((item) => item.id === taskId);
      if (!task) {
        if (title === undefined) throw new WorkflowInputError(`Unknown task: ${taskId}`);
        task = makeTask({ title, assignee, detail }, taskId ?? nextTaskId(new Set(state.tasks.map((item) => item.id))));
        state.tasks.push(task);
      }
      const oldAssignee = task.assignee;
      const oldStatus = task.status;
      task.title = title ?? task.title;
      task.status = status ?? task.status;
      task.assignee = assignee ?? task.assignee;
      task.detail = detail ?? task.detail;
      task.startedAt = task.status === 'pending' ? null : task.startedAt ?? time;
      task.finishedAt = task.status === 'done' ? task.finishedAt ?? time : null;

      for (const id of new Set([oldAssignee, task.assignee, 'gemini'])) {
        if (state.agents[id].currentTaskId === task.id) syncTaskAgent(state, id, task.id, source, time);
      }
      const id = task.status === 'review' ? 'gemini' : task.assignee;
      const agent = state.agents[id];
      const nextStatus = { in_progress: WORK_STATUS[id], review: 'reviewing', blocked: 'blocked' }[task.status];
      if (nextStatus) {
        setAgent(state, id, {
          ...arrival(agent, time), status: nextStatus,
          activity: activity ?? (task.detail || task.title), currentTaskId: task.id, source,
        }, time);
      } else if (task.status === 'done') {
        syncTaskAgent(state, id, task.id, source, time);
        const finished = oldStatus !== 'done' || oldAssignee !== id;
        if (id !== 'gemini' && finished && !hasTask(state, id, ['in_progress'])) {
          const resetDelay = autoDismissMs > 0 ? autoDismissMs : DEFAULT_AUTO_DISMISS_MS;
          setAgent(state, id, {
            status: 'done', activity: activity ?? (task.detail || task.title), source, currentTaskId: null,
            dismissAt: agent.pinnedSummon ? null : deadline(time, autoDismissMs),
            statusResetAt: agent.pinnedSummon ? deadline(time, resetDelay) : null,
          }, time);
        } else if (id === 'gemini' && !agent.currentTaskId) {
          setAgent(state, id, { status: 'idle', activity: activity ?? PROFILES[id].activity, source }, time);
        }
      }
      if (task.status !== 'pending') state.workflow.startedAt ??= time;
      if (state.workflow.phase === 'done' && task.status !== 'done') {
        state.workflow.finishedAt = null;
        state.workflow.phase = 'planning';
      }
      if (state.workflow.phase !== 'done') updatePhase(state, nextStatus);
      return state;
    });
  }

  recordHandoff({
    from, to, summary, taskId, artifact = '', toStatus, toActivity, fromStatus,
    fromActivity, durationMs = 6500, autoDismissMs = DEFAULT_AUTO_DISMISS_MS, source = 'orchestrator', ...scope
  }) {
    requireChoice(from, AGENTS, 'sender');
    requireChoice(to, AGENTS, 'recipient');
    if (from === to) throw new WorkflowInputError('Handoff requires two different agents');
    requireText(summary, 'Handoff summary');
    toStatus ??= to === 'gemini' ? 'reviewing' : WORK_STATUS[to];
    requireChoice(toStatus, VALID_AGENT_STATUSES, 'recipient status');
    if (fromStatus !== undefined) requireChoice(fromStatus, VALID_AGENT_STATUSES, 'sender status');
    if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > 8e15) {
      throw new WorkflowInputError('Invalid handoff duration');
    }
    return this.#change(scope, (state, time) => {
      const handoff = { id: `h-${randomUUID()}`, from, to, summary, taskId: taskId ?? null, artifact, timestamp: time };
      state.handoffs = [...state.handoffs, handoff].slice(-50);
      state.workflow.handoffCount++;
      state.activeHandoff = { ...handoff, expiresAt: new Date(Date.parse(time) + durationMs).toISOString() };
      const sender = state.agents[from];
      const leaving = from !== 'gemini' && !hasTask(state, from, ['in_progress']);
      setAgent(state, from, {
        status: fromStatus ?? (from === 'gemini' ? 'delegating' : leaving ? 'done' : 'handoff'),
        activity: fromActivity ?? `${from === 'gemini' ? '派活' : '移交成果'}：${summary}`, source,
        dismissAt: leaving && !sender.pinnedSummon ? deadline(time, autoDismissMs) : null,
      }, time);
      setAgent(state, to, {
        ...arrival(state.agents[to], time), status: toStatus, activity: toActivity ?? `接收成果：${summary}`,
        currentTaskId: taskId ?? state.agents[to].currentTaskId, source,
      }, time);
      state.workflow.startedAt ??= time;
      state.workflow.finishedAt = null;
      if (state.workflow.phase === 'done') state.workflow.phase = 'planning';
      updatePhase(state, toStatus);
      return state;
    });
  }

  setAgent({ agentId, status, activity, currentTaskId, autoDismissMs, source = 'orchestrator', ...scope }) {
    requireChoice(agentId, AGENTS, 'agent');
    requireChoice(status, VALID_AGENT_STATUSES, 'agent status');
    return this.#change(scope, (state, time) => {
      const agent = state.agents[agentId];
      const dismiss = status === 'done' && agentId !== 'gemini' && autoDismissMs !== undefined
        ? { dismissAt: agent.pinnedSummon ? null : deadline(time, autoDismissMs) }
        : {};
      setAgent(state, agentId, {
        ...(status !== 'idle' ? arrival(agent, time) : {}),
        status, activity: activity ?? (status === 'idle' ? PROFILES[agentId].activity : agent.activity),
        currentTaskId: currentTaskId === undefined ? (status === 'idle' ? null : agent.currentTaskId) : currentTaskId,
        ...dismiss,
        source,
      }, time);
      return state;
    });
  }

  summonAgent({ agentId, status = agentId === 'gemini' ? 'planning' : WORK_STATUS[agentId],
    activity, pinned = false, autoDismissMs = null, source = 'orchestrator', ...scope }) {
    requireChoice(agentId, AGENTS, 'agent');
    requireChoice(status, VALID_AGENT_STATUSES, 'agent status');
    return this.#change(scope, (state, time) => {
      const agent = state.agents[agentId];
      const pinnedSummon = Boolean(pinned || agentId === 'gemini');
      setAgent(state, agentId, {
        summoned: true, summonedAt: time, pinnedSummon, status, activity: activity ?? agent.activity,
        dismissAt: pinnedSummon ? null : deadline(time, autoDismissMs), source,
      }, time);
      return state;
    });
  }

  dismissAgent({ agentId, ...scope }) {
    requireChoice(agentId, AGENTS, 'agent');
    return this.#change(scope, (state, time) => {
      if (agentId !== 'gemini') setAgent(state, agentId, { ...departure(agentId), source: 'manual-dismiss' }, time);
      return state;
    });
  }

  summonAll({ agentIds = AGENTS, ...scope } = {}) {
    for (const id of agentIds) requireChoice(id, AGENTS, 'agent');
    return this.#change(scope, (state, time) => {
      for (const id of agentIds) {
        if (id === 'gemini') continue;
        const agent = state.agents[id];
        const working = agent.summoned && !['idle', 'sleeping', 'tired', 'done', 'proud'].includes(agent.status);
        setAgent(state, id, {
          ...arrival(agent, time), pinnedSummon: true, status: working ? agent.status : 'idle', source: 'orchestrator',
        }, time);
      }
      return state;
    });
  }

  dismissCompanions(scope = {}) {
    return this.#change(scope, (state, time) => {
      for (const id of AGENTS) {
        if (id !== 'gemini') setAgent(state, id, { ...departure(id), source: 'manual-dismiss' }, time);
      }
      return state;
    });
  }

  /** Forgets manual dismissals in every project, so "always" mode can show the whole squad again. */
  clearManualDismissals() {
    return this.#transaction((state) => {
      let changed = false;
      for (const project of Object.values(state.projects)) {
        for (const id of AGENTS) {
          if (project.agents[id].source !== 'manual-dismiss') continue;
          project.agents[id].source = 'orchestrator';
          changed = true;
        }
      }
      return { changed, result: view(state) };
    });
  }

  applySummon({ action, ...input }, agentIds = AGENTS) {
    switch (action) {
      case 'summon': return this.summonAgent(input);
      case 'dismiss': return this.dismissAgent(input);
      case 'rally':
      case 'summon_all': return this.summonAll({ ...input, agentIds });
      case 'solo':
      case 'dismiss_all': return this.dismissCompanions(input);
      default: throw new WorkflowInputError('Invalid summon action');
    }
  }

  finishWorkflow({ summary, markAllDone = true, autoDismissMs = DEFAULT_AUTO_DISMISS_MS, source = 'orchestrator', ...scope } = {}) {
    return this.#change(scope, (state, time) => {
      // Companions that finished early may have left already; bring them back unless the user sent them away.
      const celebrating = AGENTS.filter((id) => state.agents[id].summoned
        || (state.agents[id].source !== 'manual-dismiss' && participated(state, id)));
      if (markAllDone) {
        for (const task of state.tasks) {
          task.status = 'done';
          task.startedAt ??= time;
          task.finishedAt ??= time;
        }
      }
      state.workflow.phase = 'done';
      state.workflow.finishedAt ??= time;
      state.activeHandoff = null;
      const resetDelay = autoDismissMs > 0 ? autoDismissMs : DEFAULT_AUTO_DISMISS_MS;
      for (const id of celebrating) {
        const agent = state.agents[id];
        setAgent(state, id, {
          ...arrival(agent, time), status: 'proud', activity: id === 'gemini' && summary ? `验收通过！${summary}` : CELEBRATIONS[id],
          dismissAt: agent.pinnedSummon ? null : deadline(time, autoDismissMs),
          statusResetAt: agent.pinnedSummon ? deadline(time, resetDelay) : null,
          currentTaskId: null, source,
        }, time);
      }
      return state;
    });
  }
}
