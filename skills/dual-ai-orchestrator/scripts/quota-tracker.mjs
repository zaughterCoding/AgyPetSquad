#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const CODEX_HOME = path.join(os.homedir(), '.codex');
const CLAUDE_HOME = path.join(os.homedir(), '.claude');

async function collectJsonlFiles(dir, out = []) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectJsonlFiles(fullPath, out);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try {
        const stat = await fs.stat(fullPath);
        out.push({ path: fullPath, mtimeMs: stat.mtimeMs });
      } catch {
        // Ignore transient files
      }
    }
  }
  return out;
}

async function readCodexConfigSummary() {
  try {
    const raw = await fs.readFile(path.join(CODEX_HOME, 'config.toml'), 'utf8');
    const modelMatch = raw.match(/^\s*model\s*=\s*"([^"]+)"/m);
    const effortMatch = raw.match(/^\s*model_reasoning_effort\s*=\s*"([^"]+)"/m);
    return {
      model: modelMatch ? modelMatch[1] : null,
      reasoningEffort: effortMatch ? effortMatch[1] : null,
    };
  } catch {
    return { model: null, reasoningEffort: null };
  }
}

function normalizeCodexWindow(win) {
  if (!win) return null;
  const used = typeof win.used_percent === 'number' ? win.used_percent : null;
  const remaining = used !== null ? Math.max(0, Number((100 - used).toFixed(2))) : null;
  return {
    usedPercent: used,
    remainingPercent: remaining,
    windowMinutes: win.window_minutes ?? null,
    resetsAt: win.resets_at ?? null,
  };
}

async function readLatestCodexQuota() {
  const files = await collectJsonlFiles(path.join(CODEX_HOME, 'sessions'));
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const config = await readCodexConfigSummary();

  for (const file of files.slice(0, 15)) {
    let raw;
    try {
      raw = await fs.readFile(file.path, 'utf8');
    } catch {
      continue;
    }
    const lines = raw.trimEnd().split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line.includes('"rate_limits"')) continue;
      try {
        const parsed = JSON.parse(line);
        const payload = parsed?.payload;
        if (payload?.type === 'token_count' && payload?.rate_limits) {
          return {
            found: true,
            planType: payload.rate_limits.plan_type ?? 'unknown',
            fiveHour: normalizeCodexWindow(payload.rate_limits.primary),
            sevenDay: normalizeCodexWindow(payload.rate_limits.secondary),
            totalTokenUsage: payload.info?.total_token_usage ?? null,
            updatedAt: parsed.timestamp ?? new Date(file.mtimeMs).toISOString(),
            sessionFile: path.basename(file.path),
            model: config.model,
            reasoningEffort: config.reasoningEffort,
          };
        }
      } catch {
        // Ignore malformed lines
      }
    }
  }

  return {
    found: false,
    message: '未在 ~/.codex/sessions 中找到额度记录，请先运行一次 Codex 任务。',
    model: config.model,
    reasoningEffort: config.reasoningEffort,
  };
}

async function readClaudeSettingsNotice() {
  try {
    const raw = await fs.readFile(path.join(CLAUDE_HOME, 'settings.json'), 'utf8');
    const parsed = JSON.parse(raw);
    const hasCustomBase = Boolean(parsed?.env?.ANTHROPIC_BASE_URL || parsed?.env?.ANTHROPIC_AUTH_TOKEN);
    const customModel = parsed?.env?.ANTHROPIC_MODEL || null;
    return { hasCustomBase, customModel };
  } catch {
    return { hasCustomBase: false, customModel: null };
  }
}

function normalizeClaudeWindow(win) {
  if (!win) return null;
  const used = typeof win.utilization === 'number' ? win.utilization : null;
  const remaining = used !== null ? Math.max(0, Number((100 - used).toFixed(2))) : null;
  return {
    usedPercent: used,
    remainingPercent: remaining,
    resetsAt: win.resets_at ?? null,
  };
}

