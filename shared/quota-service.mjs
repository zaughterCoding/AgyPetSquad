import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { sessionFiles } from '../sidecars/overlay/session-watcher.mjs';
import { WorkflowStore, readJson, resolveDataDir, writeAtomicJson } from './workflow-store.mjs';

const GEMINI_TTL = 180000;
const CODEX_TTL = 10000;
const CLAUDE_TTL = 180000;
const DEEPSEEK_TTL = 60000;
const codexEmpty = {
  available: false, status: 'missing', planType: null, model: null, reasoningEffort: null,
  fiveHour: null, sevenDay: null, updatedAt: null, error: '暂无本地 Codex 配额记录',
};
const claudeEmpty = {
  available: false, activated: false, status: 'no_credentials', subscriptionType: null,
  fiveHour: null, sevenDay: null, statusText: '请先登录 Claude CLI', error: null,
};
const deepseekEmpty = {
  status: 'unconfigured', available: false, balances: {}, summary: '未配置 API Key',
  low: false, hint: '可在设置填入 DEEPSEEK_API_KEY 查看实时余额', error: null,
};

const text = (value) => typeof value === 'string' ? value : null;
const unreadable = (error) => ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code);
const iso = (time) => Number.isFinite(time) && Math.abs(time) <= 8.64e15 ? new Date(time).toISOString() : null;

function quotaWindow(used, resetsAt) {
  if (!Number.isFinite(used)) return null;
  const usedPercent = Math.min(100, Math.max(0, used));
  return {
    usedPercent, remainingPercent: Number((100 - usedPercent).toFixed(6)),
    resetsAt: Number.isFinite(resetsAt) ? resetsAt : text(resetsAt),
  };
}

// Codex stores both settings as top-level TOML keys.
export function parseCodexConfig(config) {
  const values = {};
  for (const line of config.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) break;
    const match = /^\s*(model|model_reasoning_effort)\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(line);
    if (match) values[match[1]] = match[2] ?? match[3];
  }
  return { model: values.model ?? null, reasoningEffort: values.model_reasoning_effort ?? null };
}

async function lastRateLimits(file, mtimeMs) {
  const stream = createReadStream(file);
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  let latest;
  try {
    for await (const line of lines) {
      if (!line.includes('"rate_limits"')) continue;
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      const payload = event?.payload ?? event;
      const limits = payload?.rate_limits ?? payload?.info?.rate_limits;
      if (!limits?.primary && !limits?.secondary) continue;
      const time = Date.parse(event.timestamp);
      const timestamp = Number.isFinite(time) ? time : mtimeMs;
      if (!latest || timestamp >= latest.timestamp) latest = { limits, timestamp };
    }
  } finally {
    lines.close();
    stream.destroy();
  }
  return latest;
}

function balanceAmount(value) {
  return typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value))
    ? value : null;
}

function optionalJson(file) {
  try { return readJson(file); }
  catch (error) {
    if (unreadable(error) || error instanceof SyntaxError) return null;
    throw error;
  }
}

