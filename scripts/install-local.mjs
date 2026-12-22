import { createHash } from 'node:crypto';
import { cp, lstat, mkdir, mkdtemp, open, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pluginFiles } from './plugin-files.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const pluginParent = path.join(os.homedir(), '.gemini', 'config', 'plugins');
const name = 'agy-pet-squad';
const receiptName = '.bundled-character-files.json';
const args = process.argv.slice(2);

async function moveDir(src, dest) {
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    try {
      await rename(src, dest);
      return;
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || attempt === 6) {
        if (['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) {
          await cp(src, dest, { recursive: true, force: true, verbatimSymlinks: true });
          await rm(src, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
          return;
        }
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 180));
    }
  }
}

async function exists(file) {
  try { return await lstat(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

// Windows refuses to replace a running executable; stop before touching a live installation.
async function assertNotRunning(target) {
  let handle;
  try { handle = await open(path.join(target, 'overlay-host', 'dist', 'PetWorkflowOverlay.exe'), 'r+'); }
  catch (error) {
    if (error.code === 'ENOENT') return;
    if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) {
      throw new Error('AgyPetSquad is running. Quit Antigravity completely, then install again.\n桌宠正在运行：请先完全退出 Antigravity，再重新安装。');
    }
    throw error;
  }
  await handle.close();
}

async function characters(root, relative = '') {
  const entries = await readdir(path.join(root, relative), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const name = path.join(relative, entry.name);
    if (entry.isDirectory()) files.push(...await characters(root, name));
    else if (entry.isFile() || entry.isSymbolicLink()) files.push(name);
  }
  return files;
}

async function digest(file) {
  if ((await lstat(file)).isSymbolicLink()) return null;
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

async function preserveArt(target, stage) {
  const oldArt = path.join(target, 'assets', 'characters');
  if (!(await exists(oldArt))?.isDirectory()) return;
  let receipt = {};
  try { receipt = JSON.parse(await readFile(path.join(target, receiptName), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
  for (const file of await characters(oldArt)) {
    const oldFile = path.join(oldArt, file);
    const oldDigest = await digest(oldFile);
    if (oldDigest !== null && oldDigest === receipt?.[file]) continue;
    const newFile = path.join(stage, 'assets', 'characters', file);
    await mkdir(path.dirname(newFile), { recursive: true });
    await cp(oldFile, newFile, { force: true, verbatimSymlinks: true });
  }
}

// Before v0.2.3 the data lived under another name, which Antigravity wipes at startup. Rescue it while Antigravity is closed.
async function migrateData() {
  const pluginData = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data');
  const old = path.join(pluginData, 'pet-workflow');
  try {
    if (!(await exists(old))?.isDirectory()) return;
    await cp(old, path.join(pluginData, name), {
      recursive: true, force: false, filter: (file) => path.basename(file) !== 'overlay-server.json',
    });
  } catch (error) {
    console.warn(`Note: settings at ${old} could not be carried over: ${error.message}`);
  }
}

async function install() {
  for (const entry of pluginFiles) {
    if (!(await exists(path.join(root, entry)))) throw new Error(`Missing ${entry}. Run npm install and npm run build:overlay first.`);
  }
  if (!(await exists(path.join(root, 'overlay-host', 'dist', 'PetWorkflowOverlay.exe')))?.isFile()) {
    throw new Error('Missing PetWorkflowOverlay.exe. Run npm run build:overlay first.');
  }
  await mkdir(pluginParent, { recursive: true });
  const parent = await realpath(pluginParent);
  const target = path.join(parent, name);
  const previous = await exists(target);
  const legacy = path.join(parent, 'pet-workflow');
  const legacyInstall = !args.includes('--keep-legacy') && await exists(legacy);
  if (previous && !previous.isDirectory()) throw new Error(`Expected a plugin directory at ${target}`);
  if (legacyInstall && (!legacyInstall.isDirectory() || await realpath(legacy) !== legacy)) {
    throw new Error(`Expected a plugin directory at ${legacy}`);
  }
  if (previous) await assertNotRunning(target);
  const scratch = await mkdtemp(path.join(parent, `.${name}-`));
  const stage = path.join(scratch, 'new');
  const backup = path.join(scratch, 'previous');
  let keepBackup = false;
  try {
    await mkdir(stage);
    for (const entry of pluginFiles) {
      await mkdir(path.dirname(path.join(stage, entry)), { recursive: true });
      await cp(path.join(root, entry), path.join(stage, entry), { recursive: true, verbatimSymlinks: true });
    }
    const bundledArt = path.join(stage, 'assets', 'characters');
    const receipt = Object.fromEntries(await Promise.all((await characters(bundledArt)).map(async (file) =>
      [file, await digest(path.join(bundledArt, file))])));
    await writeFile(path.join(stage, receiptName), JSON.stringify(receipt, null, 2));
    if (!args.includes('--overwrite-art')) {
      if (legacyInstall) await preserveArt(legacy, stage);
      if (previous) await preserveArt(target, stage);
    }
    if (previous) await moveDir(target, backup);
    try {
      await moveDir(stage, target);
    } catch (error) {
      if (previous) {
        try { await moveDir(backup, target); }
        catch {
          keepBackup = true;
          throw new Error(`Update could not be rolled back. The previous installation is at ${backup}`, { cause: error });
        }
      }
      throw error;
    }
    if (legacyInstall) {
      try {
        await rm(legacy, { recursive: true, force: true, maxRetries: 5 });
      } catch (error) {
        if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) {
          console.warn(`Note: legacy plugin at ${legacy} is currently in use; disable or uninstall it from Antigravity Customizations.`);
        } else {
          throw error;
        }
      }
    }
    await migrateData();
    console.log(`Installed AgyPetSquad at ${target}`);
    console.log('Restart Antigravity to load it. 重启 Antigravity 后即可看到氖基米。');
  } finally {
    if (!keepBackup) await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function uninstall() {
  if (!(await exists(pluginParent))) return;
  const target = path.join(await realpath(pluginParent), name);
  const installed = await exists(target);
  if (!installed) return;
  if (!installed.isDirectory() || await realpath(target) !== target) throw new Error(`Expected a plugin directory at ${target}`);
  await assertNotRunning(target);
  await rm(target, { recursive: true, force: true, maxRetries: 3 });
  console.log(`Uninstalled AgyPetSquad from ${target}`);
}

try {
  if (args.some((arg) => !['--uninstall', '--overwrite-art', '--keep-legacy'].includes(arg))) {
    throw new Error('Usage: node scripts/install-local.mjs [--overwrite-art] [--keep-legacy] [--uninstall]');
  }
  if (args.includes('--uninstall')) await uninstall();
  else await install();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
