/**
 * The screens (menu, lobby, HUD) and the shell around the systems' HUD panels. A build never edits this file: its
 * panel registers itself (addPanel, game/system.ts) and is drawn here in the region it asked for.
 */
import { Component, memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { CONFIG, PLAYER_COLORS, WEAPONS, WEAPON_ORDER, PICKUP_KINDS, type LobbyState } from '@dr/shared';
import { hud, subscribe, getVersion, patch, watchSlices, slicesVersion, readSlices, type HudState } from '../game/store';
import { hudPanels, type HudPanel, type HudSlot } from '../game/system';
import { net } from '../network/net';
import { settings, setSettings, Quality, IS_TOUCH } from '../config/settings';
import { keyLabel } from '../config/controls';
import { audio } from '../audio/Audio';
import { game } from '../game/instance';
import { perf } from '../game/perf';

const useHud = () => { useSyncExternalStore(subscribe, getVersion); return hud; };
const css = (c: number) => '#' + PLAYER_COLORS[c % PLAYER_COLORS.length].hex.toString(16).padStart(6, '0');
const fmtH = (h: number) => (h < 1 ? `${(h * 100).toFixed(1)} CM` : h < 100 ? `${h.toFixed(2)} METERS` : `${h.toFixed(0)} METERS`);

export function App() {
  const h = useHud(); const [panel, setPanel] = useState<'' | 'settings' | 'how' | 'join'>('');
  return (
    <>
      {h.screen === 'menu' && <Menu panel={panel} setPanel={setPanel} />}
      {h.screen === 'lobby' && <Lobby />}
      {h.screen === 'game' && <Hud openSettings={() => setPanel('settings')} />}
      {h.screen === 'game' && <div className="rotate">TURN YOUR PHONE SIDEWAYS<small>this one's played in landscape</small></div>}
      {panel === 'settings' && <Settings close={() => setPanel('')} />}
      {panel === 'how' && <HowTo close={() => setPanel('')} />}
      {h.loading && <div className="overlay"><div className="card"><h2>{h.loading}</h2><p className="dim">4,700 real building footprints incoming.</p></div></div>}
      {h.screen !== 'menu' && h.net === 'reconnecting' && <div className="netwarn">CONNECTION LOST — RECONNECTING…</div>}
    </>
  );
}

function Menu({ panel, setPanel }: { panel: string; setPanel: (p: '' | 'settings' | 'how' | 'join') => void }) {
  const h = useHud(); const [name, setName] = useState(settings.name); const [code, setCode] = useState('');
  const go = (fn: () => void) => { audio.unlock(); audio.click(); setSettings({ name }); patch({ error: '' }); net.connect(); fn(); };
  return (
    <div className={'screen menu' + (h.gfx ? ' nogfx-screen' : '')}>
      <div className="title"><span className="t1">DOWNTOWN</span><span className="t2">RAMPAGE</span><span className="t3">Boise, Idaho · after dark · six inches tall</span></div>
      {h.gfx ? <NoGraphics why={h.gfx} /> : <div className="card menu-card">
        <input className="inp" placeholder="Your name" maxLength={14} value={name} onChange={(e) => setName(e.target.value)} />
        {panel !== 'join' ? (
          <>
            <button className="btn primary" onClick={() => go(() => net.send({ t: 'create', name: name || 'Player' }))}>CREATE LOBBY</button>
            <button className="btn" onClick={() => setPanel('join')}>JOIN LOBBY</button>
            <div className="row"><button className="btn small" onClick={() => setPanel('settings')}>SETTINGS</button><button className="btn small" onClick={() => setPanel('how')}>HOW TO PLAY</button></div>
          </>
        ) : (
          <>
            <input className="inp code" placeholder="CODE" maxLength={6} value={code} autoFocus onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} />
            <button className="btn primary" disabled={code.length !== CONFIG.lobbyCodeLength} onClick={() => go(() => net.send({ t: 'join', code, name: name || 'Player' }))}>JOIN</button>
            <button className="btn small" onClick={() => { setPanel(''); patch({ error: '' }); }}>BACK</button>
          </>
        )}
        {h.error && <div className="err">{h.error}</div>}
        {h.net === 'connecting' && <div className="dim">Connecting…</div>}
        {h.net === 'reconnecting' && <div className="dim">Cannot reach the server. Still trying…</div>}
      </div>}
      <div className="foot">Map data © OpenStreetMap contributors · building footprints © Microsoft · via Overture Maps Foundation</div>
    </div>
  );
}

/** The browser gave us no WebGL (Game.gfxError). Without it there is no game, so the menu says so instead of offering a lobby. */
function NoGraphics({ why }: { why: string }) {
  return (
    <div className="card nogfx" data-testid="nogfx">
      <h2>THE GRAPHICS REFUSED TO START</h2>
      <p>Your browser would not hand over 3D graphics (WebGL), so there is nothing to draw downtown with. No lobby until that works.</p>
      <h3>Try this, in order</h3>
      <ol><li>Turn on <b>hardware acceleration</b> in the browser's settings, then restart the browser.</li><li>Update the browser.</li><li>Update the graphics driver.</li><li>Still nothing? Use another browser or another device.</li></ol>
      <p className="dim">The browser said: {why}</p>
      <button className="btn primary" onClick={() => location.reload()}>TRY AGAIN</button>
    </div>
  );
}

function Lobby() {
  const h = useHud(); const l = h.lobby; const [copied, setCopied] = useState(false); if (!l) return null;
  const me = l.players.find((p) => p.id === h.you); const host = l.host === h.you;
  const need = l.scene ? CONFIG.scenes.minPlayers : 2; // a debug scene may run with the host alone; the server has the last word
  const copy = async () => { try { await navigator.clipboard.writeText(l.code); } catch { const t = document.createElement('textarea'); t.value = l.code; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); } setCopied(true); setTimeout(() => setCopied(false), 1500); };
  return (
    <div className="screen lobby">
      <div className="card lobby-card">
        <div className="dim">LOBBY CODE</div>
        <div className="codebox"><span className="codetxt" data-testid="code">{l.code}</span><button className="btn small" onClick={copy}>{copied ? 'COPIED!' : 'COPY CODE'}</button></div>
        <div className="plist">
          {Array.from({ length: CONFIG.maxPlayers }, (_, i) => l.players[i]).map((p, i) => p ? (
            <div className="prow" key={p.id}>
              <span className="swatch" style={{ background: css(p.color) }} />
              <span className="pname">{p.name}{p.id === h.you ? ' (you)' : ''}</span>
              {p.id === l.host && <span className="tag host">HOST</span>}{p.bot && <span className="tag bot">BOT</span>}
              <span className={'tag ' + (p.connected ? 'ok' : 'bad')}>{p.connected ? 'CONNECTED' : 'RECONNECTING'}</span>
              <span className={'tag ' + (p.ready ? 'ok' : 'wait')}>{p.ready ? 'READY' : 'NOT READY'}</span>
            </div>
          ) : <div className="prow empty" key={'e' + i}>Waiting for player…</div>)}
        </div>
        <div className="colors">{PLAYER_COLORS.map((c, i) => { const taken = l.players.some((p) => p.color === i && p.id !== h.you); return <button key={i} className={'cbtn' + (me?.color === i ? ' sel' : '')} disabled={taken} style={{ background: css(i), opacity: taken ? 0.2 : 1 }} onClick={() => net.send({ t: 'color', c: i })} aria-label={c.name} />; })}</div>
        <div className="row">
          <button className={'btn' + (me?.ready ? ' active' : '')} onClick={() => net.send({ t: 'ready', v: !me?.ready })}>{me?.ready ? 'READY ✓' : 'READY UP'}</button>
          {host && <button className="btn primary" disabled={l.players.length < need} onClick={() => { audio.unlock(); net.send({ t: 'start' }); }}>START GAME</button>}
        </div>
        {host && !l.scene && l.players.length < 2 && <div className="dim">Share the code — you need at least 2 players to start.</div>}
        {!host && <div className="dim">Waiting for the host to start…</div>}
        {host && l.allowBots && <div className="row"><button className="btn small" disabled={l.players.length >= 4} onClick={() => net.send({ t: 'bot', add: true })}>+ TEST BOT</button><button className="btn small" disabled={!l.players.some((p) => p.bot)} onClick={() => net.send({ t: 'bot', add: false })}>− BOT</button></div>}
        <ScenePick l={l} host={host} />
        {h.error && <div className="err">{h.error}</div>}
        <button className="btn small ghost" onClick={() => { net.leave(); patch({ screen: 'menu', lobby: null }); }}>LEAVE</button>
      </div>
    </div>
  );
}

