// Run after fetching Cargo.lock's dependencies. All inputs are local.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
function flag(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const target = flag('--target', 'x86_64-pc-windows-msvc');
const output = path.resolve(root, flag('--out', path.join('dist', 'Phonalyze', 'THIRD-PARTY.txt')));
const isWindows = target.includes('windows');
function cargo(command, ...args) {
  return execFileSync(process.env.CARGO || 'cargo', [command, '--locked', '--offline', ...args],
    { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}
const metadata = JSON.parse(cargo('metadata', '--format-version', '1', '--filter-platform', target));

// Metadata can still include optional dependencies enabled only by other
// feature sets. Cross-check Cargo's normal/build tree for the actual target.
const tree = cargo('tree', '--target', target, '--edges', 'normal,build', '--prefix', 'none', '--format', '{p}');
const included = new Set();
for (const line of tree.trim().split(/\r?\n/)) {
  const match = line.match(/^(\S+) v(\S+)/);
  if (!match) throw Error('Unrecognized dependency in Cargo tree');
  included.add(`${match[1]} ${match[2]}`);
}
const key = p => `${p.name} ${p.version}`;
included.delete(key(metadata.packages.find(p => p.id === metadata.resolve.root)));
const packages = metadata.packages.filter(p => included.has(key(p)))
  .sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
if (!packages.length || packages.length !== included.size) throw Error('Incomplete dependency graph');

const index = [
  'Phonalyze — Third-party notices', '',
  `${isWindows ? 'Windows' : target.includes('apple-darwin') ? 'macOS' : 'Target'} target: ${target}`,
  `Rust packages (including build dependencies): ${packages.length}`,
  'Each package lists its Cargo license declaration and numbered references to the texts below.',
  isWindows
    ? 'Identical texts appear once. Additional notices cover the native WebView2 loader.'
    : 'Identical texts appear once.', '',
  'PACKAGE INDEX',
];
const documents = new Map();
function add(label, text) {
  text = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (!text.trim() || /[\0\ufffd]/.test(text)) throw Error(`Invalid notice: ${label}`);
  if (!documents.has(text)) documents.set(text, `[${String(documents.size + 1).padStart(3, '0')}]`);
  index.push(`  ${documents.get(text)} ${label}`);
}
const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf8').replace(/\r\n?/g, '\n');

// Cargo packages omit the MIT file from the root of the webview2-rs workspace.
// The two pinned revisions share the same LICENSE. The MSVC loader is a
// separate Microsoft component bundled in webview2-com-sys.
function webview2(pkg, dir) {
  const rev = JSON.parse(read(dir, '.cargo_vcs_info.json')).git.sha1;
  if (!['b74dc5e2b394044bea5191052868ce7a106c202c', 'dffa41a8a46d3f5565eefbff2de57d38d399f158'].includes(rev)) {
    throw Error(`Recheck the upstream webview2-rs LICENSE at revision ${rev}`);
  }
  add(`https://github.com/wravery/webview2-rs/blob/${rev}/LICENSE`, read(__dirname, 'webview2-rs.LICENSE'));
  if (pkg.name !== 'webview2-com-sys') return;
  const loader = fs.readFileSync(path.join(dir, 'x64', 'WebView2LoaderStatic.lib'));
  // SHA-256 of build/native/x64/WebView2LoaderStatic.lib in the NuGet package.
  if (createHash('sha256').update(loader).digest('hex') !== '0659b741bde6348d4c4a6ec4ceb9af50e3d0048ed9cd3c8659bccbb61fde55ee') {
    throw Error('WebView2 loader changed. Check Microsoft.Web.WebView2 LICENSE.txt before packaging.');
  }
  add('WebView2LoaderStatic.lib — https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3650.58 (LICENSE.txt)',
    read(__dirname, 'webview2-sdk.LICENSE'));
}

// Cargo packages omit LICENSE.md from the root of the objc2 workspace.
// All five pinned revisions share the same LICENSE.md.
const OBJC2_REVS = [
  '7b1abfd750a2cacaea71d6a56ecfb83cb7de560b',
  '8852b424193ca41602281b3d7540d7c8ed51e49a',
  '8d214f5477365ffcbcbb7de058c86ed9a518efb7',
  'b4167b582b2f75f9a1be75495c41b765344fd03c',
  'd7d2fa23ceaa5e6096c923b081040e5d81b3b9df',
];
function objc2(dir) {
  const rev = JSON.parse(read(dir, '.cargo_vcs_info.json')).git.sha1;
  if (!OBJC2_REVS.includes(rev)) {
    throw Error(`Recheck the upstream objc2 LICENSE.md at revision ${rev}`);
  }
  add(`https://github.com/madsmtm/objc2/blob/${rev}/LICENSE.md`, read(__dirname, 'objc2.LICENSE'));
}

for (const pkg of packages) {
  const dir = path.dirname(pkg.manifest_path);
  index.push('', `${key(pkg)} — ${pkg.license || 'see license file'}`,
    `  https://crates.io/crates/${pkg.name}/${pkg.version}`);
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(f => f.isFile())
    .map(f => path.relative(dir, path.join(f.parentPath, f.name)).split(path.sep).join('/'))
    .sort();
  const licenses = files.filter(file =>
    (/^(?:licen[cs]e|unlicense|copying|copyright|notices?|third[-_]party|patents?)(?:[._-]|$)/i.test(path.basename(file))
      && !/\.(?:rs|c|h|cc|cpp|m|mm|js|cjs|mjs|ts|py|sh|toml|json|lock)$/i.test(file))
    || (pkg.license_file && path.resolve(dir, file) === path.resolve(dir, pkg.license_file)));
  for (const file of licenses) add(file, read(dir, file));
  if (pkg.repository === 'https://github.com/wravery/webview2-rs') webview2(pkg, dir);
  else if (pkg.repository === 'https://github.com/madsmtm/objc2') objc2(dir);
  else if (!licenses.some(file => !file.includes('/'))) throw Error(`Missing license file for ${key(pkg)}`);

  // Some crates also credit contributors or third parties in Rust source headers.
  const headers = new Set();
  for (const file of files) {
    if (!file.startsWith('src/') || file.startsWith('src/doc/') || !file.endsWith('.rs')) continue;
    const source = read(dir, file);
    if (pkg.name === 'tao' && file === 'src/keyboard.rs') {
      // The keyboard enums incorporate portions of two W3C specifications.
      const block = source.match(/^\/\/ Copyright[\s\S]+?^\/\/ -+ END OF W3C SHORT NOTICE -+$/m);
      if (!block) throw Error('Check tao keyboard W3C notices');
      add('src/keyboard.rs (W3C license and short notice)', block[0].replace(/^\/\/!? ?/gm, ''));
      continue;
    }
    for (const match of source.matchAll(/^\/\/[!/]? (?:Copyright |SPDX-FileCopyrightText:)[^\n]*(?:\n\/\/[!/]? [^\n]+)*/gmi)) {
      headers.add(match[0].replace(/^\/\/[!/]? /gm, ''));
    }
  }
  if (headers.size) add('Source file copyright notices', [...headers].sort().join('\n\n'));
}

index.push('', 'LICENSES AND NOTICES');
for (const [text, id] of documents) index.push('', '-'.repeat(72), id, '', text);
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, index.join('\n') + '\n', 'utf8');
console.log(`THIRD-PARTY.txt: ${packages.length} Rust packages, ${documents.size} distinct texts.`);
