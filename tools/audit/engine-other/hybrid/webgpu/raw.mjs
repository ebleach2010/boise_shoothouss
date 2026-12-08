import { createRequire } from 'node:module';
import http from 'node:http';
const { chromium } = createRequire('/opt/node-tools/node_modules/')('playwright');
const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><html><body></body></html>'); });
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const browser = await chromium.launch({ args: process.argv.slice(2) });
const page = await browser.newPage(); const logs = []; page.on('console', m => logs.push(m.text().slice(0, 160))); page.on('pageerror', e => logs.push('PAGEERROR ' + e.message.slice(0, 200)));
await page.goto(`http://localhost:${srv.address().port}/`);
let res; try { res = await page.evaluate(async () => {
  const out = {}; const ad = await navigator.gpu?.requestAdapter(); if (!ad) return { adapter: null };
  out.adapter = { vendor: ad.info?.vendor, architecture: ad.info?.architecture };
  const dev = await ad.requestDevice(); dev.lost.then(i => { window.__lost = i.message; });
  const tex = dev.createTexture({ size: [64, 64], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const enc = dev.createCommandEncoder(); const pass = enc.beginRenderPass({ colorAttachments: [{ view: tex.createView(), clearValue: { r: 1, g: 0.5, b: 0.25, a: 1 }, loadOp: 'clear', storeOp: 'store' }] }); pass.end();
  const buf = dev.createBuffer({ size: 64 * 64 * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: 256 }, [64, 64]); dev.queue.submit([enc.finish()]);
  await buf.mapAsync(GPUMapMode.READ); out.firstPixelRGBA = Array.from(new Uint8Array(buf.getMappedRange()).slice(0, 4)); out.lost = window.__lost ?? null; return out;
}); } catch (e) { res = { error: String(e).slice(0, 300) }; }
console.log(JSON.stringify({ args: process.argv.slice(2), ...res, logs: logs.slice(0, 4) })); await browser.close(); srv.close();