/**
 * Debug scenes (shared/src/scenes.ts). Only a server started with ALLOW_SCENES=1 puts `scenes` in the lobby state, so
 * on any other server this draws nothing. The host picks; the server answers with the lobby state, and that is what
 * is shown as picked. Everybody else just reads which scene is coming.
 */
function ScenePick({ l, host }: { l: LobbyState; host: boolean }) {
  if (!l.scenes?.length) return null;
  const name = (id: string) => id.replace(/-/g, ' ').toUpperCase();
  if (!host) return l.scene ? <div className="dim" data-testid="scene">DEBUG SCENE: {name(l.scene)}</div> : null;
  const pick = (id: string, label: string) => <button key={id} className={'btn small' + ((l.scene ?? '') === id ? ' active' : '')} data-scene={id} onClick={() => net.send({ t: 'scene', id })}>{label}</button>;
  return <div className="scenepick" data-testid="scenes"><div className="dim">DEBUG SCENE</div><div className="row">{pick('', 'NORMAL MATCH')}{l.scenes.map((id) => pick(id, name(id)))}</div></div>;
}

function Settings({ close }: { close: () => void }) {
  const [, force] = useState(0); const set = (p: Partial<typeof settings>) => { setSettings(p); force((n) => n + 1); };
  const slider = (label: string, key: 'master' | 'sfx' | 'engine' | 'ambience' | 'sensitivity', max = 1) => (
    <label className="srow"><span>{label}</span><input type="range" min={key === 'sensitivity' ? 0.2 : 0} max={max} step={0.05} value={settings[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} /></label>);
  return (
    <div className="overlay" onClick={close}><div className="card" onClick={(e) => e.stopPropagation()}>
      <h2>SETTINGS</h2>
      <div className="srow"><span>Graphics</span><div className="seg">{(['low', 'medium', 'high'] as Quality[]).map((q) => <button key={q} className={'btn small' + (settings.quality === q ? ' active' : '')} onClick={() => set({ quality: q })}>{q.toUpperCase()}</button>)}</div></div>
      <div className="dim">Light count and draw distance apply from the next match. Antialiasing (HIGH) applies after a page reload.</div>
      {slider('Master volume', 'master')}{slider('Effects', 'sfx')}{slider('Engines', 'engine')}{slider('Ambience', 'ambience')}{slider('Look sensitivity', 'sensitivity', 3)}
      <label className="srow"><span>Invert Y</span><input type="checkbox" checked={settings.invertY} onChange={(e) => set({ invertY: e.target.checked })} /></label>
      <label className="srow"><span>Show performance stats</span><input type="checkbox" checked={settings.showStats} onChange={(e) => set({ showStats: e.target.checked })} /></label>
      <label className="srow"><span>Debug overlay{!IS_TOUCH && ` [${keyLabel('debug')}]`}</span><input type="checkbox" checked={hud.debug} onChange={(e) => { patch({ debug: e.target.checked }); force((n) => n + 1); }} /></label>
      <div className="row"><button className="btn primary" onClick={close}>DONE</button>{hud.screen === 'game' && <button className="btn small ghost" onClick={() => { close(); leaveMatch(); }}>LEAVE MATCH</button>}</div>
    </div></div>
  );
}
/** Out of the match and back to the menu: the seat is given up (the server drops it at once). */
function leaveMatch() { net.leave(); game.stop(); patch({ screen: 'menu', lobby: null, victory: null }); }

function HowTo({ close }: { close: () => void }) {
  return (
    <div className="overlay" onClick={close}><div className="card how" onClick={(e) => e.stopPropagation()}>
      <h2>HOW TO PLAY</h2>
      <p>You are <b>six inches tall</b> in a dark, real-scale downtown Boise. Every player you eliminate <b>doubles your height and your max health</b>. Die and you're back to six inches. First to reach <b>4× the tallest building</b> wins.</p>
      <p><b>Flashlight:</b> double damage dealt, double damage taken, and everyone can see your beam. <b>Taxi:</b> engine and headlights are separate switches; a fast taxi is heard across town, a crawl only a few metres. <b>Rampage:</b> once you're taller than a building, switch it on and walk straight through.</p>
      <div className="cols">
        <div><h3>Desktop</h3><ul><li>WASD move · mouse look · click fire</li><li>Shift sneak (quiet) · R reload · 1–7 / wheel weapons</li><li>F flashlight · E enter/exit/pick up · H health pack</li><li>Q or double-click: cover (move past the corner to peek)</li><li>G rampage · Tab scores</li><li>Taxi: W/S gas & brake, A/D steer, wheel = throttle limit, Shift crawl, X engine, L lights, Space brake</li></ul></div>
        <div><h3>Touch</h3><ul><li>Left thumb: move / steer</li><li>Right thumb: drag to look, FIRE (drag it to aim)</li><li>Double-tap the right side near a wall: cover</li><li>GAS slider is analog — hold it low to creep silently</li><li>Buttons appear when they apply: USE, COVER, RAMPAGE, HEAL</li></ul></div>
      </div>
      <button className="btn primary" onClick={close}>GOT IT</button>
    </div></div>
  );
}

function Minimap() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const id = setInterval(() => {
      const c = ref.current, m = game.mapCanvas; if (!c || !m || !game.world) return; const g = c.getContext('2d')!; const S = c.width;
      const R = Math.min(1700, Math.max(70, 50 + game.me.h * 9)); const k = game.mapScale(); const view = R * 2 * k; const cx = 512 + game.me.x * k, cz = 512 + game.me.z * k;
      g.fillStyle = '#0b0e14'; g.fillRect(0, 0, S, S); g.imageSmoothingEnabled = true;
      g.drawImage(m, cx - view / 2, cz - view / 2, view, view, 0, 0, S, S);
      const st = game.debugState(); const P = (x: number, z: number): [number, number] => [S / 2 + ((x - game.me.x) / (R * 2)) * S, S / 2 + ((z - game.me.z) / (R * 2)) * S];
      for (const p of st.players) { if (!p.s || p.id === st.you || !(p.s.f & 1) || p.s.h < 10) continue; const [x, y] = P(p.x, p.z); g.fillStyle = '#ff5a3c'; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); } // only giants are too big to hide
      const [x, y] = [S / 2, S / 2]; g.save(); g.translate(x, y); g.rotate(-game.camYaw); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, -8); g.lineTo(6, 6); g.lineTo(0, 3); g.lineTo(-6, 6); g.fill(); g.restore();
    }, 120);
    return () => clearInterval(id);
  }, []);
  return <canvas ref={ref} className="minimap" width={150} height={150} />;
}

