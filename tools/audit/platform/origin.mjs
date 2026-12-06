import { createRequire } from 'node:module';
const WebSocket = createRequire('/home/user/boise_shoothouss/server/package.json')('ws');
const tryWs = (headers) => new Promise((res) => { const ws = new WebSocket('ws://localhost:2607/ws', { headers }); ws.on('open', () => { ws.send(JSON.stringify({ t: 'create', name: 'o' })); ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.t === 'lobby') { res('ACCEPTED allowBots=' + m.state.allowBots); ws.close(); } }); }); ws.on('unexpected-response', (_r, resp) => res('REJECTED http ' + resp.statusCode)); ws.on('error', (e) => res('ERROR ' + e.message)); });
console.log('Origin: https://good.example ->', await tryWs({ Origin: 'https://good.example' }));
console.log('Origin: https://evil.example ->', await tryWs({ Origin: 'https://evil.example' }));
console.log('no Origin header (any non-browser client) ->', await tryWs({}));
process.exit(0);