async function readClaudeQuota() {
  const settingsNotice = await readClaudeSettingsNotice();

  let creds;
  try {
    const raw = await fs.readFile(path.join(CLAUDE_HOME, '.credentials.json'), 'utf8');
    creds = JSON.parse(raw)?.claudeAiOauth;
  } catch {
    return {
      activated: false,
      status: 'no_credentials',
      statusText: '未找到 ~/.claude/.credentials.json 登录态，请先在终端运行原生 claude 登录激活。',
      settingsNotice,
    };
  }

  if (!creds?.accessToken) {
    return {
      activated: false,
      status: 'no_credentials',
      statusText: '未找到 Claude OAuth accessToken，请先在终端运行原生 claude 登录激活。',
      settingsNotice,
    };
  }

  const baseInfo = {
    subscriptionType: creds.subscriptionType ?? 'pro',
    rateLimitTier: creds.rateLimitTier ?? null,
    expiresAt: creds.expiresAt ?? null,
    settingsNotice,
  };

  if (creds.expiresAt && Date.now() >= Number(creds.expiresAt)) {
    // The access token is short-lived; Claude CLI renews it by itself while the refresh token is valid.
    if (creds.refreshToken && !(Number(creds.refreshTokenExpiresAt) <= Date.now())) {
      return {
        ...baseInfo,
        activated: true,
        status: 'renewable',
        statusText: 'Claude 短期令牌已到期，下次运行 claude 时会自动续期，可以直接派活；当前额度暂不可读。',
      };
    }
    return {
      ...baseInfo,
      activated: false,
      status: 'expired',
      statusText: 'Claude OAuth 登录态已过期，请先在终端运行一次原生 claude 完成刷新激活。',
    };
  }

  try {
    const resp = await fetch('https://api.anthropic.com/api/oauth/usage', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${creds.accessToken}`,
        'anthropic-beta': 'oauth-2025-04-20',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!resp.ok) {
      const isAuthErr = resp.status === 401 || resp.status === 403;
      return {
        ...baseInfo,
        activated: !isAuthErr,
        status: 'api_error',
        statusText: isAuthErr
          ? `Claude 登录态失效（HTTP ${resp.status}），请在终端运行原生 claude 重新激活。`
          : `Anthropic usage 接口返回 HTTP ${resp.status}`,
      };
    }

    const data = await resp.json();
    return {
      ...baseInfo,
      activated: true,
      status: 'ok',
      fetchedAt: new Date().toISOString(),
      fiveHour: normalizeClaudeWindow(data?.five_hour),
      sevenDay: normalizeClaudeWindow(data?.seven_day),
    };
  } catch (err) {
    return {
      ...baseInfo,
      activated: true,
      status: 'api_error',
      statusText: `查询失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function captureQuotas() {
  const [codex, claude] = await Promise.all([
    readLatestCodexQuota(),
    readClaudeQuota(),
  ]);
  return {
    capturedAt: new Date().toISOString(),
    codex,
    claude,
  };
}

function diffWindow(before, after) {
  if (!before && !after) return null;
  if (!before && after) {
    return {
      beforeUsedPercent: null,
      afterUsedPercent: after.usedPercent,
      deltaUsedPercent: null,
      remainingPercent: after.remainingPercent,
      resetsAt: after.resetsAt,
      windowReset: false,
    };
  }
  if (before && !after) {
    return {
      beforeUsedPercent: before.usedPercent,
      afterUsedPercent: null,
      deltaUsedPercent: null,
      remainingPercent: null,
      resetsAt: null,
      windowReset: false,
    };
  }
  let resetsChanged = false;
  if (before.resetsAt && after.resetsAt) {
    const t1 = typeof before.resetsAt === 'number' ? before.resetsAt * 1000 : Date.parse(before.resetsAt);
    const t2 = typeof after.resetsAt === 'number' ? after.resetsAt * 1000 : Date.parse(after.resetsAt);
    if (Number.isFinite(t1) && Number.isFinite(t2)) {
      resetsChanged = Math.abs(t2 - t1) > 60_000;
    } else {
      resetsChanged = String(before.resetsAt) !== String(after.resetsAt);
    }
  }

  const windowReset =
    resetsChanged ||
    (typeof before.usedPercent === 'number' &&
      typeof after.usedPercent === 'number' &&
      after.usedPercent < before.usedPercent);

  const delta =
    !windowReset &&
    typeof before.usedPercent === 'number' &&
    typeof after.usedPercent === 'number'
      ? Number((after.usedPercent - before.usedPercent).toFixed(2))
      : null;

  return {
    beforeUsedPercent: before.usedPercent,
    afterUsedPercent: after.usedPercent,
    deltaUsedPercent: delta,
    remainingPercent: after.remainingPercent,
    resetsAt: after.resetsAt,
    windowReset,
  };
}

function buildReport(before, after) {
  return {
    beforeCapturedAt: before.capturedAt,
    afterCapturedAt: after.capturedAt,
    codex: {
      found: after.codex.found,
      planType: after.codex.planType ?? before.codex?.planType ?? null,
      fiveHour: diffWindow(before.codex?.fiveHour, after.codex?.fiveHour),
      sevenDay: diffWindow(before.codex?.sevenDay, after.codex?.sevenDay),
    },
    claude: {
      activated: after.claude.activated,
      status: after.claude.status,
      subscriptionType: after.claude.subscriptionType ?? before.claude?.subscriptionType ?? null,
      fiveHour: diffWindow(before.claude?.fiveHour, after.claude?.fiveHour),
      sevenDay: diffWindow(before.claude?.sevenDay, after.claude?.sevenDay),
    },
  };
}

const [, , cmd, argPath] = process.argv;

if (cmd === 'check') {
  const data = await captureQuotas();
  console.log(JSON.stringify(data, null, 2));
} else if (cmd === 'snapshot') {
  if (!argPath) {
    console.error('Usage: quota-tracker.mjs snapshot <output-json-path>');
    process.exit(1);
  }
  const data = await captureQuotas();
  await fs.mkdir(path.dirname(path.resolve(argPath)), { recursive: true });
  await fs.writeFile(argPath, JSON.stringify(data, null, 2), 'utf8');
  console.log(JSON.stringify(data, null, 2));
} else if (cmd === 'report') {
  if (!argPath) {
    console.error('Usage: quota-tracker.mjs report <before-snapshot-json-path>');
    process.exit(1);
  }
  const beforeRaw = await fs.readFile(argPath, 'utf8');
  const before = JSON.parse(beforeRaw);
  const after = await captureQuotas();
  const report = buildReport(before, after);
  console.log(JSON.stringify({ report, before, after }, null, 2));
} else {
  console.error('Usage: quota-tracker.mjs <check|snapshot|report> [file]');
  process.exit(1);
}