/** A panel that throws while drawing is logged and left out; the rest of the HUD stays (what a system's hooks get, too). */
class PanelGuard extends Component<{ id: string; children: ReactNode }, { dead: boolean }> {
  state = { dead: false };
  static getDerivedStateFromError() { return { dead: true }; }
  componentDidCatch(e: unknown) { console.error(`[panel ${this.props.id}] threw while drawing; left out until the page is reloaded:`, e); }
  render() { return this.state.dead ? null : this.props.children; }
}
/** One registered panel. It is handed the HUD fields it reads (HudPanel.reads) and drawn again only when one of them changed. */
function PanelHost({ p }: { p: HudPanel }) {
  const watch = useCallback((f: () => void) => watchSlices(p.reads, f), [p]);
  const v = useSyncExternalStore(watch, () => slicesVersion(p.reads));
  const fields = useMemo(() => readSlices(p.reads), [v, p]);
  return <p.view hud={fields} />;
}
/**
 * One region of the HUD with the panels registered for it, in CLIENT_SYSTEMS order. Where each region is and how it
 * fills is written at HudSlot (game/system.ts) and laid out in styles.css (.region-*). It does not follow the 12 Hz
 * HUD refresh: only a panel whose own fields changed is drawn again. While none of the fields its panels read holds
 * data (no bag, no system running) the region's container is not in the page at all.
 */
