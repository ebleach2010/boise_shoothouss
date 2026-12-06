import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CONFIG, PLAYER_COLORS, WEAPONS, WEAPON_ORDER, PICKUP_KINDS } from '@dr/shared';
import { hud, subscribe, getVersion, patch } from '../game/store';
import { net } from '../network/net';
import { settings, setSettings, Quality, IS_TOUCH } from '../config/settings';
import { audio } from '../audio/Audio';
import { game } from '../game/instance';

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
    <div className="screen menu">
      <div className="title"><span className="t1">DOWNTOWN</span><span className="t2">RAMPAGE</span><span className="t3">Boise, Idaho · after dark · six inches tall</span></div>
      <div className="card menu-card">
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
      </div>
      <div className="foot">Map data © OpenStreetMap contributors · building footprints © Microsoft · via Overture Maps Foundation</div>
    </div>
  );
}

function Lobby() {
  const h = useHud(); const l = h.lobby; const [copied, setCopied] = useState(false); if (!l) return null;
  const me = l.players.find((p) => p.id === h.you); const host = l.host === h.you;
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
          {host && <button className="btn primary" disabled={l.players.length < 2} onClick={() => { audio.unlock(); net.send({ t: 'start' }); }}>START GAME</button>}
        </div>
        {host && l.players.length < 2 && <div className="dim">Share the code — you need at least 2 players to start.</div>}
        {!host && <div className="dim">Waiting for the host to start…</div>}
        {host && l.allowBots && <div className="row"><button className="btn small" disabled={l.players.length >= 4} onClick={() => net.send({ t: 'bot', add: true })}>+ TEST BOT</button><button className="btn small" disabled={!l.players.some((p) => p.bot)} onClick={() => net.send({ t: 'bot', add: false })}>− BOT</button></div>}
        {h.error && <div className="err">{h.error}</div>}
        <button className="btn small ghost" onClick={() => { net.leave(); patch({ screen: 'menu', lobby: null }); }}>LEAVE</button>
      </div>
    </div>
  );
}

