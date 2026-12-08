/**
 * Downtown Rampage game server: HTTP (health check, map file, optional static client) + WebSocket (the game).
 */
import http from 'node:http';
import path from 'node:path';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { ClientMsg, ServerMsg, CONFIG, killsToWin, winHeight } from '@dr/shared';
import { loadMap } from './world/loadMap';
import { LobbyManager, Room, cleanName } from './rooms/room';

const PORT = Number(process.env.PORT ?? 2567);
const HOST = process.env.HOST || undefined; // e.g. 127.0.0.1 to accept this computer only (the desktop app's default). Unset = every interface.
const ORIGINS = (process.env.ALLOWED_ORIGINS ?? '*').split(',').map((s) => s.trim()).filter(Boolean);
const ALLOW_BOTS = (process.env.ALLOW_BOTS ?? (process.env.NODE_ENV === 'production' ? '0' : '1')) === '1';
const WIN_HEIGHT = process.env.DEBUG_WIN_HEIGHT ? Number(process.env.DEBUG_WIN_HEIGHT) : undefined; // testing only
const here = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = [process.env.CLIENT_DIR && path.resolve(process.env.CLIENT_DIR), path.resolve(here, '../../client/dist'), path.resolve(process.cwd(), 'client/dist'), path.resolve(process.cwd(), '../client/dist')].find((d) => d && existsSync(path.join(d, 'index.html')));

const { world, raw, gz, file } = loadMap();
const DEBUG_HOOKS = process.env.DEBUG_HOOKS === '1'; // teleport / grow commands for automated tests. Never enable in production.
const ALLOW_SCENES = process.env.ALLOW_SCENES === '1'; // the host may pick a debug scene (shared/src/scenes.ts) in the lobby. Never enable in production.
const lobbies = new LobbyManager(world, ALLOW_BOTS, { winHeight: WIN_HEIGHT, debugHooks: DEBUG_HOOKS, allowScenes: ALLOW_SCENES });
const originOk = (o?: string) => ORIGINS.includes('*') || !o || ORIGINS.includes(o);
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x'); const origin = req.headers.origin;
  if (originOk(origin)) res.setHeader('Access-Control-Allow-Origin', ORIGINS.includes('*') ? '*' : origin ?? '');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, uptime: Math.round(process.uptime()), lobbies: lobbies.rooms.size, buildings: world.buildings.length, tallest: world.tallest, winHeight: WIN_HEIGHT ?? winHeight(world.tallest), killsToWin: killsToWin(world.tallest) }));
  }
  if (url.pathname === '/maps/boise.json') {
    const useGz = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600', ...(useGz ? { 'Content-Encoding': 'gzip' } : {}) });
    return res.end(useGz ? gz : raw);
  }
  if (CLIENT_DIR) { // single-service deployment: this server also hands out the built client
    let f = path.normalize(path.join(CLIENT_DIR, decodeURIComponent(url.pathname)));
    if (f !== CLIENT_DIR && !f.startsWith(CLIENT_DIR + path.sep)) { res.writeHead(403); return res.end(); }
    if (!existsSync(f) || statSync(f).isDirectory()) f = path.join(CLIENT_DIR, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] ?? 'application/octet-stream', 'Cache-Control': f.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
    return res.end(readFileSync(f));
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Downtown Rampage game server. The client is hosted separately.');
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2048, verifyClient: (info: { origin: string }) => originOk(info.origin) });
wss.on('connection', (ws: WebSocket) => {
  let room: Room | null = null; let me: ReturnType<Room['rejoin']> = null;
  let count = 0, windowStart = Date.now();
  const send = (m: ServerMsg) => ws.send(JSON.stringify(m));
  ws.on('message', (data, isBinary) => {
    if (isBinary) return ws.close(1003);
    const now = Date.now(); if (now - windowStart > 1000) { windowStart = now; count = 0; }
    if (++count > 240) return ws.close(1008, 'rate limit');
    let msg: ClientMsg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
    if (!room || !me) {
      if (msg.t === 'create') {
        room = lobbies.create(); const r = room.add(ws, cleanName(msg.name));
        if (typeof r === 'string') return send({ t: 'err', code: r, msg: 'Could not create lobby' });
        me = r; send({ t: 'joined', code: room.code, you: me.id, token: me.token }); room.pushLobby();
      } else if (msg.t === 'join') {
        const target = lobbies.get(msg.code);
        if (!target) return send({ t: 'err', code: 'not_found', msg: 'No lobby with that code' });
        const r = target.add(ws, cleanName(msg.name));
        if (typeof r === 'string') return send({ t: 'err', code: r, msg: r === 'full' ? 'That lobby is full (4 players max)' : 'That match has already started' });
        room = target; me = r; send({ t: 'joined', code: room.code, you: me.id, token: me.token }); room.pushLobby();
      } else if (msg.t === 'rejoin') {
        const target = lobbies.get(msg.code); const r = target && typeof msg.token === 'string' ? target.rejoin(ws, msg.token) : null;
        if (!target || !r) return send({ t: 'err', code: 'rejoin_failed', msg: 'Could not rejoin - the lobby is gone' });
        room = target; me = r;
      } else if (msg.t === 'ping') send({ t: 'pong', c: Number(msg.c) || 0, s: 0 });
      return;
    }
    if (msg.t === 'leave') { room.disconnect(me, true); room = null; me = null; return; }
    if (msg.t === 'create' || msg.t === 'join' || msg.t === 'rejoin') return;
    room.handle(me, msg);
  });
  ws.on('close', () => { if (room && me && me.ws === ws) room.disconnect(me); });
  ws.on('error', () => {});
});

server.listen(PORT, HOST, () => {
  console.log(`[downtown-rampage] listening on :${PORT}  map=${path.basename(file)} buildings=${world.buildings.length} tallest=${world.tallestName} ${world.tallest}m  win=${WIN_HEIGHT ?? winHeight(world.tallest)}m (${killsToWin(world.tallest)} kills)  bots=${ALLOW_BOTS ? 'on' : 'off'}${DEBUG_HOOKS ? '  DEBUG_HOOKS=ON' : ''}${ALLOW_SCENES ? '  ALLOW_SCENES=ON' : ''}  client=${CLIENT_DIR ?? 'not bundled'}  tick=${CONFIG.tickRate}Hz`);
});