const Region = memo(function Region({ slot }: { slot: HudSlot }) {
  const ps = hudPanels(slot);
  // the fields its panels read (undefined: a panel that reads every field); the container exists only while one of them holds data
  const reads = useMemo(() => (ps.some((p) => !p.reads) ? undefined : [...new Set(ps.flatMap((p) => p.reads!))]), [slot, ps.length]);
  const watch = useCallback((f: () => void) => watchSlices(reads, f), [reads]);
  const v = useSyncExternalStore(watch, () => slicesVersion(reads));
  const any = useMemo(() => Object.keys(readSlices(reads)).length > 0, [v, reads]);
  if (!ps.length || !any) return null;
  return <div className={'region region-' + slot}>{ps.map((p) => <PanelGuard key={p.id} id={p.id}><PanelHost p={p} /></PanelGuard>)}</div>;
});

const statsLine = (h: HudState) => `${h.fps} FPS · p95 ${h.frameP95.toFixed(1)} ms · ${h.draws} draws · ${(h.tris / 1000).toFixed(0)}k tris · ${h.chunks} chunks${h.mem ? ` · ${h.mem} MB` : ''} · ${h.ping} ms`;
const debugCell = (v: unknown) => { const t = typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(3)) : typeof v === 'string' ? v : JSON.stringify(v) ?? String(v); return t.length > 72 ? t.slice(0, 71) + '…' : t; };
/**
 * The debug overlay (the `debug` row of the controls table, or the settings panel): the newest frames as a graph, the
 * numbers behind it, and one table row per field the systems report in their `debug` hook.
 * Graph: one 2 px column per frame, newest on the right. The tall bar is the time since the frame before (green up to
 * 16.7 ms, yellow up to 33.4, red above), the blue part is what the game's own frame function used. The scale is
 * printed in the corner: it doubles from 33.4 ms until nine frames in ten fit, so one hitch is a bar cut off at the top
 * and does not flatten the rest. The two lines are 16.7 and 33.4 ms.
 */
