// Rasterises desktop/icon/icon.svg and writes icon.png (512), icon.icns (macOS) and icon.ico (Windows).
// Only needed again if the SVG changes; the generated files are committed. Needs Playwright's Chromium.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'icon'); const svg = fs.readFileSync(path.join(dir, 'icon.svg'), 'utf8');
const browser = await chromium.launch(); const png = {};
for (const s of [16, 32, 48, 64, 128, 256, 512, 1024]) {
  const page = await browser.newPage({ viewport: { width: s, height: s } });
  await page.setContent(`<body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${s}" height="${s}" `)}</body>`);
  png[s] = await page.screenshot({ omitBackground: true }); await page.close();
}
await browser.close();
fs.writeFileSync(path.join(dir, 'icon.png'), png[512]);
// .icns: 'icns' + total length, then entries of [4-char type][length][PNG bytes]
const be = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const entries = [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]].map(([t, s]) => Buffer.concat([Buffer.from(t), be(png[s].length + 8), png[s]]));
const body = Buffer.concat(entries); fs.writeFileSync(path.join(dir, 'icon.icns'), Buffer.concat([Buffer.from('icns'), be(body.length + 8), body]));
// .ico: header, one 16-byte directory entry per image, then the PNGs
const sizes = [16, 32, 48, 64, 128, 256]; const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let off = 6 + 16 * sizes.length; const dirs = sizes.map((s) => { const d = Buffer.alloc(16); d[0] = s % 256; d[1] = s % 256; d.writeUInt16LE(1, 4); d.writeUInt16LE(32, 6); d.writeUInt32LE(png[s].length, 8); d.writeUInt32LE(off, 12); off += png[s].length; return d; });
fs.writeFileSync(path.join(dir, 'icon.ico'), Buffer.concat([head, ...dirs, ...sizes.map((s) => png[s])]));
console.log('wrote icon.png, icon.icns, icon.ico');
