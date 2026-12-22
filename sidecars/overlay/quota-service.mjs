import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fetchAgyUsageQuota, readGeminiQuota } from '../../shared/quota-service.mjs';
import { resolveDataDir } from '../../shared/workflow-store.mjs';
import { sessionFiles } from './session-watcher.mjs';

const GEMINI_TTL = 180000;
const CODEX_TTL = 20000;
const CLAUDE_TTL = 180000;
const DEEPSEEK_TTL = 60000;
const codexEmpty = {
  status: 'missing', planType: null, model: null, reasoningEffort: null,
  fiveHour: null, sevenDay: null, updatedAt: null, message: '暂无本地 Codex 配额记录',
};
const claudeEmpty = {
  status: 'no_credentials', subscriptionType: null, fiveHour: null, sevenDay: null,
  updatedAt: null, message: '请先登录 Claude CLI',
};
const deepseekEmpty = {
  status: 'unconfigured', available: false, balances: [], text: '尚未配置 DeepSeek API Key',
  low: false, updatedAt: null,
};

const text = (value) => typeof value === 'string' ? value : null;
const unreadable = (error) => ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code);
const iso = (time) => Number.isFinite(time) && Math.abs(time) <= 8.64e15 ? new Date(time).toISOString() : null;

function quotaWindow(used, resetsAt) {
  if (!Number.isFinite(used)) return null;
  const usedPercent = Math.min(100, Math.max(0, used));
  const reset = typeof resetsAt === 'number'
    ? iso(resetsAt < 1e12 ? resetsAt * 1000 : resetsAt) : iso(Date.parse(resetsAt));
  return { usedPercent, remainingPercent: Number((100 - usedPercent).toFixed(6)), resetsAt: reset };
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
      if (!line.includes('"rate_limits"') || !line.includes('"token_count"')) continue;
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      const payload = event?.payload ?? event;
      if (payload?.type !== 'token_count') continue;
      const limits = payload.rate_limits ?? payload.info?.rate_limits;
      if (!limits || typeof limits !== 'object') continue;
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

export class QuotaService {
  #cache = new Map();
  #sessionIndex = new Map();

  constructor({
    fetchImpl = globalThis.fetch, env = process.env, dataDir = resolveDataDir(),
    codexHome = env.CODEX_HOME || path.join(os.homedir(), '.codex'),
    claudeHome = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'),
    agyCommand, execFileImpl,
  } = {}) {
    this.fetch = fetchImpl;
    this.env = env;
    this.codexHome = codexHome;
    this.claudeCredentialFile = path.join(claudeHome, '.credentials.json');
    this.geminiFile = path.join(dataDir, 'gemini-quota.json');
    this.geminiCacheFile = path.join(dataDir, 'gemini-quota-cache.json');
    this.agyCommand = agyCommand;
    this.execFile = execFileImpl;
  }

  #deepseekKey(settings) {
    return settings.deepseekApiKey || this.env.DEEPSEEK_API_KEY || '';
  }

  #cached(id, key, ttl, forceRefresh, load) {
    const previous = this.#cache.get(id);
    const sameKey = previous?.key === key;
    if (sameKey && previous.pending) return previous.pending;
    if (sameKey && !forceRefresh && Date.now() - previous.time < ttl) return previous.value;
    const entry = { key, value: sameKey ? previous.value : null };
    this.#cache.set(id, entry);
    entry.pending = load().then((value) => {
      entry.time = Date.now();
      entry.value = { updatedAt: iso(entry.time), ...value };
      return entry.value;
    }).finally(() => { entry.pending = null; });
    return entry.pending;
  }

  async #codexQuota() {
    const { updatedAt, ...result } = codexEmpty;
    try {
      const config = await readFile(path.join(this.codexHome, 'config.toml'), 'utf8')
        .catch((error) => { if (unreadable(error)) return ''; throw error; });
      Object.assign(result, parseCodexConfig(config));
      const index = new Map();
      let latest;
      for await (const { file, mtimeMs, size } of sessionFiles(path.join(this.codexHome, 'sessions'))) {
        try {
          let record = this.#sessionIndex.get(file);
          if (record?.mtimeMs !== mtimeMs || record?.size !== size) {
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
        status: 'ok', model: result.model, reasoningEffort: result.reasoningEffort,
        planType: text(latest.limits.plan_type), fiveHour: windowFor(300), sevenDay: windowFor(10080),
        updatedAt: iso(latest.timestamp),
      };
    } catch {
      return { ...result, message: '无法读取本地 Codex 配额' };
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

  async #claudeQuota(credentials, expired) {
    const { updatedAt, ...empty } = claudeEmpty;
    const result = { ...empty, subscriptionType: text(credentials?.subscriptionType) };
    if (!credentials?.accessToken) return result;
    const expiredResult = { ...result, status: 'expired', message: '请重新登录 Claude CLI' };
    const renewable = Boolean(credentials.refreshToken)
      && !(Number(credentials.refreshTokenExpiresAt) <= Date.now());
    if (expired) {
      return renewable ? { ...expiredResult, message: '令牌已到期，下次使用 Claude CLI 时会自动续期' } : expiredResult;
    }
    try {
      const response = await this.fetch('https://api.anthropic.com/api/oauth/usage', {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { Authorization: `Bearer ${credentials.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20' },
      });
      if (response.status === 401 || response.status === 403) return expiredResult;
      if (!response.ok) return { ...result, status: 'api_error', message: `Claude API HTTP ${response.status}` };
      const usage = await response.json();
      return {
        status: 'ok', subscriptionType: result.subscriptionType,
        fiveHour: quotaWindow(usage.five_hour?.utilization, usage.five_hour?.resets_at),
        sevenDay: quotaWindow(usage.seven_day?.utilization, usage.seven_day?.resets_at),
      };
    } catch {
      return { ...result, status: 'api_error', message: '无法获取 Claude 配额' };
    }
  }

  async #deepseekQuota(key) {
    const { updatedAt, ...empty } = deepseekEmpty;
    const unavailable = { ...empty, status: 'api_error', text: '余额暂不可用' };
    try {
      const response = await this.fetch('https://api.deepseek.com/user/balance', {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(5000), headers: { Authorization: `Bearer ${key}` },
      });
      if (!response.ok) return { ...unavailable, message: `DeepSeek API HTTP ${response.status}` };
      const data = await response.json();
      if (typeof data.is_available !== 'boolean' || !Array.isArray(data.balance_infos)) return unavailable;
      const balances = [];
      for (const item of data.balance_infos) {
        const total = balanceAmount(item?.total_balance);
        if (!['CNY', 'USD'].includes(item?.currency) || total === null) continue;
        balances.push({
          currency: item.currency, total,
          granted: balanceAmount(item.granted_balance), toppedUp: balanceAmount(item.topped_up_balance),
        });
      }
      return {
        status: 'ok', available: data.is_available, balances,
        text: balances.map(({ currency, total }) => `${currency} ${total}`).join(' · ') || '暂无余额记录',
        low: !data.is_available || (balances.length > 0 && balances.every(({ total }) => Number(total) < 1)),
      };
    } catch {
      return { ...unavailable, message: '无法获取 DeepSeek 余额' };
    }
  }

  getSnapshot({ settings = {}, state } = {}) {
    const deepseek = this.#cache.get('deepseek');
    const key = this.#deepseekKey(settings);
    const gemini = this.#cache.get('gemini')?.value ?? null;
    return {
      gemini: state ? readGeminiQuota(this.geminiFile, state, settings, gemini) : null,
      codex: this.#cache.get('codex')?.value ?? codexEmpty,
      claude: this.#cache.get('claude')?.value ?? claudeEmpty,
      deepseek: (deepseek?.key === key ? deepseek.value : null)
        ?? (key ? { ...deepseekEmpty, status: 'api_error', text: '等待余额刷新' } : deepseekEmpty),
    };
  }

  refreshDeepseek({ settings = {}, forceRefresh = false } = {}) {
    const key = this.#deepseekKey(settings);
    if (!key) this.#cache.delete('deepseek');
    return key ? this.#cached('deepseek', key, DEEPSEEK_TTL, forceRefresh, () => this.#deepseekQuota(key)) : deepseekEmpty;
  }

  async getAllQuotas({ settings = {}, state, forceRefresh = false } = {}) {
    const deepseek = this.refreshDeepseek({ settings, forceRefresh });
    const credentials = await this.#readClaudeCredentials();
    const token = text(credentials?.accessToken);
    const expiration = Number(credentials?.expiresAt);
    const expired = expiration > 0 && expiration * (expiration < 1e12 ? 1000 : 1) <= Date.now();
    await Promise.all([
      this.#cached('gemini', '', GEMINI_TTL, forceRefresh, async () =>
        (await fetchAgyUsageQuota({
          env: this.env, agyCommand: this.agyCommand, execFileImpl: this.execFile,
          cacheFile: this.geminiCacheFile, forceRefresh,
        }))?.quota ?? null),
      this.#cached('codex', '', CODEX_TTL, forceRefresh, () => this.#codexQuota()),
      this.#cached('claude', JSON.stringify([token, expired, credentials?.subscriptionType]), CLAUDE_TTL, forceRefresh, () =>
        this.#claudeQuota(token ? credentials : null, expired)),
      deepseek,
    ]);
    return this.getSnapshot({ settings, state });
  }
}
