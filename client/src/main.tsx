import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { game } from './game/instance';
import { net } from './network/net';
import { hud, patch } from './game/store';
import { perf } from './game/perf';
import { bench } from './game/bench';
import { audio } from './audio/Audio';
import './ui/styles.css';


(window as unknown as { __dr: unknown }).__dr = { game, net, hud, perf, bench }; // handy in the console and used by the automated browser test

net.onStatus((s) => patch({ net: s }));
net.on(async (m) => {
  if (m.t === 'joined') patch({ you: m.you, error: '' });
  else if (m.t === 'err') patch({ error: m.msg, loading: '' });
  else if (m.t === 'lobby') {
    const wasGame = hud.screen === 'game';
    if (m.state.phase === 'lobby') { if (wasGame) game.stop(); patch({ lobby: m.state, screen: 'lobby', victory: null }); }
    else patch({ lobby: m.state });
  } else if (m.t === 'start') {
    patch({ loading: 'Loading downtown Boise…' });
    try { await game.loadWorld(); game.start(m); } catch (e) { patch({ error: String(e), loading: '' }); }
  }
});
// if we still have a seat from before a reload / network drop, try to take it back
if (net.session) { net.connect(); net.send({ t: 'rejoin', code: net.session.code, token: net.session.token }); }
window.addEventListener('pointerdown', () => audio.unlock(), { once: false, passive: true });
createRoot(document.getElementById('root')!).render(<App />);
