import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SOURCE = process.argv[2];
if (!SOURCE) {
  console.error('Usage: node scripts/import-crosspet-assets.mjs <path-to-crosspet-repo>');
  process.exit(1);
}

const CHAR_MAP = [
  { id: 'gemini', src: 'gemini', name: '氖基米', role: '常驻主桌宠 · 总架构师 & 验收', accent: '#9b7bff', accentSecondary: '#ff7ac8', isPrimary: true },
  { id: 'codex', src: 'gpt', name: 'Codex', role: '后端引擎 & 逻辑', accent: '#6ec8ff', accentSecondary: '#f1dca0', isPrimary: false },
  { id: 'claude', src: 'claude', name: 'Claude', role: '前端视觉 & 交互', accent: '#ff8a4c', accentSecondary: '#ffd166', isPrimary: false },
  { id: 'deepseek', src: 'deepseek', name: 'DeepSeek', role: '深度推理 & 算法分析', accent: '#4d82ff', accentSecondary: '#7ae7ff', isPrimary: false },
];

const KEEP_FILES = new Set([
  'avatar.webp', 'mini.webp', 'character.json',
  'idle.webp', 'idle-2.webp', 'idle-3.webp', 'idle-blink.webp',
  'hum.webp', 'stretch.webp', 'yawn.webp', 'tired.webp', 'bye.webp',
  'sleeping.webp', 'sleeping-2.webp',
  'pat.webp', 'pat-2.webp', 'surprised.webp', 'asking.webp',
  'thinking.webp', 'thinking-2.webp', 'deepthink.webp',
  'reading.webp', 'reading-2.webp', 'writing.webp', 'running.webp', 'searching.webp', 'drawing.webp',
  'delegating.webp', 'roll_call.webp',
  'happy.webp', 'happy-2.webp', 'proud.webp', 'oops.webp', 'sorry.webp',
  'float.webp', 'clawd.webp', 'eat.webp', 'slack.webp', 'listening.webp',
]);

function pick(files, candidates, fallback = 'idle.webp') {
  for (const name of candidates) {
    if (files.has(name)) return name;
  }
  return fallback;
}

const destRoot = path.join(ROOT, 'assets', 'characters');
await mkdir(destRoot, { recursive: true });
await cp(path.join(SOURCE, 'characters', 'LICENSE.md'), path.join(destRoot, 'LICENSE.md'), { force: true });

const characters = {};

for (const meta of CHAR_MAP) {
  const srcDir = path.join(SOURCE, 'characters', meta.src);
  const dstDir = path.join(destRoot, meta.id);
  await mkdir(dstDir, { recursive: true });

  const entries = await readdir(srcDir, { withFileTypes: true });
  const copied = new Set();
  for (const entry of entries) {
    if (!entry.isFile() || !KEEP_FILES.has(entry.name)) continue;
    await cp(path.join(srcDir, entry.name), path.join(dstDir, entry.name), { force: true });
    copied.add(entry.name);
  }

  let charMeta = {};
  try {
    charMeta = JSON.parse(await readFile(path.join(dstDir, 'character.json'), 'utf8'));
  } catch {
    charMeta = {};
  }

  const rel = (f) => `assets/characters/${meta.id}/${f}`;
  const poses = {
    idle: rel(pick(copied, ['idle.webp', 'front.png'])),
    idleAlt: rel(pick(copied, ['float.webp', 'clawd.webp', 'slack.webp', 'idle-2.webp', 'idle.webp'])),
    sleeping: rel(pick(copied, ['sleeping.webp', 'sleeping-2.webp', 'idle.webp'])),
    tired: rel(pick(copied, ['tired.webp', 'idle.webp'])),
    pat: rel(pick(copied, ['pat.webp', 'pat-2.webp', 'happy.webp', 'happy-2.webp', 'idle.webp'])),
    summon: rel(pick(copied, ['roll_call.webp', 'listening.webp', 'surprised.webp', 'idle.webp'])),
    bye: rel(pick(copied, ['bye.webp', 'idle.webp'])),
    planning: rel(pick(copied, ['thinking.webp', 'reading.webp', 'reading-2.webp', 'idle.webp'])),
    thinking: rel(pick(copied, ['thinking.webp', 'thinking-2.webp', 'idle.webp'])),
    deepthink: rel(pick(copied, ['deepthink.webp', 'thinking.webp', 'idle.webp'])),
    reading: rel(pick(copied, ['reading.webp', 'reading-2.webp', 'thinking.webp', 'idle.webp'])),
    working: rel(pick(copied, ['writing.webp', 'running.webp', 'thinking.webp', 'idle.webp'])),
    writing: rel(pick(copied, ['writing.webp', 'running.webp', 'idle.webp'])),
    running: rel(pick(copied, ['running.webp', 'writing.webp', 'idle.webp'])),
    searching: rel(pick(copied, ['searching.webp', 'reading.webp', 'reading-2.webp', 'idle.webp'])),
    designing: rel(pick(copied, ['drawing.webp', 'writing.webp', 'thinking.webp', 'idle.webp'])),
    drawing: rel(pick(copied, ['drawing.webp', 'writing.webp', 'idle.webp'])),
    reviewing: rel(pick(copied, ['reading.webp', 'reading-2.webp', 'searching.webp', 'thinking.webp', 'idle.webp'])),
    delegating: rel(pick(copied, ['delegating.webp', 'roll_call.webp', 'idle.webp'])),
    handoff: rel(pick(copied, ['delegating.webp', 'roll_call.webp', 'listening.webp', 'idle.webp'])),
    asking: rel(pick(copied, ['asking.webp', 'surprised.webp', 'idle.webp'])),
    blocked: rel(pick(copied, ['oops.webp', 'sorry.webp', 'asking.webp', 'idle.webp'])),
    done: rel(pick(copied, ['happy.webp', 'happy-2.webp', 'proud.webp', 'idle.webp'])),
    proud: rel(pick(copied, ['proud.webp', 'happy.webp', 'happy-2.webp', 'idle.webp'])),
  };

  characters[meta.id] = {
    id: meta.id,
    name: meta.name,
    role: meta.role,
    accent: meta.accent,
    accentSecondary: meta.accentSecondary,
    isPrimary: meta.isPrimary,
    avatar: rel(pick(copied, ['avatar.webp', 'mini.webp', 'idle.webp'])),
    mini: rel(pick(copied, ['mini.webp', 'avatar.webp', 'idle.webp'])),
    greeting: charMeta.greeting || `${meta.name} 来啦～`,
    patLines: Array.isArray(charMeta.lines?.pat) && charMeta.lines.pat.length ? charMeta.lines.pat : ['嘿嘿，摸摸头～'],
    idleLines: Array.isArray(charMeta.lines?.idle) && charMeta.lines.idle.length ? charMeta.lines.idle : ['待命中～'],
    poses,
  };
  console.log(`Imported ${meta.id} (${meta.src}): ${copied.size} files`);
}

const manifest = {
  version: 2,
  attribution: {
    source: 'lokicorvus/crosspet',
    url: 'https://github.com/lokicorvus/crosspet',
    license: 'CC BY-NC-SA 4.0',
    licenseFile: 'assets/characters/LICENSE.md',
  },
  order: ['gemini', 'codex', 'claude', 'deepseek'],
  characters,
};

await writeFile(path.join(destRoot, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log('Wrote assets/characters/manifest.json');