function computeGeminiQuota(state, settings, fileData) {
  const { workflow, tasks } = state;
  const doneTasks = tasks.filter((task) => task.status === 'done').length;
  const activeTasks = tasks.filter((task) => task.status === 'in_progress').length;
  const totalTasks = tasks.length;
  const normalizeWindow = (window) => {
    const used = Number.isFinite(window?.usedPercent) ? window.usedPercent
      : Number.isFinite(window?.remainingPercent) ? 100 - window.remainingPercent : null;
    return quotaWindow(used, window?.resetsAt);
  };
  const fiveHour = normalizeWindow(fileData?.fiveHour);
  const sevenDay = normalizeWindow(fileData?.sevenDay);
  const rows = [
    { label: '已完成任务', value: `${doneTasks} / ${totalTasks}`, remainingPercent: null },
    { label: '进行中任务', value: String(activeTasks), remainingPercent: null },
    { label: '工作流阶段', value: workflow.phase, remainingPercent: null },
    { label: '协作模式', value: settings.companionMode ?? 'summon', remainingPercent: null },
  ];
  if (Array.isArray(fileData?.rows)) {
    for (const row of fileData.rows) {
      if (typeof row?.label === 'string' && typeof row.value === 'string') rows.push({
        label: row.label, value: row.value,
        remainingPercent: Number.isFinite(row.remainingPercent) ? row.remainingPercent : null,
      });
    }
  }
  return {
    available: true, label: 'Antigravity 主控', summary: `已完成 ${doneTasks} · 进行中 ${activeTasks}`,
    fiveHour, sevenDay, status: fiveHour || sevenDay ? 'ok' : 'managed',
    statusText: text(fileData?.statusText) || 'Antigravity 托管',
    planType: text(fileData?.planType), model: text(fileData?.model),
    projectName: state.activeProject?.name || state.activeProjectId || '默认项目',
    doneTasks, activeTasks, totalTasks,
    rows, note: settings.geminiQuotaNote ?? '',
  };
}

function fractionWindow(fraction, resetsAt) {
  const value = Number(fraction);
  if (!Number.isFinite(value)) return null;
  const remaining = Math.min(1, Math.max(0, value));
  return quotaWindow(Number(((1 - remaining) * 100).toFixed(4)), resetsAt);
}

export function resolveAgyBinary(env = process.env) {
  const configured = text(env?.AGY_BIN)?.trim();
  if (configured) return configured;
  const standard = path.join(os.homedir(), '.gemini', 'bin', process.platform === 'win32' ? 'agy.exe' : 'agy');
  if (existsSync(standard)) return standard;
  return 'agy';
}

export function parseAgyUsageOutput(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) return null;
  let payload = null;
  try { payload = JSON.parse(stdout.trim()); } catch {
    for (const line of stdout.split(/\r?\n/).reverse()) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) continue;
      try { payload = JSON.parse(trimmed); break; } catch {}
    }
  }
  if (!payload || typeof payload !== 'object') return null;

  let fiveHour = null;
  let sevenDay = null;
  const groups = Array.isArray(payload.command?.data?.groups) ? payload.command.data.groups : [];
  const geminiGroup = groups.find((group) =>
    /gemini/i.test(group?.name || '') || (Array.isArray(group?.buckets) && group.buckets.some((bucket) => /^gemini-/i.test(bucket?.id || ''))));
  if (Array.isArray(geminiGroup?.buckets)) {
    for (const bucket of geminiGroup.buckets) {
      const id = String(bucket?.id || '');
      const win = String(bucket?.window || '');
      const name = String(bucket?.name || '');
      const parsed = fractionWindow(bucket?.remaining_fraction, bucket?.reset_time);
      if (!parsed) continue;
      if (win === '5h' || /5h/i.test(id) || /five\s*hour/i.test(name)) fiveHour = parsed;
      else if (win === 'weekly' || /weekly|7d/i.test(id) || /weekly/i.test(name)) sevenDay = parsed;
    }
  }

  if (!fiveHour && !sevenDay && typeof payload.response === 'string') {
    for (const line of payload.response.split(/\r?\n/)) {
      const match = /^Gemini[^\t]*\t([^\t]+)\t(\d+(?:\.\d+)?)%\t([^\r\n]+)/i.exec(line.trim());
      if (!match) continue;
      const parsed = quotaWindow(100 - Number(match[2]), match[3].trim());
      if (!parsed) continue;
      if (/five\s*hour|5h/i.test(match[1])) fiveHour = parsed;
      else if (/weekly|7d/i.test(match[1])) sevenDay = parsed;
    }
  }

  if (!fiveHour && !sevenDay) return null;
  return { fiveHour, sevenDay, statusText: 'Antigravity CLI (/usage)', source: 'agy-cli' };
}

function defaultExecFile(command, args, options) {
  return new Promise((resolve, reject) => {
    execFile(command, args, options, (error, stdout, stderr) => {
      if (error) reject(error);
      else resolve({ stdout, stderr });
    });
  });
}

