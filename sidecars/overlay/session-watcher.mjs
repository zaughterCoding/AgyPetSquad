import { createReadStream } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { DEFAULT_AUTO_DISMISS_MS, resolveProjectId } from '../../shared/workflow-store.mjs';

const UNREADABLE_CODES = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM']);
const IDLE_STATUSES = new Set(['idle', 'done', 'proud', 'sleeping', 'tired']);
const HEAD_SCAN_LINES = 25;
const HEAD_SCAN_MAX_BYTES = 512 * 1024;
const MAX_READ_CHUNK_BYTES = 2 * 1024 * 1024;

export async function* sessionFiles(root) {
  const folders = [root];
  while (folders.length) {
    const folder = folders.pop();
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch (error) {
      if (UNREADABLE_CODES.has(error.code)) continue;
      throw error;
    }
    for (const entry of entries) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) folders.push(file);
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.jsonl')) continue;
      try {
        const { mtimeMs, size } = await stat(file);
        yield { file, mtimeMs, size };
      } catch (error) {
        if (!UNREADABLE_CODES.has(error.code)) throw error;
      }
    }
  }
}

export function classifyCodexTool(name, rawInput = '') {
  const tool = String(name || '').toLowerCase();
  const input = typeof rawInput === 'string' ? rawInput : JSON.stringify(rawInput ?? '');
  if (/patch|write|edit|create_file|replace/.test(tool)) {
    return { status: 'writing', activity: '正在编写与修改代码…' };
  }
  if (/read|view|open_file/.test(tool)) {
    return { status: 'reading', activity: '正在阅读项目源码…' };
  }
  if (/search|grep|find|glob|list/.test(tool)) {
    return { status: 'searching', activity: '正在检索代码上下文…' };
  }
  if (/exec|shell|bash|powershell|cmd|terminal|command/.test(tool)) {
    if (/\b(pytest|vitest|jest|mocha|unittest|npm\s+test|pnpm\s+test|cargo\s+test|go\s+test|node\s+--test)\b/i.test(input)) {
      return { status: 'running', activity: '正在运行测试与验证…' };
    }
    if (/\b(rg|grep|findstr|select-string|get-childitem)\b/i.test(input)) {
      return { status: 'searching', activity: '正在检索代码上下文…' };
    }
    if (/\b(get-content|cat|head|tail|sed\s+-n)\b/i.test(input) && !/(set-content|out-file|apply_patch|>>?\s)/i.test(input)) {
      return { status: 'reading', activity: '正在阅读项目文件…' };
    }
    if (/apply_patch|set-content|out-file/i.test(input)) {
      return { status: 'writing', activity: '正在编写与修改代码…' };
    }
    return { status: 'running', activity: '正在执行命令与构建…' };
  }
  return { status: 'writing', activity: '正在处理派发任务…' };
}

export function classifyClaudeTool(name) {
  const tool = String(name || '').toLowerCase();
  if (/edit|write|notebookedit/.test(tool)) {
    return { status: 'drawing', activity: '正在编写与调整界面代码…' };
  }
  if (/read|ls/.test(tool)) {
    return { status: 'reading', activity: '正在阅读项目文件…' };
  }
  if (/grep|glob|search|webfetch|websearch/.test(tool)) {
    return { status: 'searching', activity: '正在检索上下文与资料…' };
  }
  if (/bash|shell|terminal/.test(tool)) {
    return { status: 'running', activity: '正在执行命令与验证…' };
  }
  return { status: 'drawing', activity: '正在处理派发任务…' };
}

function parseJsonLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed[0] !== '{') return null;
  try { return JSON.parse(trimmed); }
  catch { return null; }
}

