import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../', import.meta.url));
const lock = JSON.parse(readFileSync(join(app, 'package-lock.json'), 'utf8'));
const notices = [];

function add(name, version, license, directory, licenseFile, repository) {
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^(?:licen[cs]es?|copying|notice|copyright|unlicense)(?:[._-]|$)/i.test(entry.name))
    .map((entry) => entry.name);
  if (licenseFile && !files.includes(licenseFile)) files.push(licenseFile);
  const text = files.sort().map((file) => `${file}\n${readFileSync(join(directory, file), 'utf8').trim()}`);
  notices.push([`${name} ${version} (${license ?? 'see upstream license'})`, repository, ...text].filter(Boolean).join('\n\n'));
}

for (const [path, entry] of Object.entries(lock.packages)) {
  if (!path || entry.dev) continue;
  const directory = join(app, path);
  const pkg = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
  add(pkg.name, pkg.version, pkg.license, directory, null, pkg.repository?.url ?? pkg.repository);
}

const host = () => execFileSync('rustc', ['-vV'], { encoding: 'utf8' }).match(/^host: (.+)$/m)[1].trim();
const target = process.env.TAURI_ENV_TARGET_TRIPLE || host();
const metadata = JSON.parse(execFileSync('cargo', ['metadata', '--locked', '--format-version', '1', '--filter-platform', target], {
  cwd: join(app, 'src-tauri'), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
}));
const packages = new Map(metadata.packages.map((pkg) => [pkg.id, pkg]));
const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
const included = new Set();
const pending = [metadata.resolve.root];
while (pending.length > 0) {
  const id = pending.pop();
  if (included.has(id)) continue;
  included.add(id);
  const pkg = packages.get(id);
  if (pkg.source) add(pkg.name, pkg.version, pkg.license, dirname(pkg.manifest_path), pkg.license_file, pkg.repository);
  for (const dependency of nodes.get(id).deps) {
    if (dependency.dep_kinds.some((kind) => kind.kind === null)) pending.push(dependency.pkg);
  }
}

writeFileSync(join(app, '../../third_party/licenses/DEPENDENCIES.txt'),
  'MDEditor third-party dependency notices\n\n' + notices.sort().join('\n\n' + '='.repeat(72) + '\n\n') + '\n');
