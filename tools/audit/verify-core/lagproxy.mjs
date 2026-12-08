// TCP proxy that delays every byte by DELAY ms (+ up to JITTER ms) in each direction. Strict FIFO per direction.
import net from 'node:net';
const LISTEN = Number(process.env.LISTEN ?? 5121), TARGET = Number(process.env.TARGET ?? 2621), DELAY = Number(process.env.DELAY ?? 100), JITTER = Number(process.env.JITTER ?? 0);
const pipe = (src, dst) => { const q = []; let last = 0, timer = null;
  const drain = () => { timer = null; while (q.length && q[0].at <= Date.now()) { const it = q.shift(); if (dst.destroyed) continue; if (it.chunk) dst.write(it.chunk); else dst.end(); } if (q.length) timer = setTimeout(drain, Math.max(1, q[0].at - Date.now())); };
  const push = (chunk) => { const at = Math.max(last, Date.now() + DELAY + Math.random() * JITTER); last = at; q.push({ at, chunk }); if (!timer) timer = setTimeout(drain, Math.max(1, q[0].at - Date.now())); };
  src.on('data', (chunk) => push(chunk)); src.on('end', () => push(null)); src.on('error', () => dst.destroy()); };
net.createServer({ allowHalfOpen: true }, (c) => { const u = net.connect({ port: TARGET, host: '127.0.0.1', allowHalfOpen: true }); c.setNoDelay(true); u.setNoDelay(true); pipe(c, u); pipe(u, c); u.on('error', () => c.destroy()); c.on('error', () => u.destroy()); }).listen(LISTEN, () => console.log(`lag proxy :${LISTEN} -> :${TARGET} delay ${DELAY}ms jitter ${JITTER}ms each way`));