function Settings({ close }: { close: () => void }) {
  const [, force] = useState(0); const set = (p: Partial<typeof settings>) => { setSettings(p); force((n) => n + 1); };
  const slider = (label: string, key: 'master' | 'sfx' | 'engine' | 'ambience' | 'sensitivity', max = 1) => (
    <label className="srow"><span>{label}</span><input type="range" min={key === 'sensitivity' ? 0.2 : 0} max={max} step={0.05} value={settings[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} /></label>);
  return (
    <div className="overlay" onClick={close}><div className="card" onClick={(e) => e.stopPropagation()}>
      <h2>SETTINGS</h2>
      <div className="srow"><span>Graphics</span><div className="seg">{(['low', 'medium', 'high'] as Quality[]).map((q) => <button key={q} className={'btn small' + (settings.quality === q ? ' active' : '')} onClick={() => set({ quality: q })}>{q.toUpperCase()}</button>)}</div></div>
      <div className="dim">Light count and draw distance apply from the next match.</div>
      {slider('Master volume', 'master')}{slider('Effects', 'sfx')}{slider('Engines', 'engine')}{slider('Ambience', 'ambience')}{slider('Look sensitivity', 'sensitivity', 3)}
      <label className="srow"><span>Invert Y</span><input type="checkbox" checked={settings.invertY} onChange={(e) => set({ invertY: e.target.checked })} /></label>
      <label className="srow"><span>Show performance stats</span><input type="checkbox" checked={settings.showStats} onChange={(e) => set({ showStats: e.target.checked })} /></label>
      <button className="btn primary" onClick={close}>DONE</button>
    </div></div>
  );
}

function HowTo({ close }: { close: () => void }) {
  return (
    <div className="overlay" onClick={close}><div className="card how" onClick={(e) => e.stopPropagation()}>
      <h2>HOW TO PLAY</h2>
      <p>You are <b>six inches tall</b> in a dark, real-scale downtown Boise. Every player you eliminate <b>doubles your height and your max health</b>. Die and you're back to six inches. First to reach <b>4× the tallest building</b> wins.</p>
      <p><b>Flashlight:</b> double damage dealt, double damage taken, and everyone can see your beam. <b>Taxi:</b> engine and headlights are separate switches; a fast taxi is heard across town, a crawl only a few metres. <b>Rampage:</b> once you're taller than a building, switch it on and walk straight through.</p>
      <div className="cols">
        <div><h3>Desktop</h3><ul><li>WASD move · mouse look · click fire</li><li>Shift sneak (quiet) · R reload · 1–7 / wheel weapons</li><li>F flashlight · E enter/exit/pick up · H health pack</li><li>Q or double-click: cover (move past the corner to peek)</li><li>G rampage · Tab scores</li><li>Taxi: W/S gas & brake, A/D steer, wheel = throttle limit, Shift crawl, X engine, L lights, Space handbrake</li></ul></div>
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

function Hud({ openSettings }: { openSettings: () => void }) {
  const h = useHud(); const now = performance.now(); const w = WEAPONS[WEAPON_ORDER[h.weapon]];
  const pct = Math.max(0, Math.min(100, (h.hp / h.maxHp) * 100));
  const logPos = (v: number) => Math.max(0, Math.min(1, Math.log(v / CONFIG.growth.startHeight) / Math.log(h.winHeight / CONFIG.growth.startHeight)));
  const left = Math.max(0, h.killsNeeded - h.streak);
  const scores = game.showingScores();
  return (
    <div className="hud">
      {!h.victory && !h.inVehicle && h.alive && <div className={'cross' + (now - h.hitAt < 160 ? ' hit' : '')}><i /><i /><i /><i /></div>}
      {now - h.hurtAt < 350 && <div className="hurt" />}
      <div className="tl">
        <Minimap />
        <div className="hpanel">
          <div className="hline big">HEIGHT: {fmtH(h.height)}</div>
          <div className="hline">GROWTH: {h.mult}x · KILLS: {h.kills}</div>
          <div className="hline dim">VICTORY HEIGHT: {h.winHeight.toFixed(0)} M = 4x {h.tallestName || 'TALLEST BUILDING'} ({h.tallest.toFixed(0)} M)</div>
          <div className="hline dim">{left} MORE {left === 1 ? 'KILL' : 'KILLS'} WITHOUT DYING TO WIN</div>
        </div>
      </div>
      <div className="meter" title="your height vs the tallest building (log scale)">
        <div className="mfill" style={{ height: logPos(h.height) * 100 + '%' }} />
        <div className="mmark" style={{ bottom: logPos(h.tallest) * 100 + '%' }}><span>tallest {h.tallest.toFixed(0)}m</span></div>
        <div className="mmark win" style={{ bottom: '100%' }}><span>WIN {h.winHeight.toFixed(0)}m</span></div>
        <div className="mmark me" style={{ bottom: logPos(h.height) * 100 + '%' }}><span>YOU</span></div>
      </div>
      <div className="feed">{h.feed.map((f) => <div key={f.id} className="fitem"><b style={{ color: f.color }}>{f.text}</b>{f.sub && <div className="fsub">{f.sub}</div>}</div>)}</div>
      {h.banner && now - h.bannerAt < 3200 && <div className="banner">{h.banner}</div>}
      {!h.alive && !h.victory && <div className="respawn">RESPAWNING IN {h.respawnIn.toFixed(1)}</div>}
      {h.protectedNow && h.alive && <div className="prot">SPAWN PROTECTION</div>}
      <div className="bl">
        <div className="hpbar"><div className="hpfill" style={{ width: pct + '%', background: pct > 50 ? '#4fe07a' : pct > 25 ? '#ffb23d' : '#ff4d5e' }} /><span>{Math.ceil(h.hp)} / {h.maxHp}</span></div>
        {h.healthPacks > 0 && <div className="chip">✚ × {h.healthPacks} {!IS_TOUCH && <em>[H]</em>}</div>}
      </div>
      {!h.inVehicle ? (
        <div className="br">
          <div className="wname">{w.name}{h.flash && <span className="flash-on"> ◉ LIGHT ON · 2× DMG BOTH WAYS</span>}</div>
          <div className="ammo">{w.kind === 'melee' ? '∞' : WEAPON_ORDER[h.weapon] === 'grenade' ? h.grenades : <>{h.mag}<small> / {h.reserve}</small></>}{h.reloading && <span className="rel"> RELOADING</span>}</div>
          <div className="slots">{WEAPON_ORDER.map((id, i) => { const own = id === 'grenade' ? h.grenades > 0 : !!(h.inv & (1 << i)); return <span key={id} className={'slot' + (own ? ' own' : '') + (i === h.weapon ? ' cur' : '')}>{i + 1}<small>{WEAPONS[id].name.split(' ')[0]}</small></span>; })}</div>
        </div>
      ) : (
        <div className="br drive">
          <div className="speed">{h.speedMph.toFixed(h.speedMph < 10 ? 1 : 0)}<small> MPH</small></div>
          <div className="thr"><div style={{ width: Math.abs(h.throttle) * 100 + '%', background: h.throttle < 0 ? '#ff4d5e' : '#f2b705' }} /></div>
          <div className="row"><span className={'tag ' + (h.engine ? 'ok' : 'bad')}>ENGINE {h.engine ? 'ON' : 'OFF'}{!IS_TOUCH && ' [X]'}</span><span className={'tag ' + (h.lights ? 'warn' : 'wait')}>HEADLIGHTS {h.lights ? 'ON' : 'OFF'}{!IS_TOUCH && ' [L]'}</span></div>
        </div>
      )}
      {!h.victory && <div className="prompts">
        {h.canEnter && <div className="prompt">{IS_TOUCH ? '' : '[E] '}ENTER TAXI</div>}
        {h.tooBig && <div className="prompt bad">TOO BIG TO FIT IN THE TAXI</div>}
        {h.inVehicle && !IS_TOUCH && <div className="prompt dim">[E] EXIT</div>}
        {h.canPickup && <div className="prompt">{IS_TOUCH ? '' : '[E] '}PICK UP {PICKUP_KINDS.includes(h.canPickup as 'smg') ? (WEAPONS[h.canPickup as 'smg']?.name ?? h.canPickup).toUpperCase() : h.canPickup}</div>}
        {h.nearWall && !IS_TOUCH && <div className="prompt dim">[Q] TAKE COVER</div>}
        {h.cover && <div className="prompt">IN COVER{h.peek ? ' · PEEKING (EXPOSED)' : ' · move past the corner to peek'}</div>}
        {h.rampageOk && !h.inVehicle && <div className={'prompt ' + (h.rampage ? 'rampage' : '')}>{IS_TOUCH ? '' : '[G] '}RAMPAGE {h.rampage ? 'ON' : 'OFF'}{h.rampageHint && ' · ' + h.rampageHint}</div>}
      </div>}
      {(scores || h.victory) && (
        <div className={"scores" + (h.victory ? " top" : "")}><table><thead><tr><th>PLAYER</th><th>KILLS</th><th>DEATHS</th><th>HEIGHT</th></tr></thead><tbody>
          {[...h.scores].sort((a, b) => b.height - a.height || b.kills - a.kills).map((r) => <tr key={r.id} className={r.connected ? '' : 'off'}><td><span className="swatch" style={{ background: css(r.color) }} />{r.name}{!r.connected && ' (disconnected)'}</td><td>{r.kills}</td><td>{r.deaths}</td><td>{fmtH(r.height)}</td></tr>)}
        </tbody></table></div>
      )}
      {settings.showStats && <div className="stats">{h.fps} FPS · p95 {h.frameP95.toFixed(1)} ms · {h.draws} draws · {(h.tris / 1000).toFixed(0)}k tris · {h.chunks} chunks{h.mem ? ` · ${h.mem} MB` : ''} · {h.ping} ms</div>}
      <button className="gear" onClick={openSettings}>⚙</button>
      {!IS_TOUCH && !h.pointerLocked && !h.victory && <div className="clickhint">CLICK TO CAPTURE THE MOUSE · TAB = SCORES</div>}
      {h.victory && <Victory />}
    </div>
  );
}

function Victory() {
  const h = useHud(); const v = h.victory!; const host = h.lobby?.host === h.you; const m = Math.floor(v.dur / 60), s = Math.floor(v.dur % 60);
  return (
    <div className="victory">
      <div className="vtitle" style={{ color: css(v.color) }}>{v.you ? 'YOU WIN!' : `${v.name} WINS!`}</div>
      <div className="vsub">{v.name} now towers over downtown Boise</div>
      <div className="vstats"><div><b>{v.height.toFixed(0)} m</b><span>FINAL HEIGHT</span></div><div><b>{v.mult.toLocaleString()}x</b><span>GROWTH</span></div><div><b>{v.kills}</b><span>TOTAL KILLS</span></div><div><b>{m}:{String(s).padStart(2, '0')}</b><span>MATCH TIME</span></div></div>
      {host ? <div className="row"><button className="btn primary" onClick={() => net.send({ t: 'again' })}>PLAY AGAIN</button><button className="btn" onClick={() => net.send({ t: 'lobby' })}>RETURN TO LOBBY</button></div>
        : <div className="row"><span className="dim">Waiting for the host…</span><button className="btn small" onClick={() => { net.leave(); game.stop(); patch({ screen: 'menu', lobby: null, victory: null }); }}>LEAVE</button></div>}
    </div>
  );
}
