// Builds release/agy-pet-squad-v<version>-win-x64.zip, which installs without the .NET SDK or npm.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pluginFiles } from './plugin-files.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const release = path.join(root, 'release');
const name = `agy-pet-squad-v${version}-win-x64`;
const stage = path.join(release, name);
const zip = `${stage}.zip`;

await rm(stage, { recursive: true, force: true });
await rm(zip, { force: true });
for (const entry of [...pluginFiles, 'install.bat', 'README.md', 'docs', 'scripts/install-local.mjs', 'scripts/plugin-files.mjs']) {
  const target = path.join(stage, entry);
  await mkdir(path.dirname(target), { recursive: true });
  await cp(path.join(root, entry), target, {
    recursive: true, filter: (file) => !/\.pdb$|[\\/]dist[\\/][^\\/]+\.xml$/i.test(file),
  });
}
// Windows ships bsdtar, which writes a zip when asked to pick the format from the extension.
execFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-c', '-f', zip, '-C', release, name]);
await rm(stage, { recursive: true, force: true });
console.log(`${zip} (${((await stat(zip)).size / 1e6).toFixed(1)} MB)`);