async function readHeadLines(file, maxLines = HEAD_SCAN_LINES, maxBytes = HEAD_SCAN_MAX_BYTES) {
  const stream = createReadStream(file, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  const result = [];
  let bytes = 0;
  try {
    for await (const line of lines) {
      result.push(line);
      bytes += Buffer.byteLength(line, 'utf8') + 1;
      if (result.length >= maxLines || bytes >= maxBytes) break;
    }
  } finally {
    lines.close();
    stream.destroy();
  }
  return result;
}

async function readCompleteLinesFrom(file, offset, size) {
  if (size <= offset) return { lines: [], nextOffset: offset };
  const start = size - offset > MAX_READ_CHUNK_BYTES ? size - MAX_READ_CHUNK_BYTES : offset;
  const length = size - start;
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(length);
    let total = 0;
    while (total < length) {
      const { bytesRead } = await handle.read(buffer, total, length - total, start + total);
      if (!bytesRead) break;
      total += bytesRead;
    }
    const slice = buffer.subarray(0, total);
    const lastNewline = slice.lastIndexOf(0x0a);
    if (lastNewline === -1) return { lines: [], nextOffset: start };
    const text = slice.subarray(0, lastNewline).toString('utf8');
    const lines = text.split(/\r?\n/);
    if (start > offset && lines.length > 0) lines.shift();
    return { lines, nextOffset: start + lastNewline + 1 };
  } finally {
    await handle.close();
  }
}

function isCodexDispatched(payload) {
  if (!payload || typeof payload !== 'object') return false;
  return payload.originator === 'codex_exec' || payload.source === 'exec';
}

function isCodexNonDispatched(payload) {
  if (!payload || typeof payload !== 'object') return false;
  return Boolean(payload.originator || payload.source);
}

function parseCodexLine(entry, tracker) {
  if (!entry || typeof entry !== 'object') return null;
  if (entry.type === 'session_meta') {
    const payload = entry.payload ?? {};
    if (typeof payload.cwd === 'string' && payload.cwd.trim()) tracker.cwd = payload.cwd.trim();
    if (isCodexDispatched(payload)) tracker.dispatched = true;
    else if (isCodexNonDispatched(payload)) tracker.ignored = true;
    else tracker.ignored = true;
    return null;
  }
  if (!tracker.dispatched) return null;

  if (entry.type === 'event_msg') {
    const payload = entry.payload ?? {};
    if (payload.type === 'task_started') {
      return { kind: 'start', status: 'thinking', activity: '已接单 · 正在分析派发任务…', turnId: payload.turn_id ?? null };
    }
    if (payload.type === 'task_complete') {
      return { kind: 'complete', aborted: false, activity: 'Codex 派发任务已完成，等待验收' };
    }
    if (payload.type === 'turn_aborted') {
      return { kind: 'complete', aborted: true, activity: 'Codex 派发任务已中止' };
    }
    if (payload.type === 'token_count' || payload.type === 'item_completed') {
      return { kind: 'heartbeat' };
    }
    return null;
  }

  if (entry.type === 'response_item') {
    const payload = entry.payload ?? {};
    if (payload.type === 'reasoning') {
      return { kind: 'activity', status: 'thinking', activity: '正在推演方案与实现细节…' };
    }
    if (payload.type === 'custom_tool_call' || payload.type === 'function_call') {
      const { status, activity } = classifyCodexTool(payload.name, payload.input ?? payload.arguments ?? '');
      return { kind: 'activity', status, activity };
    }
    if (payload.type === 'custom_tool_call_output' || payload.type === 'function_call_output') {
      return { kind: 'heartbeat' };
    }
  }
  return null;
}

function isClaudeToolResultUser(entry) {
  const content = entry?.message?.content;
  return Array.isArray(content) && content.length > 0 && content.every((item) => item?.type === 'tool_result');
}

