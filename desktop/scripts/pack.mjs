// Builds the desktop app.
//   node scripts/pack.mjs --stage-only                     -> desktop/build/app (run it with: npx electron build/app)
//   node scripts/pack.mjs --platform=darwin --arch=arm64   -> desktop/out/Downtown Rampage-darwin-arm64/Downtown Rampage.app (+ .zip)
// platform: darwin | win32 | linux   arch: arm64 | x64.   Defaults to the machine it runs on.
// Cross-building works (the Mac app can be assembled on Linux), but SIGNING cannot be done off a Mac: see docs/DESKTOP.md.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url)); const desktop = path.resolve(here, '..'); const root = path.resolve(desktop, '..');
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const has = (n) => process.argv.includes('--' + n);
const platform = arg('platform', process.platform), arch = arg('arch', process.arch);
const stage = path.join(desktop, 'build', 'app'); const out = path.join(desktop, 'out');
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, VITE_SERVER_URL: '' } });
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

// 1. the client, built so that it talks to whatever origin served it (the embedded server)
if (!has('skip-client')) run('npm', ['run', 'build', '-w', 'client']);
if (!fs.existsSync(path.join(root, 'client', 'dist', 'index.html'))) throw new Error('client/dist is missing - run without --skip-client');

// 2. staging directory = exactly what ends up inside the app
fs.rmSync(stage, { recursive: true, force: true }); fs.mkdirSync(path.join(stage, 'server'), { recursive: true }); fs.mkdirSync(path.join(stage, 'maps'), { recursive: true });
for (const f of fs.readdirSync(path.join(desktop, 'app'))) fs.copyFileSync(path.join(desktop, 'app', f), path.join(stage, f));
const pkg = JSON.parse(fs.readFileSync(path.join(stage, 'package.json'), 'utf8')); pkg.version = version; fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(pkg, null, 2));
fs.cpSync(path.join(root, 'client', 'dist'), path.join(stage, 'client'), { recursive: true });
fs.copyFileSync(path.join(root, 'assets', 'maps', 'boise.json'), path.join(stage, 'maps', 'boise.json'));

// 3. the server as ONE file with its dependencies inside (the app carries no node_modules)
await build({
  entryPoints: [path.join(root, 'server', 'src', 'index.ts')], outfile: path.join(stage, 'server', 'server.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node20',
  external: ['bufferutil', 'utf-8-validate'], logLevel: 'warning',
  banner: { js: "import { createRequire as __drCreateRequire } from 'node:module'; const require = __drCreateRequire(import.meta.url);" },
});
const size = (p) => { let n = 0; for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); n += e.isDirectory() ? size(f) : e.isSymbolicLink() ? 0 : fs.statSync(f).size; } return n; };
console.log(`[pack] staged ${stage} (${(size(stage) / 2 ** 20).toFixed(1)} MB)`);
if (has('stage-only')) process.exit(0);

// 4. wrap it in Electron
const { packager } = await import('@electron/packager');
const electronVersion = JSON.parse(fs.readFileSync(path.join(desktop, "node_modules", "electron", "package.json"), 'utf8')).version;
const icon = platform === 'darwin' ? path.join(desktop, 'icon', 'icon.icns') : platform === 'win32' ? path.join(desktop, 'icon', 'icon.ico') : path.join(desktop, 'icon', 'icon.png');
const [appPath] = await packager({
  dir: stage, out, name: 'Downtown Rampage', executableName: platform === 'linux' ? 'downtown-rampage' : undefined, platform, arch, electronVersion, overwrite: true, asar: false, prune: false, quiet: true,
  icon: fs.existsSync(icon) ? icon : undefined, appBundleId: 'com.downtownrampage.game', appCategoryType: 'public.app-category.action-games', appVersion: version, buildVersion: version, appCopyright: 'Downtown Rampage',
  darwinDarkModeSupport: true, extendInfo: { LSMinimumSystemVersion: '11.0', NSHighResolutionCapable: true },
  win32metadata: { CompanyName: 'Downtown Rampage', FileDescription: 'Downtown Rampage', ProductName: 'Downtown Rampage' },
});
let signed = 'not signed';
if (platform === 'darwin') {
  const app = path.join(appPath, 'Downtown Rampage.app');
  if (process.platform === 'darwin') { // ad-hoc signature: no Apple account involved, but it makes the bundle internally consistent, which Apple Silicon requires
    try { execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' }); signed = 'ad-hoc signed (not notarized)'; } catch (e) { signed = 'ad-hoc signing FAILED: ' + e.message; }
  } else signed = 'NOT signed (built off a Mac) - run the two commands in docs/DESKTOP.md on the Mac before first launch';
}
// 5. one archive per target. zip -y keeps the symlinks a .app is full of.
const zipName = `Downtown-Rampage-${version}-${{ darwin: 'mac', win32: 'windows', linux: 'linux' }[platform]}-${arch}.zip`;
let zipped = '';
if (!has('no-zip')) { try { fs.rmSync(path.join(out, zipName), { force: true }); execFileSync('zip', ['-qry', path.join(out, zipName), path.basename(appPath)], { cwd: out, stdio: 'inherit' }); zipped = path.join(out, zipName); } catch { zipped = '(zip not available - archive skipped)'; } }
console.log(`[pack] ${platform}-${arch}: ${appPath} (${(size(appPath) / 2 ** 20).toFixed(0)} MB), Electron ${electronVersion}, ${signed}${zipped ? '\n[pack] archive: ' + zipped : ''}`);