export async function fetchAgyUsageQuota({
  env = process.env, agyCommand, execFileImpl = defaultExecFile, cacheFile, forceRefresh = false,
} = {}) {
  if (agyCommand === null || agyCommand === false) return null;
  if (!forceRefresh && cacheFile) {
    const saved = optionalJson(cacheFile);
    const age = Date.now() - saved?.fetchedAt;
    if (age >= 0 && age < GEMINI_TTL && (saved.quota?.fiveHour || saved.quota?.sevenDay)) return saved;
  }
  const command = agyCommand || resolveAgyBinary(env);
  try {
    const { stdout } = await execFileImpl(command, ['-p', '/usage', '--output-format', 'json'], {
      timeout: 10000, windowsHide: true, maxBuffer: 512 * 1024, env,
    });
    const quota = parseAgyUsageOutput(stdout);
    if (!quota) return null;
    const snapshot = { fetchedAt: Date.now(), quota };
    if (cacheFile) {
      try { writeAtomicJson(cacheFile, snapshot); }
      catch { /* Keep serving in-memory Gemini quota if the cache file is unavailable. */ }
    }
    return snapshot;
  } catch {
    return null;
  }
}

export function readGeminiQuota(file, state, settings, liveQuota = null) {
  const fileData = optionalJson(file);
  const merged = liveQuota ? { ...liveQuota, ...fileData,
    fiveHour: fileData?.fiveHour ?? liveQuota.fiveHour,
    sevenDay: fileData?.sevenDay ?? liveQuota.sevenDay,
    statusText: fileData?.statusText ?? liveQuota.statusText,
  } : fileData;
  return computeGeminiQuota(state, settings, merged);
}

export class QuotaService {
  #cache = new Map();
  #sessionIndex = new Map();
  #startedAt = Date.now();

  constructor({
    fetchImpl = globalThis.fetch, env = process.env, dataDir = resolveDataDir(),
    codexHome = env.CODEX_HOME || path.join(os.homedir(), '.codex'),
    claudeHome = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'),
    agyCommand, execFileImpl,
  } = {}) {
    this.fetch = fetchImpl;
    this.env = env;
    this.store = new WorkflowStore(dataDir);
    this.codexHome = codexHome;
    this.claudeCredentialFile = path.join(claudeHome, '.credentials.json');
    this.claudeCacheFile = path.join(this.store.dataDir, 'claude-quota-cache.json');
    this.geminiFile = path.join(this.store.dataDir, 'gemini-quota.json');
    this.geminiCacheFile = path.join(this.store.dataDir, 'gemini-quota-cache.json');
    this.agyCommand = agyCommand;
    this.execFile = execFileImpl;
  }