function parseClaudeLine(entry, tracker) {
  if (!entry || typeof entry !== 'object') return null;
  if (typeof entry.cwd === 'string' && entry.cwd.trim()) tracker.cwd = entry.cwd.trim();
  if (typeof entry.entrypoint === 'string' && entry.entrypoint.trim()) {
    if (entry.entrypoint === 'sdk-cli') tracker.dispatched = true;
    else tracker.ignored = true;
  }
  if (entry.isSidechain === true) return null;
  if (!tracker.dispatched) return null;

  if (entry.type === 'user') {
    if (isClaudeToolResultUser(entry)) {
      return { kind: 'activity', status: 'thinking', activity: '正在整理工具结果…' };
    }
    return {
      kind: 'start', status: 'thinking', activity: '已接单 · 正在分析派发任务…',
      turnId: entry.uuid ?? entry.timestamp ?? null,
    };
  }

  if (entry.type === 'assistant') {
    const message = entry.message ?? {};
    const content = Array.isArray(message.content) ? message.content : [];
    const toolUses = content.filter((item) => item?.type === 'tool_use');
    if (toolUses.length > 0) {
      const lastTool = toolUses[toolUses.length - 1];
      const { status, activity } = classifyClaudeTool(lastTool.name);
      return { kind: 'activity', status, activity };
    }
    const hasThinking = content.some((item) => item?.type === 'thinking');
    const hasText = content.some((item) => item?.type === 'text');
    if (message.stop_reason === 'end_turn' && hasText) {
      return { kind: 'complete', aborted: false, activity: 'Claude 派发任务已完成，等待验收' };
    }
    if (hasThinking) {
      return { kind: 'activity', status: 'thinking', activity: '正在构思设计与实现细节…' };
    }
    if (hasText) {
      return { kind: 'activity', status: 'drawing', activity: '正在输出实现结果…' };
    }
    return { kind: 'heartbeat' };
  }

  if (entry.type === 'result' || entry.type === 'cost-state'
      || (entry.type === 'system' && entry.subtype === 'stop_hook_summary')) {
    return { kind: 'complete', aborted: false, activity: 'Claude 派发任务已完成，等待验收' };
  }

  if (entry.type === 'api-request' || entry.type === 'attachment' || entry.type === 'progress') {
    return { kind: 'heartbeat' };
  }
  return null;
}

const PROVIDERS = [
  { agentId: 'codex', folder: 'sessions', homeKey: 'codexHome', parse: parseCodexLine, label: 'Codex' },
  { agentId: 'claude', folder: 'projects', homeKey: 'claudeHome', parse: parseClaudeLine, label: 'Claude' },
];

export class SessionActivityWatcher {
  #trackers = new Map();
  #geminiResetAt = new Map();
  #timer = null;
  #polling = false;
  #closed = false;
  #seeded = false;

  constructor({
    store,
    settingsStore,
    onChange,
    env = process.env,
    codexHome = env.CODEX_HOME || path.join(os.homedir(), '.codex'),
    claudeHome = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'),
    pollIntervalMs = 1000,
    activeWindowMs = 60_000,
    staleTimeoutMs = 180_000,
    recentFileWindowMs = 30 * 60_000,
    now = () => Date.now(),
  } = {}) {
    this.store = store;
    this.settingsStore = settingsStore;
    this.onChange = onChange;
    this.codexHome = codexHome;
    this.claudeHome = claudeHome;
    this.pollIntervalMs = pollIntervalMs;
    this.activeWindowMs = activeWindowMs;
    this.staleTimeoutMs = staleTimeoutMs;
    this.recentFileWindowMs = recentFileWindowMs;
    this.now = now;
  }

