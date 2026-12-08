// Builds the native SDL shell into one self-contained executable that runs without Node installed,
// using Node's "single executable application" (SEA) support.
//
//   node tools/build-exe.mjs [target...]       targets: win-x64 linux-x64 linux-arm64 darwin-x64 darwin-arm64
//                                              (default: the machine you're on)
//   → dist/moraffs-world-<target>[.exe]
//
// Why following Node's SEA documentation by hand doesn't work: a SEA runs ONE CommonJS script, and its
// require() only reaches Node's built-in modules — never files on disk. This project is ES modules split
// over many files, and @kmamal/sdl is a native addon
// (sdl.node plus the SDL2 library), which no script can contain. So this recipe:
//
//   1. bundles src/sdl.js and everything it imports into one CommonJS script with esbuild;
//   2. downloads the target's prebuilt sdl.node + SDL2 library (the same archive `npm install` fetches
//      for @kmamal/sdl, from its GitHub releases) and stores them in the executable as SEA assets;
//      the bundle replaces @kmamal/sdl's `require('../../dist/sdl.node')` with code that writes them
//      once to ~/.moraffsworldjs/native/<id>/ and loads them from there with process.dlopen;
//   3. downloads the official Node binary for the target from the npm registry (packages node-win-x64,
//      node-linux-x64, …), the same version as the Node running this script, since the SEA blob must
//      match the binary it goes into. A distribution's own node (Gentoo, Debian, …) is often linked
//      against shared system libraries and wouldn't run on other machines, so it is never used;
//   4. writes the SEA blob with `node --experimental-sea-config` and injects it with postject.
//
// Cross-building works: a Windows .exe can be made on Linux, and vice versa. macOS executables must be
// re-signed afterwards (`codesign --sign - dist/moraffs-world-mac-…`), which only a Mac can do.
// The game files are not included: the executable looks for them in a "game" folder beside it, then
// in its own folder; a folder or zip can also be given on the command line.
// Downloads are cached in build/exe-cache.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, 'build', 'exe-cache');
const OUT = path.join(ROOT, 'dist');
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const NODE_VERSION = process.versions.node;
const SDL_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules/@kmamal/sdl/package.json'), 'utf8')).version;
const REGISTRY = (process.env.npm_config_registry || 'https://registry.npmjs.org/').replace(/\/?$/, '/');

function die(msg) { console.error('build-exe: ' + msg); process.exit(1); }

const [maj, min] = NODE_VERSION.split('.').map(Number);
if (maj < 20 || (maj === 20 && min < 12) || (maj === 21 && min < 7))
  die(`Node ${NODE_VERSION} is too old: SEA assets need Node 20.12 / 21.7 or newer.`);

let esbuild, postject, tar;
try { esbuild = require('esbuild'); postject = require('postject'); tar = require('tar'); }
catch { die('missing build tools — run `npm install` first (esbuild, postject and tar are devDependencies).'); }

const HOST = `${process.platform === 'win32' ? 'win' : process.platform}-${process.arch}`;
const targets = process.argv.slice(2).length ? process.argv.slice(2) : [HOST];

async function download(url, file) {
  if (fs.existsSync(file)) return file;
  console.log(`  downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.part', Buffer.from(await res.arrayBuffer()));
  fs.renameSync(file + '.part', file);
  return file;
}

async function untar(file, dir) {
  if (fs.existsSync(path.join(dir, '.complete'))) return dir;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  await tar.x({ file, cwd: dir, gzip: true });
  fs.writeFileSync(path.join(dir, '.complete'), '');
  return dir;
}

// ---- the prebuilt native addon + SDL2 for a target, as [{ name, file } | { name, link }]
async function nativeFiles(plat, arch) {
  const name = `sdl.node-v${SDL_VERSION}-${plat}-${arch}.tar.gz`;
  const tgz = await download(`https://github.com/kmamal/node-sdl/releases/download/v${SDL_VERSION}/${name}`, path.join(CACHE, name));
  const dir = await untar(tgz, path.join(CACHE, name.replace('.tar.gz', '')));
  const out = [];
  for (const n of fs.readdirSync(dir).sort()) {
    if (n === '.complete') continue;
    const p = path.join(dir, n), st = fs.lstatSync(p);
    if (st.isSymbolicLink()) out.push({ name: n, link: fs.readlinkSync(p) });
    else if (st.isFile()) out.push({ name: n, file: p });
  }
  if (!out.some(f => f.name === 'sdl.node')) die(`${name} has no sdl.node`);
  return out;
}

// ---- the official node binary for a target, from the npm registry
async function nodeBinary(plat, arch) {
  const pkg = `node-${plat}-${arch}`;
  const tgz = path.join(CACHE, `${pkg}-${NODE_VERSION}.tgz`);
  try { await download(`${REGISTRY}${pkg}/-/${pkg}-${NODE_VERSION}.tgz`, tgz); }
  catch (err) { die(`couldn't get the Node ${NODE_VERSION} binary for ${plat}-${arch} (${err.message}). Run this script with a Node version that npm package ${pkg} has.`); }
  const dir = await untar(tgz, path.join(CACHE, `${pkg}-${NODE_VERSION}`));
  return path.join(dir, 'package', 'bin', plat === 'win' ? 'node.exe' : 'node');
}

// ---- 1. the bundle (the same for every target)
async function bundle() {
  const out = path.join(CACHE, 'mw-sea.cjs');
  const nativeLoader = `
    // @kmamal/sdl's native addon, from the executable's SEA assets (see tools/build-exe.mjs)
    const sea = require('node:sea'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
    const manifest = JSON.parse(sea.getAsset('native.json', 'utf8'));
    const dir = path.join(process.env.MW_HOME || path.join(os.homedir(), '.moraffsworldjs'), 'native', manifest.id);
    if (!fs.existsSync(path.join(dir, '.complete'))) {
      const tmp = dir + '.' + process.pid;
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.mkdirSync(tmp, { recursive: true });
      for (const f of manifest.files) {
        const dest = path.join(tmp, f.name);
        if (f.link) { try { fs.symlinkSync(f.link, dest); } catch { fs.copyFileSync(path.join(tmp, f.link), dest); } }
        else fs.writeFileSync(dest, new Uint8Array(sea.getAsset('native/' + f.name)));
      }
      fs.writeFileSync(path.join(tmp, '.complete'), '');
      try { fs.renameSync(tmp, dir); }
      catch { fs.rmSync(tmp, { recursive: true, force: true }); }   // another copy got there first
    }
    const m = { exports: {} };
    process.dlopen(m, path.join(dir, 'sdl.node'));
    module.exports = m.exports;`;
  const plugin = {
    name: 'mw-sea',
    setup(b) {
      b.onResolve({ filter: /dist[\\/]sdl\.node$/ }, () => ({ path: 'sdl-native', namespace: 'mw-sea' }));
      b.onLoad({ filter: /^sdl-native$/, namespace: 'mw-sea' }, () => ({ contents: nativeLoader, loader: 'js' }));
    },
  };
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'tools', 'exe-main.js')],
    outfile: out, bundle: true, platform: 'node', format: 'cjs', target: 'node20',
    define: { 'import.meta.url': 'undefined' }, plugins: [plugin], logLevel: 'warning', legalComments: 'inline', absWorkingDir: ROOT,
  });
  return out;
}

