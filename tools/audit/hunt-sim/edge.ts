import { world } from './common.ts';
const w = world(); let n = 0, maxOut = 0, id = -1; for (const b of w.buildings) { let out = 0, inn = false; for (let i = 0; i < b.n; i++) { const d = Math.hypot(b.pts[i * 2], b.pts[i * 2 + 1]); if (d > w.radius) out = Math.max(out, d - w.radius); else inn = true; } if (out > 0 && inn) { n++; if (out > maxOut) { maxOut = out; id = b.id; } } }
console.log(`buildings straddling the map boundary circle: ${n}; furthest vertex outside the radius: ${maxOut.toFixed(1)} m (building ${id})`);
