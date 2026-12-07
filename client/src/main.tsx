import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { game } from './game/instance';
import { net } from './network/net';
import { hud, patch } from './game/store';
import { perf } from './game/perf';
import { bench } from './game/bench';
import { audio } from './audio/Audio';
import { CLIENT_SYSTEMS, type GameSystem } from './game/system';
import './ui/styles.css';

// Every system and every panel that exists is loaded here; nobody keeps a list (game/system.ts, "NOBODY EDITS A LIST").
const isSystem = (x: unknown): x is GameSystem => typeof x === 'object' && x !== null && (CLIENT_SYSTEMS as readonly unknown[]).includes((x as { id?: unknown }).id);
for (const mod of Object.values(import.meta.glob<Record<string, unknown>>('./game/systems/*.ts', { eager: true }))) for (const x of Object.values(mod)) if (isSystem(x)) game.systems.add(x);
import.meta.glob('./ui/panels/*.tsx', { eager: true });

(window as unknown as { __dr: unknown }).__dr = { game, net, hud, perf, bench }; // handy in the console and used by the automated browser test

net.onStatus((s) => patch({ net: s }));
net.onExpired = () => { if (hud.screen === 'menu') patch({ error: 'Cannot reach the server. Try again.' }); };
net.on(async (m) => {
  if (m.t === 'joined') patch({ you: m.you, error: '' });
  else if (m.t === 'err' && m.code === 'rejoin_failed') {
    // the seat is gone (server restarted, or the reconnect window ran out): nothing to wait for, back to the menu and say why
    if (hud.screen !== 'menu') game.stop();
    patch({ screen: 'menu', lobby: null, victory: null, loading: '', error: 'Could not get back into the match: it is gone.' });
  }
  else if (m.t === 'err') patch({ error: m.msg, loading: '' });
  else if (m.t === 'lobby') {
    const wasGame = hud.screen === 'game';
    if (m.state.phase === 'lobby') { if (wasGame) game.stop(); patch({ lobby: m.state, screen: 'lobby', victory: null }); }
    else patch({ lobby: m.state });
  } else if (m.t === 'start' && !game.gfxError) {
    // a debug scene on the proving ground: that map is built in code by a function that does not exist yet (shared/src/scenes.ts, migration S5). Say so; never play it on Boise.
    if (m.map && m.map !== 'boise') { patch({ error: `This build cannot draw the map "${m.map}" yet.`, loading: '' }); return; }
    patch({ loading: 'Loading downtown Boise…' });
    try { await game.loadWorld(); game.start(m); } catch (e) { patch({ error: String(e), loading: '' }); }
  }
});
// if we still have a seat from before a reload / network drop, try to take it back (pointless without graphics: the menu says why)
if (net.session && !game.gfxError) { net.connect(); net.send({ t: 'rejoin', code: net.session.code, token: net.session.token }); }
window.addEventListener('pointerdown', () => audio.unlock(), { once: false, passive: true });
createRoot(document.getElementById('root')!).render(<App />);
