import { arena } from './common.ts';
const { m, ps } = arena(2); const which = process.argv[2];
console.log('calling match.debug', which, '...');
const t0 = Date.now();
if (which === 'tp') m.debug(ps[0].id, 'tp', 1e300, 0);          // what {"t":"dbg","c":"tp","a":1e300,"b":0} does on a DEBUG_HOOKS=1 server
if (which === 'grow') { m.debug(ps[0].id, 'grow', 20, 0); const i = { seq: 1, mx: 0, my: 1, yaw: 0, pitch: 0, sneak: false, cover: false, rampage: false, throttle: 0, steer: 0, brake: false }; m.queueInput(ps[0].id, i); m.tick(); }
console.log('returned after', Date.now() - t0, 'ms; h =', ps[0].h, 'pos', ps[0].x, ps[0].z);
