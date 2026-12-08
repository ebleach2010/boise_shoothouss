// TCP proxy: listens on 5107, forwards to 127.0.0.1:2607, delaying every chunk in both directions by DELAY (+ up to JITTER) ms. Strict FIFO per direction.
import net from 'node:net';
const DELAY = Number(process.env.DELAY ?? 150), JIT = Number(process.env.JITTER ?? 0);
const pipe = (src, dst) => { const q = []; let last = 0, timer = null;
  const drain = () => { timer = null; const now = Date.now(); while (q.length && q[0].due <= now) { const it = q.shift(); if (dst.destroyed) return; if (it.c) dst.write(it.c); else dst.end(); } if (q.length) timer = setTimeout(drain, Math.max(1, q[0].due - Date.now())); };
  const push = (c) => { const due = Math.max(last, Date.now() + DELAY + Math.random() * JIT); last = due; q.push({ due, c }); if (!timer) timer = setTimeout(drain, Math.max(1, due - Date.now())); };
  src.on('data', push); src.on('end', () => push(null)); src.on('error', () => dst.destroy()); };
net.createServer((c) => { const u = net.connect(2607, '127.0.0.1'); c.setNoDelay(true); u.setNoDelay(true); pipe(c, u); pipe(u, c); u.on('error', () => c.destroy()); c.on('close', () => u.destroy()); }).listen(5107, () => console.log(`delay proxy :5107 -> :2607, ${DELAY} ms each way, jitter ${JIT} ms`));