function DebugOverlay() {
  const h = useHud(); const ref = useRef<HTMLCanvasElement>(null); const [rows, setRows] = useState<[string, string][]>([]);
  useEffect(() => {
    const fr = new Float32Array(150), cpu = new Float32Array(150), sorted = new Float32Array(150);
    const tick = () => {
      const c = ref.current; if (!c) return; const g = c.getContext('2d')!; const W = c.width, H = c.height; const n = perf.recent(fr, cpu);
      sorted.set(fr); const p90 = n ? sorted.subarray(0, n).sort()[Math.floor(n * 0.9)] : 0; let top = 33.4; while (p90 > top) top *= 2;
      g.clearRect(0, 0, W, H);
      for (let i = 0; i < n; i++) {
        const x = W - (n - i) * 2, f = Math.min(H, (fr[i] / top) * H), u = Math.min(H, (cpu[i] / top) * H);
        g.fillStyle = fr[i] > 33.4 ? '#ff4d5e' : fr[i] > 16.7 ? '#f2b705' : '#4fe07a'; g.fillRect(x, H - f, 2, f);
        g.fillStyle = '#3d9bff'; g.fillRect(x, H - u, 2, u);
      }
      g.fillStyle = 'rgba(255, 255, 255, 0.4)'; for (const ms of [16.7, 33.4]) g.fillRect(0, Math.round(H - (ms / top) * H), W, 1);
      g.fillStyle = '#fff'; g.font = '10px ui-monospace, monospace'; g.fillText(`${top.toFixed(0)} ms`, 3, 10);
      const sys = game.systems; const off = sys.disabled();
      setRows([['pos', `${game.me.x.toFixed(1)}, ${game.me.z.toFixed(1)} · ${game.me.h.toFixed(3)} m tall`], ['systems', sys.ids().join(' ') || 'none'], ...(off.length ? [['switched off', off.join(' ')] as [string, string]] : []),
        ...Object.entries(game.debugRows()).map(([k, v]): [string, string] => [k, debugCell(v)])]);
    };
    tick(); const id = setInterval(tick, 250); return () => clearInterval(id);
  }, []);
  const p = perf.stats(120);
  return (
    <div className="debug" data-testid="debug">
      <canvas ref={ref} width={300} height={56} />
      <div>{statsLine(h)}</div>
      <div>frame ms: avg {p.frameMs.avg.toFixed(1)} · p50 {p.frameMs.p50.toFixed(1)} · p99 {p.frameMs.p99.toFixed(1)} · max {p.frameMs.max.toFixed(0)}</div>
      <div>game ms: avg {p.cpuMs.avg.toFixed(1)} · p95 {p.cpuMs.p95.toFixed(1)} · over 16.7: {(p.over16 * 100).toFixed(0)}% · 33.4: {(p.over33 * 100).toFixed(0)}%</div>
      <table><tbody>{rows.map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody></table>
    </div>
  );
}

function Hud({ openSettings }: { openSettings: () => void }) {
  const h = useHud(); const now = performance.now(); const w = WEAPONS[WEAPON_ORDER[h.weapon]];
  const pct = Math.max(0, Math.min(100, (h.hp / h.maxHp) * 100));
  const logPos = (v: number) => Math.max(0, Math.min(1, Math.log(v / CONFIG.growth.startHeight) / Math.log(h.winHeight / CONFIG.growth.startHeight)));
  const left = Math.max(0, h.killsNeeded - h.streak);
  const scores = game.showingScores();
  const ended = !!h.victory || h.lobby?.phase === 'ended'; // after a reload at the victory screen the server says the match is over, but the win itself is not sent again
  return (
    <div className={'hud' + (ended ? ' ended' : '')}>
      {!h.victory && !h.inVehicle && h.alive && <div className={'cross' + (now - h.hitAt < 160 ? ' hit' : '')}><i /><i /><i /><i /></div>}
      {now - h.hurtAt < 350 && <div className="hurt" />}
      <div className="tl">
        <Minimap />
        <div className="hpanel">
          <div className="hline big">HEIGHT: {fmtH(h.height)}</div>
          <div className="hline">GROWTH: {h.mult}x · KILLS: {h.kills}</div>
          <div className="hline dim">VICTORY HEIGHT: {h.winHeight.toFixed(0)} M = 4x {h.tallestName || 'TALLEST BUILDING'} ({h.tallest.toFixed(0)} M)</div>
          <div className="hline dim">{left} MORE {left === 1 ? 'KILL' : 'KILLS'} WITHOUT DYING TO WIN</div>
          {settings.showStats && <div className="hline stats">{statsLine(h)}</div>}
        </div>
      </div>
      <div className="meter" title="your height vs the tallest building (log scale)">
        <div className="mfill" style={{ height: logPos(h.height) * 100 + '%' }} />
        <div className="mmark" style={{ bottom: logPos(h.tallest) * 100 + '%' }}><span>tallest {h.tallest.toFixed(0)}m</span></div>
        <div className="mmark win" style={{ bottom: '100%' }}><span>WIN {h.winHeight.toFixed(0)}m</span></div>
        <div className="mmark me" style={{ bottom: logPos(h.height) * 100 + '%' }}><span>YOU</span></div>
      </div>
      <div className="feed"><Region slot="top" /><Region slot="right" />{h.feed.map((f) => <div key={f.id} className="fitem"><b style={{ color: f.color }}>{f.text}</b>{f.sub && <div className="fsub">{f.sub}</div>}</div>)}</div>
      {h.banner && now - h.bannerAt < 3200 && <div className="banner">{h.banner}</div>}
      {!h.alive && !h.victory && <div className="respawn">RESPAWNING IN {h.respawnIn.toFixed(1)}</div>}
      {h.protectedNow && h.alive && <div className="prot">SPAWN PROTECTION</div>}
      <div className="bl">
        <div className="hpbar"><div className="hpfill" style={{ width: pct + '%', background: pct > 50 ? '#4fe07a' : pct > 25 ? '#ffb23d' : '#ff4d5e' }} /><span>{Math.ceil(h.hp)} / {h.maxHp}</span></div>
        {h.healthPacks > 0 && <div className="chip">✚ × {h.healthPacks} {!IS_TOUCH && <em>[H]</em>}</div>}
        <Region slot="left" />
      </div>
      {!h.inVehicle ? (
        <div className="br">
          <div className="wname">{w.name}{h.flash && <span className="flash-on"> ◉ LIGHT ON · 2× DMG BOTH WAYS</span>}</div>
          <div className="ammo">{w.kind === 'melee' ? '∞' : WEAPON_ORDER[h.weapon] === 'grenade' ? h.grenades : <>{h.mag}<small> / {h.reserve}</small></>}{h.reloading && <span className="rel"> RELOADING</span>}</div>
          <div className="slots">{WEAPON_ORDER.map((id, i) => { const own = id === 'grenade' ? h.grenades > 0 : !!(h.inv & (1 << i)); return <span key={id} className={'slot' + (own ? ' own' : '') + (i === h.weapon ? ' cur' : '')}>{i + 1}<small>{WEAPONS[id].name.split(' ')[0]}</small></span>; })}</div>
          <Region slot="bottom" />
        </div>
      ) : (
        <div className="br drive">
          <div className="speed">{h.speedMph.toFixed(h.speedMph < 10 ? 1 : 0)}<small> MPH</small></div>
          <div className="thr"><div style={{ width: Math.abs(h.throttle) * 100 + '%', background: h.throttle < 0 ? '#ff4d5e' : '#f2b705' }} /></div>
          <div className="row"><span className={'tag ' + (h.engine ? 'ok' : 'bad')}>ENGINE {h.engine ? 'ON' : 'OFF'}{!IS_TOUCH && ' [X]'}</span><span className={'tag ' + (h.lights ? 'warn' : 'wait')}>HEADLIGHTS {h.lights ? 'ON' : 'OFF'}{!IS_TOUCH && ' [L]'}</span></div>
          <Region slot="bottom" />
        </div>
      )}
      {!h.victory && <div className="prompts">
        <Region slot="center" />
        {h.canEnter && <div className="prompt">{IS_TOUCH ? '' : '[E] '}ENTER TAXI</div>}
        {h.tooBig && <div className="prompt bad">TOO BIG TO FIT IN THE TAXI</div>}
        {h.inVehicle && !IS_TOUCH && <div className="prompt dim">[E] EXIT</div>}
        {h.canPickup && <div className="prompt">{IS_TOUCH ? '' : '[E] '}PICK UP {PICKUP_KINDS.includes(h.canPickup as 'smg') ? (WEAPONS[h.canPickup as 'smg']?.name ?? h.canPickup).toUpperCase() : h.canPickup}</div>}
        {h.nearWall && !IS_TOUCH && <div className="prompt dim">[Q] TAKE COVER</div>}
        {h.cover && <div className="prompt">IN COVER{h.peek ? ' · PEEKING (EXPOSED)' : ' · move past the corner to peek'}</div>}
        {h.rampageOk && !h.inVehicle && <div className={'prompt ' + (h.rampage ? 'rampage' : '')}>{IS_TOUCH ? '' : '[G] '}RAMPAGE {h.rampage ? 'ON' : 'OFF'}{h.rampageHint && ' · ' + h.rampageHint}</div>}
      </div>}
      <Region slot="full" />
      {(scores || ended) && (
        <div className={"scores" + (ended ? " top" : "")}><table><thead><tr><th>PLAYER</th><th>KILLS</th><th>DEATHS</th><th>HEIGHT</th></tr></thead><tbody>
          {[...h.scores].sort((a, b) => b.height - a.height || b.kills - a.kills).map((r) => <tr key={r.id} className={r.connected ? '' : 'off'}><td><span className="swatch" style={{ background: css(r.color) }} />{r.name}{!r.connected && ' (disconnected)'}</td><td>{r.kills}</td><td>{r.deaths}</td><td>{fmtH(r.height)}</td></tr>)}
        </tbody></table></div>
      )}
      {h.debug && <DebugOverlay />}
      <button className="gear" onClick={openSettings}>⚙</button>
      {!IS_TOUCH && !h.pointerLocked && !h.victory && <div className="clickhint">CLICK TO CAPTURE THE MOUSE · TAB = SCORES</div>}
      {(h.victory || ended) && <Victory />}
    </div>
  );
}

/** The victory screen. Without the win itself (rejoined after the match ended) it still says the match is over and keeps the buttons. */
function Victory() {
  const h = useHud(); const v = h.victory; const host = h.lobby?.host === h.you;
  const alone = (h.lobby?.players.length ?? 0) < 2; // the server refuses PLAY AGAIN with fewer than two players (bots count)
  return (
    <div className="victory">
      {v ? <>
        <div className="vtitle" style={{ color: css(v.color) }}>{v.you ? 'YOU WIN!' : `${v.name} WINS!`}</div>
        <div className="vsub">{v.name} now towers over downtown Boise</div>
        <div className="vstats"><div><b>{v.height.toFixed(0)} m</b><span>FINAL HEIGHT</span></div><div><b>{v.mult.toLocaleString()}x</b><span>GROWTH</span></div><div><b>{v.kills}</b><span>TOTAL KILLS</span></div><div><b>{Math.floor(v.dur / 60)}:{String(Math.floor(v.dur % 60)).padStart(2, '0')}</b><span>MATCH TIME</span></div></div>
      </> : <div className="vtitle">MATCH OVER</div>}
      {host ? <div className="row"><button className="btn primary" disabled={alone} onClick={() => net.send({ t: 'again' })}>PLAY AGAIN</button><button className="btn" onClick={() => net.send({ t: 'lobby' })}>RETURN TO LOBBY</button></div>
        : <div className="row"><span className="dim">Waiting for the host…</span><button className="btn small" onClick={leaveMatch}>LEAVE</button></div>}
      {host && alone && <div className="dim">Everyone else left. PLAY AGAIN needs 2 players.</div>}
    </div>
  );
}
