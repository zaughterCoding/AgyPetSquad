import path from 'node:path';
import { z } from 'zod';
import { AGENTS, DEFAULT_AUTO_DISMISS_MS, WorkflowInputError, readJson, resolveDataDir, withFileLock, writeAtomicJson } from './workflow-store.mjs';

const companionMode = z.enum(['summon', 'always']);
const autoDismissSec = z.number().finite().min(0).max(8e12);
const petScale = z.number().finite().min(0.7).max(2.6);

function settingsPatchSchema() {
  return z.object({
    enabledAgents: z.object(Object.fromEntries(AGENTS.map((id) => [id, z.boolean().optional()]))).strict(),
    companionMode,
    autoDismissSec,
    petScale,
    ambientEnabled: z.boolean(),
    deepseekApiKey: z.string().trim(),
    geminiQuotaNote: z.string(),
  }).partial().strict();
}

export class SettingsStore {
  constructor(options = {}) {
    const dataDir = (typeof options === 'string' ? options : options.dataDir) ?? resolveDataDir();
    this.settingsPath = path.resolve(dataDir, 'settings.json');
  }

  read() {
    const saved = readJson(this.settingsPath);
    return {
      enabledAgents: Object.fromEntries(AGENTS.map((id) => [id, id === 'gemini' || saved?.enabledAgents?.[id] !== false])),
      companionMode: companionMode.safeParse(saved?.companionMode).data ?? 'summon',
      autoDismissSec: autoDismissSec.safeParse(saved?.autoDismissSec).data ?? DEFAULT_AUTO_DISMISS_MS / 1000,
      petScale: petScale.safeParse(saved?.petScale).data ?? 1.45,
      ambientEnabled: typeof saved?.ambientEnabled === 'boolean' ? saved.ambientEnabled : true,
      deepseekApiKey: typeof saved?.deepseekApiKey === 'string' ? saved.deepseekApiKey.trim() : '',
      geminiQuotaNote: typeof saved?.geminiQuotaNote === 'string' ? saved.geminiQuotaNote : '',
    };
  }

  update(patch) {
    const parsed = settingsPatchSchema().safeParse(patch);
    if (!parsed.success) throw new WorkflowInputError('Invalid settings patch');
    return withFileLock(path.dirname(this.settingsPath), 'settings', () => {
      const current = this.read();
      const next = {
        ...current, ...parsed.data,
        enabledAgents: { ...current.enabledAgents, ...parsed.data.enabledAgents, gemini: true },
      };
      return writeAtomicJson(this.settingsPath, next);
    });
  }

  toPublic(settings = this.read()) {
    const { deepseekApiKey, ...publicSettings } = settings;
    const deepseekKeySource = deepseekApiKey ? 'settings' : process.env.DEEPSEEK_API_KEY ? 'env' : null;
    return { ...publicSettings, hasDeepseekApiKey: deepseekKeySource !== null, deepseekKeySource };
  }
}