  #deepseekKey(settings) {
    return settings.deepseekApiKey || this.env.DEEPSEEK_API_KEY || '';
  }

  #cached(id, key, ttl, forceRefresh, load) {
    const previous = this.#cache.get(id);
    const sameKey = previous?.key === key;
    if (sameKey && previous.pending) {
      if (!forceRefresh || previous.forceRefresh) return previous.pending;
      return previous.pending.then(() => this.#cached(id, key, ttl, forceRefresh, load));
    }
    if (sameKey && !forceRefresh && Date.now() - previous.time < ttl) return previous.value;
    const entry = { key, value: sameKey ? previous.value : null, time: previous?.time, forceRefresh };
    this.#cache.set(id, entry);
    entry.pending = load().then((value) => {
      entry.time = value.fetchedAt ?? Date.now();
      entry.value = value.quota ?? value;
      return entry.value;
    }).finally(() => { entry.pending = null; });
    return entry.pending;
  }

  async #codexQuota(forceRefresh) {
    const result = { ...codexEmpty };
    try {
      const config = await readFile(path.join(this.codexHome, 'config.toml'), 'utf8')
        .catch((error) => { if (unreadable(error)) return ''; throw error; });
      Object.assign(result, parseCodexConfig(config));
      const index = new Map();
      let latest;
      for await (const { file, mtimeMs, size } of sessionFiles(path.join(this.codexHome, 'sessions'))) {
        try {
          let record = this.#sessionIndex.get(file);
          if (forceRefresh || record?.mtimeMs !== mtimeMs || record?.size !== size) {
            record = { mtimeMs, size, event: await lastRateLimits(file, mtimeMs) };
          }
          index.set(file, record);
          if (record.event && (!latest || record.event.timestamp > latest.timestamp)) latest = record.event;
        } catch (error) {
          if (!unreadable(error)) throw error;
        }
      }
      this.#sessionIndex = index;
      if (!latest) return result;
      const windows = [[latest.limits.primary, 300], [latest.limits.secondary, 10080]];
      const windowFor = (minutes) => {
        const [window] = windows.find(([item, fallback]) =>
          item && (item.window_minutes ?? item.window_duration_mins ?? fallback) === minutes) ?? [];
        return quotaWindow(window?.used_percent, window?.resets_at ?? window?.reset_at);
      };
      return {
        available: true, status: 'ok', model: result.model, reasoningEffort: result.reasoningEffort,
        planType: text(latest.limits.plan_type), fiveHour: windowFor(300), sevenDay: windowFor(10080),
        updatedAt: iso(latest.timestamp), error: null,
      };
    } catch {
      return { ...result, error: '无法读取本地 Codex 配额' };
    }
  }

  async #readClaudeCredentials() {
    try {
      return JSON.parse(await readFile(this.claudeCredentialFile, 'utf8').then((value) => value.replace(/^\uFEFF/, '')))
        ?.claudeAiOauth;
    } catch {
      return null;
    }
  }

  async #claudeQuota(credentials, expired, key, forceRefresh) {
    const result = { ...claudeEmpty, subscriptionType: text(credentials?.subscriptionType) };
    if (!credentials?.accessToken) return result;
    const expiredResult = { ...result, status: 'expired', statusText: '登录已过期', error: '请重新登录 Claude CLI' };
    const renewable = Boolean(credentials.refreshToken)
      && !(Number(credentials.refreshTokenExpiresAt) <= Date.now());
    if (expired) {
      return renewable
        ? { ...expiredResult, statusText: '等待续期', error: '令牌已到期，下次使用 Claude CLI 时会自动续期' }
        : expiredResult;
    }
    if (!forceRefresh) {
      const saved = optionalJson(this.claudeCacheFile);
      const age = Date.now() - saved?.fetchedAt;
      if (saved?.key === key && age >= 0 && age < CLAUDE_TTL && saved.quota?.available === true) return saved;
    }
    const failed = { ...result, activated: true, status: 'api_error', statusText: '配额暂不可用' };
    try {
      const response = await this.fetch('https://api.anthropic.com/api/oauth/usage', {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { Authorization: `Bearer ${credentials.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20' },
      });
      if (response.status === 401 || response.status === 403) return expiredResult;
      if (!response.ok) return { ...failed, error: `Claude API HTTP ${response.status}` };
      const usage = await response.json();
      const quota = {
        ...result, available: true, activated: true, status: 'ok', statusText: '已登录',
        fiveHour: quotaWindow(usage.five_hour?.utilization, usage.five_hour?.resets_at),
        sevenDay: quotaWindow(usage.seven_day?.utilization, usage.seven_day?.resets_at),
      };
      const snapshot = { key, fetchedAt: Date.now(), quota };
      try { writeAtomicJson(this.claudeCacheFile, snapshot); }
      catch { /* Keep serving the in-memory quota if the cache file is unavailable. */ }
      return snapshot;
    } catch {
      return { ...failed, error: '无法获取 Claude 配额' };
    }
  }

  async #deepseekQuota(key) {
    const unavailable = { ...deepseekEmpty, status: 'api_error', summary: '余额暂不可用', hint: '' };
    try {
      const response = await this.fetch('https://api.deepseek.com/user/balance', {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(5000), headers: { Authorization: `Bearer ${key}` },
      });
      if (!response.ok) return { ...unavailable, error: `DeepSeek API HTTP ${response.status}` };
      const data = await response.json();
      if (typeof data.is_available !== 'boolean' || !Array.isArray(data.balance_infos)) {
        return { ...unavailable, error: 'DeepSeek 余额响应格式无效' };
      }
      const balances = {};
      for (const item of data.balance_infos) {
        const total = balanceAmount(item?.total_balance);
        if (!['CNY', 'USD'].includes(item?.currency) || total === null) continue;
        balances[item.currency] = {
          totalBalance: total, grantedBalance: balanceAmount(item.granted_balance),
          toppedUpBalance: balanceAmount(item.topped_up_balance),
        };
      }
      const currencies = Object.entries(balances);
      return {
        ...unavailable, status: 'ok', available: data.is_available, balances,
        summary: currencies.map(([currency, { totalBalance }]) =>
          `${currency} ${currency === 'CNY' ? '¥' : '$'}${totalBalance}`).join(' · ') || '暂无余额记录',
        low: !data.is_available || (currencies.length > 0 && currencies.every(([, { totalBalance }]) => Number(totalBalance) < 1)),
      };
    } catch {
      return { ...unavailable, error: '无法获取 DeepSeek 余额' };
    }
  }

  getSnapshot({ settings = {}, state = this.store.read() } = {}) {
    const gemini = this.#cache.get('gemini');
    const codex = this.#cache.get('codex');
    const claude = this.#cache.get('claude');
    const deepseek = this.#cache.get('deepseek');
    const key = this.#deepseekKey(settings);
    const currentDeepseek = deepseek?.key === key ? deepseek : null;
    return {
      fetchedAt: iso(Math.max(this.#startedAt, gemini?.time ?? 0, codex?.time ?? 0, claude?.time ?? 0, currentDeepseek?.time ?? 0)),
      gemini: readGeminiQuota(this.geminiFile, state, settings, gemini?.value ?? null),
      codex: codex?.value ?? codexEmpty,
      claude: claude?.value ?? claudeEmpty,
      deepseek: currentDeepseek?.value
        ?? (key ? { ...deepseekEmpty, status: 'pending', summary: '等待余额刷新', hint: '' } : deepseekEmpty),
    };
  }

  refreshDeepseek({ settings = {}, forceRefresh = false } = {}) {
    const key = this.#deepseekKey(settings);
    if (!key) this.#cache.delete('deepseek');
    return key ? this.#cached('deepseek', key, DEEPSEEK_TTL, forceRefresh, () => this.#deepseekQuota(key)) : deepseekEmpty;
  }

  async getAllQuotas({ settings = {}, state, forceRefresh = false } = {}) {
    const credentials = await this.#readClaudeCredentials();
    const token = text(credentials?.accessToken);
    const expiration = Number(credentials?.expiresAt);
    const expired = expiration > 0 && expiration * (expiration < 1e12 ? 1000 : 1) <= Date.now();
    const claudeKey = token ? createHash('sha256').update(JSON.stringify([token, expired, credentials?.subscriptionType])).digest('hex') : '';
    await Promise.all([
      this.#cached('gemini', '', GEMINI_TTL, forceRefresh, async () =>
        (await fetchAgyUsageQuota({
          env: this.env, agyCommand: this.agyCommand, execFileImpl: this.execFile,
          cacheFile: this.geminiCacheFile, forceRefresh,
        })) ?? { fetchedAt: Date.now(), quota: null }),
      this.#cached('codex', '', CODEX_TTL, forceRefresh, () => this.#codexQuota(forceRefresh)),
      this.#cached('claude', claudeKey, CLAUDE_TTL, forceRefresh, () =>
        this.#claudeQuota(token ? credentials : null, expired, claudeKey, forceRefresh)),
      this.refreshDeepseek({ settings, forceRefresh }),
    ]);
    return this.getSnapshot({ settings, state });
  }
}