// The official node.exe is Authenticode-signed, and injecting the blob would leave a broken signature
// behind. Remove it (empty the PE security directory and cut the certificate table off the end of the
// file, which is what `signtool remove /s` does) so the result is simply unsigned — sign it yourself
// afterwards if you have a certificate.
function stripPeSignature(file) {
  let b = fs.readFileSync(file);
  const pe = b.readUInt32LE(0x3c);
  if (b.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('not a PE file');
  const opt = pe + 24, dirs = opt + (b.readUInt16LE(opt) === 0x20b ? 112 : 96), sec = dirs + 4 * 8;
  const off = b.readUInt32LE(sec), size = b.readUInt32LE(sec + 4);
  if (!off || !size) return;
  b.writeUInt32LE(0, sec); b.writeUInt32LE(0, sec + 4);
  if (off + size >= b.length - 8) b = b.subarray(0, off);       // the certificate table is the file's tail
  fs.writeFileSync(file, b);
}

async function build(target, script) {
  const m = /^(win|linux|darwin)-(x64|arm64)$/.exec(target);
  if (!m) die(`unknown target "${target}" (use win-x64, linux-x64, linux-arm64, darwin-x64 or darwin-arm64)`);
  const [, plat, arch] = m;
  console.log(`${target}:`);
  const native = await nativeFiles(plat === 'win' ? 'win32' : plat, arch);
  const node = await nodeBinary(plat, arch);

  // ---- 2. SEA config + blob
  const work = path.join(CACHE, target);
  fs.mkdirSync(work, { recursive: true });
  const hash = crypto.createHash('sha256');
  for (const f of native) hash.update(f.name + '\0' + (f.link ? 'link:' + f.link : fs.readFileSync(f.file).toString('base64')) + '\0');
  const id = `${SDL_VERSION}-${target}-${hash.digest('hex').slice(0, 12)}`;
  const manifestFile = path.join(work, 'native.json');
  fs.writeFileSync(manifestFile, JSON.stringify({ id, files: native.map(f => f.link ? { name: f.name, link: f.link } : { name: f.name }) }));
  const assets = { 'native.json': manifestFile };
  for (const f of native) if (f.file) assets['native/' + f.name] = f.file;
  const blob = path.join(work, 'sea.blob');
  const config = path.join(work, 'sea-config.json');
  fs.writeFileSync(config, JSON.stringify({
    main: path.relative(CACHE, script), output: blob, assets,   // main is relative: the blob records it as given
    disableExperimentalSEAWarning: true,
    useSnapshot: false, useCodeCache: false,       // both tie the blob to the building machine's platform
  }, null, 2));
  execFileSync(process.execPath, ['--experimental-sea-config', config], { cwd: CACHE, stdio: 'ignore' });

  // ---- 3. node binary + blob → executable
  fs.mkdirSync(OUT, { recursive: true });
  const exe = path.join(OUT, `moraffs-world-${target}${plat === 'win' ? '.exe' : ''}`);
  fs.rmSync(exe, { force: true });
  fs.copyFileSync(node, exe);
  fs.chmodSync(exe, 0o755);
  if (plat === 'win') stripPeSignature(exe);
  if (plat === 'darwin' && process.platform === 'darwin') execFileSync('codesign', ['--remove-signature', exe]);
  await postject.inject(exe, 'NODE_SEA_BLOB', fs.readFileSync(blob), {
    sentinelFuse: FUSE, machoSegmentName: plat === 'darwin' ? 'NODE_SEA' : undefined, overwrite: true,
  });
  if (plat === 'darwin') {
    if (process.platform === 'darwin') execFileSync('codesign', ['--sign', '-', exe]);
    else console.log(`  note: on a Mac, run  codesign --sign - ${path.basename(exe)}  before using it`);
  }
  console.log(`  → ${path.relative(process.cwd(), exe)} (${(fs.statSync(exe).size / 1048576).toFixed(1)} MB)`);
}

fs.mkdirSync(CACHE, { recursive: true });
const script = await bundle();
for (const t of targets) await build(t, script);
