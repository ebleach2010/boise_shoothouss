import { createRequire } from 'node:module';
const WebSocket = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const tryWs = (origin) => new Promise((res) => { const ws = new WebSocket('ws://localhost:2627/ws', origin === null ? {} : { headers: { Origin: origin } }); ws.on('open', () => { ws.close(); res('ACCEPTED'); }); ws.on('unexpected-response', (_q, r) => res('REJECTED http ' + r.statusCode)); ws.on('error', (e) => res('error ' + e.message)); });
for (const o of ['https://good.example', 'https://evil.example', 'https://good.example.evil.com', 'http://good.example', 'null', null]) console.log(`[origin] Origin=${o === null ? '(no header)' : o}: ${await tryWs(o)}`);
for (const o of ['https://good.example', 'https://evil.example']) { const r = await fetch('http://localhost:2627/health', { headers: { Origin: o } }); console.log(`[origin] GET /health Origin=${o}: ACAO=${r.headers.get('access-control-allow-origin')}`); }
const page = await fetch('http://localhost:2627/', { headers: { Origin: 'https://evil.example' } }); console.log(`[origin] GET / from evil origin: ${page.status} (static files and the map are not origin-gated)`);
process.exit(0);