  #autoDismissMs() {
    const sec = this.settingsStore?.read?.()?.autoDismissSec;
    return Number.isFinite(sec) ? sec * 1000 : DEFAULT_AUTO_DISMISS_MS;
  }

  #isAgentEnabled(agentId) {
    const enabled = this.settingsStore?.read?.()?.enabledAgents;
    return !enabled || enabled[agentId] !== false;
  }

  #scopeFor(tracker) {
    return tracker.cwd ? { workspacePath: tracker.cwd } : {};
  }

  #projectIdFor(tracker) {
    return resolveProjectId(this.store.readAll(), this.#scopeFor(tracker));
  }

  #canControl(agentId, tracker, { allowOverDismiss = false } = {}) {
    if (!this.#isAgentEnabled(agentId)) return false;
    const all = this.store.readAll();
    const projectId = resolveProjectId(all, this.#scopeFor(tracker));
    const project = Object.hasOwn(all.projects, projectId) ? all.projects[projectId] : null;
    if (!project) return true;
    const agent = project.agents[agentId];
    if (!agent) return false;
    if (project.tasks.some((task) => task.assignee === agentId && ['in_progress', 'review'].includes(task.status))) {
      return false;
    }
    if (agent.source === 'orchestrator' && agent.summoned && !IDLE_STATUSES.has(agent.status)) {
      return false;
    }
    if (agent.source === 'manual-dismiss' && !allowOverDismiss) {
      return false;
    }
    return true;
  }

  #hasOtherActive(agentId, projectId, excludeFile) {
    for (const [file, tracker] of this.#trackers) {
      if (file === excludeFile) continue;
      if (tracker.agentId !== agentId || !tracker.active) continue;
      if (this.#projectIdFor(tracker) === projectId) return true;
    }
    return false;
  }

  #hasAnyActiveInProject(projectId) {
    for (const tracker of this.#trackers.values()) {
      if (tracker.active && this.#projectIdFor(tracker) === projectId) return true;
    }
    return false;
  }

  #applyStart(tracker, event, label) {
    const scope = this.#scopeFor(tracker);
    if (!this.#canControl(tracker.agentId, tracker, { allowOverDismiss: true })) return false;
    const projectId = this.#projectIdFor(tracker);
    this.#geminiResetAt.delete(projectId);
    const autoDismissMs = this.#autoDismissMs();
    const all = this.store.readAll();
    const project = Object.hasOwn(all.projects, projectId) ? all.projects[projectId] : null;
    const gemini = project?.agents?.gemini;
    const preserveGemini = gemini && gemini.source === 'orchestrator' && !IDLE_STATUSES.has(gemini.status);
    this.store.recordHandoff({
      ...scope,
      from: 'gemini',
      to: tracker.agentId,
      summary: `反重力已派发任务给 ${label}`,
      fromStatus: preserveGemini ? gemini.status : 'delegating',
      fromActivity: preserveGemini ? gemini.activity : `已派活给 ${label}，等待执行进展…`,
      toStatus: event.status,
      toActivity: event.activity,
      autoDismissMs,
      source: 'session-watcher',
    });
    tracker.lastPublishedStatus = event.status;
    tracker.lastPublishedActivity = event.activity;
    return true;
  }

  #applyActivity(tracker, event) {
    if (!this.#canControl(tracker.agentId, tracker)) return false;
    if (tracker.lastPublishedStatus === event.status && tracker.lastPublishedActivity === event.activity) {
      return false;
    }
    this.store.setAgent({
      ...this.#scopeFor(tracker),
      agentId: tracker.agentId,
      status: event.status,
      activity: event.activity,
      source: 'session-watcher',
    });
    tracker.lastPublishedStatus = event.status;
    tracker.lastPublishedActivity = event.activity;
    return true;
  }

  #applyComplete(tracker, event, label) {
    const scope = this.#scopeFor(tracker);
    const projectId = this.#projectIdFor(tracker);
    if (this.#hasOtherActive(tracker.agentId, projectId, tracker.file)) return false;
    if (!this.#canControl(tracker.agentId, tracker)) return false;
    const autoDismissMs = this.#autoDismissMs();
    const all = this.store.readAll();
    const project = Object.hasOwn(all.projects, projectId) ? all.projects[projectId] : null;
    const gemini = project?.agents?.gemini;
    const preserveGemini = gemini && gemini.source === 'orchestrator' && !IDLE_STATUSES.has(gemini.status);
    if (event.aborted) {
      this.store.setAgent({
        ...scope,
        agentId: tracker.agentId,
        status: 'done',
        activity: event.activity,
        autoDismissMs,
        source: 'session-watcher',
      });
    } else {
      this.store.recordHandoff({
        ...scope,
        from: tracker.agentId,
        to: 'gemini',
        summary: `${label} 已完成派发任务`,
        fromStatus: 'done',
        fromActivity: event.activity,
        toStatus: preserveGemini ? gemini.status : 'reviewing',
        toActivity: preserveGemini ? gemini.activity : `收到 ${label} 交付成果，准备验收~`,
        autoDismissMs,
        source: 'session-watcher',
      });
    }
    tracker.lastPublishedStatus = 'done';
    tracker.lastPublishedActivity = event.activity;
    if (!preserveGemini) {
      this.#geminiResetAt.set(projectId, { scope, at: this.now() + autoDismissMs });
    }
    return true;
  }

  async #ensureHeader(tracker, parse) {
    if (tracker.headerScanned) return;
    tracker.headerScanned = true;
    let lines;
    try { lines = await readHeadLines(tracker.file); }
    catch (error) {
      if (UNREADABLE_CODES.has(error.code)) return;
      throw error;
    }
    for (const line of lines) {
      const entry = parseJsonLine(line);
      if (!entry) continue;
      parse(entry, tracker);
      if (tracker.dispatched || tracker.ignored) break;
    }
  }

  async #processFile(provider, { file, mtimeMs, size }, { seeding }) {
    const currentTime = this.now();
    let tracker = this.#trackers.get(file);
    if (!tracker) {
      tracker = {
        file,
        agentId: provider.agentId,
        offset: 0,
        size: 0,
        mtimeMs: 0,
        headerScanned: false,
        dispatched: false,
        ignored: false,
        cwd: '',
        active: false,
        lastEventAt: 0,
        lastPublishedStatus: null,
        lastPublishedActivity: null,
      };
      this.#trackers.set(file, tracker);
      if (seeding && currentTime - mtimeMs > this.activeWindowMs) {
        tracker.offset = size;
        tracker.size = size;
        tracker.mtimeMs = mtimeMs;
        return false;
      }
    }

    if (tracker.ignored) {
      tracker.offset = size;
      tracker.size = size;
      tracker.mtimeMs = mtimeMs;
      return false;
    }

    if (tracker.mtimeMs === mtimeMs && tracker.size === size) return false;

    if (size < tracker.offset) {
      tracker.offset = 0;
      tracker.headerScanned = false;
      tracker.dispatched = false;
      tracker.ignored = false;
      tracker.active = false;
    }

    if (tracker.offset > 0 && !tracker.headerScanned) {
      await this.#ensureHeader(tracker, provider.parse);
      if (tracker.ignored) {
        tracker.offset = size;
        tracker.size = size;
        tracker.mtimeMs = mtimeMs;
        return false;
      }
    }

    let readResult;
    try { readResult = await readCompleteLinesFrom(file, tracker.offset, size); }
    catch (error) {
      if (UNREADABLE_CODES.has(error.code)) return false;
      throw error;
    }

    tracker.offset = readResult.nextOffset;
    tracker.size = size;
    tracker.mtimeMs = mtimeMs;
    if (readResult.lines.length === 0) return false;

    const events = [];
    for (const line of readResult.lines) {
      const entry = parseJsonLine(line);
      if (!entry) continue;
      const event = provider.parse(entry, tracker);
      if (tracker.ignored) return false;
      if (event) events.push(event);
    }
    if (!tracker.dispatched) {
      if (tracker.offset >= HEAD_SCAN_MAX_BYTES) tracker.ignored = true;
      return false;
    }
    if (events.length === 0) return false;

    const wasActive = tracker.active;
    let started = false;
    let completed = null;
    let latestActivity = null;
    for (const event of events) {
      if (event.kind === 'start') {
        started = true;
        completed = null;
        latestActivity = event;
      } else if (event.kind === 'activity') {
        completed = null;
        latestActivity = event;
      } else if (event.kind === 'complete') {
        completed = event;
        latestActivity = null;
      }
    }

    if (seeding) {
      if (completed || (!started && !latestActivity)) {
        tracker.active = false;
        return false;
      }
    }

    let changed = false;
    if (completed) {
      if (wasActive || started) {
        if (!wasActive && started) {
          const initial = { status: provider.agentId === 'claude' ? 'drawing' : 'writing', activity: '已接单 · 正在执行派发任务…' };
          changed = this.#applyStart(tracker, initial, provider.label) || changed;
        }
        tracker.active = false;
        tracker.lastEventAt = currentTime;
        changed = this.#applyComplete(tracker, completed, provider.label) || changed;
      }
      return changed;
    }

    tracker.lastEventAt = currentTime;
    if (!wasActive && (started || latestActivity)) {
      tracker.active = true;
      const initial = latestActivity ?? { status: provider.agentId === 'claude' ? 'drawing' : 'writing', activity: '已接单 · 正在执行派发任务…' };
      changed = this.#applyStart(tracker, initial, provider.label) || changed;
    } else if (wasActive && started) {
      changed = this.#applyStart(tracker, latestActivity, provider.label) || changed;
    } else if (tracker.active && latestActivity) {
      changed = this.#applyActivity(tracker, latestActivity) || changed;
    }
    return changed;
  }

  #expireStale() {
    const currentTime = this.now();
    let changed = false;
    for (const tracker of this.#trackers.values()) {
      if (!tracker.active) continue;
      if (currentTime - tracker.lastEventAt < this.staleTimeoutMs) continue;
      tracker.active = false;
      const provider = PROVIDERS.find((item) => item.agentId === tracker.agentId);
      changed = this.#applyComplete(tracker, {
        kind: 'complete',
        aborted: true,
        activity: `${provider?.label ?? tracker.agentId} 会话已静默，自动退场`,
      }, provider?.label ?? tracker.agentId) || changed;
    }
    return changed;
  }

  #resetIdleGemini() {
    const currentTime = this.now();
    let changed = false;
    for (const [projectId, pending] of [...this.#geminiResetAt.entries()]) {
      if (currentTime < pending.at) continue;
      this.#geminiResetAt.delete(projectId);
      if (this.#hasAnyActiveInProject(projectId)) continue;
      const all = this.store.readAll();
      const project = Object.hasOwn(all.projects, projectId) ? all.projects[projectId] : null;
      const gemini = project?.agents?.gemini;
      if (!gemini || gemini.source !== 'session-watcher' || gemini.status !== 'reviewing') continue;
      this.store.setAgent({
        ...pending.scope,
        agentId: 'gemini',
        status: 'idle',
        source: 'session-watcher',
      });
      changed = true;
    }
    return changed;
  }

  async poll({ seeding = false } = {}) {
    if (this.#closed || this.#polling) return false;
    this.#polling = true;
    let changed = false;
    try {
      const seen = new Set();
      for (const provider of PROVIDERS) {
        const root = path.join(this[provider.homeKey], provider.folder);
        for await (const info of sessionFiles(root)) {
          if (this.#closed) return changed;
          seen.add(info.file);
          if (await this.#processFile(provider, info, { seeding })) changed = true;
        }
      }
      for (const file of this.#trackers.keys()) {
        if (!seen.has(file)) this.#trackers.delete(file);
      }
      if (!seeding) {
        if (this.#expireStale()) changed = true;
        if (this.#resetIdleGemini()) changed = true;
      }
      if (changed) this.onChange?.();
      return changed;
    } finally {
      this.#polling = false;
    }
  }

  async start() {
    if (this.#closed || this.#timer) return;
    if (!this.#seeded) {
      this.#seeded = true;
      await this.poll({ seeding: true });
    }
    if (this.#closed) return;
    this.#timer = setInterval(() => {
      void this.poll().catch((error) => console.error('Pet Workflow session watcher failed:', error.message));
    }, this.pollIntervalMs);
  }

  close() {
    this.#closed = true;
    clearInterval(this.#timer);
    this.#timer = null;
  }
}
