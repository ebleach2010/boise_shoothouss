/**
 * Every one-shot sound, as a recipe on a Kit (see synth.ts). All of it is original and synthesised: no samples.
 * Recipes are written at human scale and at a medium strength; the kit bends them for tiny and giant emitters.
 * Times in the comments are for a 1.7 m emitter.
 */
import type { SoundName } from './catalogue';
import { Kit, clamp, noise, osc, bq, perc, swell, hold, ch, am, vib, bank, burst, tone, hit, whoosh, sing, modes, ticks, scatter, bounces } from './synth';

export type Recipe = (k: Kit) => void;
/** A low-passed input into the voice: takes the edge off raw saw and square waves. */
const soft = (k: Kit, f: number, q = 0.7) => { const b = bq(k, 'lowpass', f, q); b.connect(k.out); return b; };
/** Connect and keep the left node: lets an envelope be wired to its destination inline. */
const to = <T extends AudioNode>(n: T, dst: AudioNode): T => { n.connect(dst); return n; };

// ---- shared pieces
/** What every gun starts with: the muzzle blast, broadband and at full level inside half a millisecond. Everything after it is the gun's own. */
function blast(k: Kit, level: number, len: number, top = 5200) { hit(k, 0, len * 1.8, 'lowpass', 9000, 2200, level * 2, 0.7, 0.0005); hit(k, 0, len, 'highpass', top, 3000, level, 0.7, 0.0005); }
/** Friction, not air: n short grains under a bell-shaped level. Cloth dragging over cloth, gauze coming off the roll. */
function grains(k: Kit, t: number, dur: number, n: number, f: number, q: number, level: number, len = 0.007) {
  const h = scatter(k, n, 0, dur); for (let i = 0; i < h.length; i += 2) { const b = Math.sin((Math.PI * h[i]) / dur); h[i + 1] *= b * b + 0.12; }
  ticks(k, t, h, len, 'bandpass', f, q, level);
}
/**
 * One cough: the glottis bursts open (broadband, 2 ms attack), then 150 to 230 ms of turbulent air shaped by the mouth
 * (resonances near 600, 1250, 2700 Hz) and roughened by the vocal folds flapping at 40 to 60 Hz, over a short voiced grunt.
 */
function cough1(k: Kit, t: number, a: number) {
  const m = 0.92 + k.rnd() * 0.16, dur = 0.2 + 0.08 * a, mouth = bank(k, [620 * m, 4, 1, 1250 * m, 5, 0.8, 2700 * m, 6, 0.55, 3900 * m, 5, 0.22]);
  hit(k, t, 0.04, 'lowpass', 5200, 1500, 0.7 * a, 0.7, 0.002);
  noise(k, t, dur).connect(am(k, t, dur, 'sawtooth', 62, 38, 0.6, to(perc(k, t + 0.004, dur, 2.7 * a, 0.007, 0.3), mouth)));
  ch(osc(k, t + 0.015, dur * 0.8, 'sawtooth', 170 * m, 92 * m), perc(k, t + 0.015, dur * 0.8, 0.5 * a, 0.012, 0.25), mouth);
}
/** Empty drink can: thin aluminium, so high, short, inharmonic. */
const CAN = [1180, 2140, 3350, 4820, 6400];

export const RECIPES: Record<SoundName, Recipe> = {
  // ================= weapons
  // Four guns that must be told apart at a distance, where only length and colour survive (they used to share one body and one tail):
  // pistol: a short dry snap with its body near 300 Hz, the slide going back and home behind it (55 and 90 ms), next to no tail
  shotPistol: (k) => { blast(k, 0.3, 0.008); burst(k, 0, 0.07, 'bandpass', 1900, 700, 0.9, 0.9); tone(k, 0, 0.06, 'triangle', 330, 150, 0.5, 0.002); ticks(k, 0.056, [0, 1, 0.034, 0.7], 0.009, 'bandpass', 3200, 3, 0.2); hit(k, 0.02, 0.11, 'lowpass', 900, 300, 0.09, 0.7, 0.008); },
  // submachine gun: lighter and brighter, no boom at all, and the bolt clacking home inside the same tenth of a second (it fires twelve times a second)
  shotSmg: (k) => { blast(k, 0.26, 0.006, 6500); burst(k, 0, 0.04, 'bandpass', 3400, 1500, 0.8, 0.8); tone(k, 0, 0.03, 'square', 420, 230, 0.14, 0.001); ticks(k, 0.022, [0, 1, 0.02, 0.7], 0.007, 'bandpass', 3800, 3.5, 0.35); modes(k, 0.022, [2300, 3650], 0.008, 0.12, [0, 1, 0.02, 0.7]); },
  // rifle: a hard bark, most of it between 500 Hz and 1.2 kHz, over a short boom, then the street answering for a fifth of a second
  shotRifle: (k) => { blast(k, 0.42, 0.014); burst(k, 0, 0.2, 'lowpass', 3600, 260, 0.9); burst(k, 0, 0.1, 'bandpass', 1100, 520, 0.7, 1.1); tone(k, 0, 0.2, 'sine', 170, 70, 0.5, 0.003); hit(k, 0.035, 0.3, 'lowpass', 1000, 200, 0.2, 0.7, 0.015); hit(k, 0.11, 0.2, 'bandpass', 560, 330, 0.12, 1.5, 0.02); },
  // sniper rifle: the biggest, and built the other way round from the rifle so the two cannot be confused: a thin crack right at the top,
  // nothing in the middle where the rifle barks, then a boom under 100 Hz that rolls on twice as long
  shotSniper: (k) => { blast(k, 0.5, 0.01, 7500); hit(k, 0, 0.02, 'highpass', 6500, 4200, 0.5, 0.7, 0.0004); burst(k, 0, 0.5, 'lowpass', 700, 60, 1.5); tone(k, 0, 0.5, 'sine', 92, 34, 1, 0.004); hit(k, 0.04, 0.8, 'lowpass', 420, 90, 0.3, 0.7, 0.02); hit(k, 0.2, 0.55, 'lowpass', 300, 70, 0.2, 0.7, 0.06); },
  shotRocket: (k) => { burst(k, 0, 0.9, 'bandpass', 500, 2600, 0.8, 0.7); tone(k, 0, 0.4, 'sawtooth', 90, 50, 0.4); hit(k, 0, 0.05, 'lowpass', 900, 200, 0.5); },
  explosion: (k) => { burst(k, 0, 1.4, 'lowpass', 1800, 60, 1.2); tone(k, 0, 1.0, 'sine', 90, 28, 1.1); burst(k, 0, 0.25, 'highpass', 2000, 6000, 0.3); ticks(k, 0.25, scatter(k, 10, 0, 0.9, 0.3, 1, 0.7), 0.05, 'bandpass', 1300, 1.4, 0.12); },
  // k.rate = size of the building (sqrt(area) + height), as version 1 took it
  destruction: (k) => {
    const d = 1.8 + clamp(k.rate * 0.02, 0, 2.5); burst(k, 0, d, 'lowpass', 900, 50, 1.2); tone(k, 0, d, 'sine', 55, 24, 0.9);
    for (let i = 0; i < 9; i++) burst(k, 0.1 + k.rnd() * d, 0.12 + k.rnd() * 0.2, 'bandpass', 500 + k.rnd() * 2500, 200, 0.5, 2); // cracks + falling rubble
  },
  // The next four keep the shapes of version 1 (same bands, sweeps and timing) at a level that can be heard next to gunfire: they were 20 to 30 dB under it.
  // bullet into masonry: the smack, the wall's dull knock, chips falling
  impact: (k) => { hit(k, 0, 0.05, 'bandpass', 3000, 900, 0.9, 2, 0.001); tone(k, 0, 0.03, 'sine', 320, 140, 0.5, 0.001); ticks(k, 0.02, scatter(k, 4, 0, 0.1, 0.2, 0.7, 0.8), 0.008, 'highpass', 4000, 1, 0.3); },
  blade: (k) => { whoosh(k, 0, 0.18, 'bandpass', 900, 5200, 4200, 0.5, 3, 0.6); whoosh(k, 0.02, 0.14, 'bandpass', 350, 900, 500, 0.15, 1.2, 0.5); },
  bladeHit: (k) => { RECIPES.blade(k); hit(k, 0.08, 0.08, 'lowpass', 1500, 300, 0.8, 0.8, 0.002); tone(k, 0.08, 0.07, 'sine', 150, 70, 0.5, 0.003); },
  // magazine out, magazine home with the catch ringing
  reload: (k) => { hit(k, 0, 0.03, 'bandpass', 2400, 1800, 0.6, 4, 0.001); hit(k, 0.22, 0.04, 'bandpass', 1500, 1100, 0.75, 4, 0.001); tone(k, 0.22, 0.04, 'sine', 210, 120, 0.3, 0.002); modes(k, 0.222, [1900, 3150], 0.015, 0.25); },
  // spinning blade: one "whp" per half turn, with a thin edge whistle
  knifeThrow: (k) => { whoosh(k, 0, 0.34, 'bandpass', 2200, 4600, 3000, 0.4, 5, 0.35, am(k, 0, 0.34, 'sine', 31, 26, 0.9)); whoosh(k, 0, 0.3, 'bandpass', 700, 1300, 800, 0.16, 1.5, 0.3); sing(k, 0, 0.3, 'sine', 5200, 5600, 0.03, 0.3); },
  knifeStickBody: (k) => { tone(k, 0, 0.07, 'sine', 170, 62, 0.8, 0.002); hit(k, 0, 0.035, 'lowpass', 1800, 300, 0.5, 0.8, 0.001); hit(k, 0.01, 0.1, 'bandpass', 950, 380, 0.35, 2.5, 0.006); hit(k, 0, 0.05, 'highpass', 3500, 2500, 0.07); },
  // a thock, then the handle quivering: the modes of a bar clamped at one end, beating as it wobbles
  knifeStickWall: (k) => { hit(k, 0, 0.02, 'bandpass', 2600, 1500, 0.8, 1.5, 0.001); tone(k, 0, 0.05, 'sine', 240, 130, 0.5, 0.002); modes(k, 0.003, [186, 1165, 3260], 0.11, 0.42, undefined, am(k, 0, 0.6, 'sine', 34, 29, 0.65)); },
  // the blow lands on the gun, loose parts rattle, it leaves the hands
  weaponDrop: (k) => { hit(k, 0, 0.04, 'bandpass', 1300, 700, 0.7, 1.3, 0.001); tone(k, 0, 0.06, 'triangle', 260, 130, 0.3, 0.002); ticks(k, 0.02, [0, 1, 0.035, 0.7, 0.08, 0.45], 0.012, 'bandpass', 2400, 3, 0.4); whoosh(k, 0.03, 0.2, 'bandpass', 600, 1500, 800, 0.12, 1.2, 0.4); },
  weaponClatter: (k) => { // pistol on asphalt: steel slide and frame ring high, five bounces, a short skid
    const b = bounces(k, 5, 0.2, 0.58, 0.62); modes(k, 0, [960, 1730, 2590, 4120, 5870], 0.045, 0.5, b); ticks(k, 0, b, 0.014, 'bandpass', 2300, 1.2, 0.6);
    tone(k, 0, 0.05, 'sine', 190, 95, 0.4, 0.002); hit(k, b[8] + 0.03, 0.12, 'bandpass', 3000, 1800, 0.1, 1.5, 0.03);
  },
  weaponClatterHeavy: (k) => { // long gun: lands stock first, then barrel; lower modes, longer ring, weight in every bounce
    const b = bounces(k, 6, 0.25, 0.64, 0.66); modes(k, 0, [318, 655, 1170, 1890, 2940, 4350], 0.085, 0.55, b); ticks(k, 0, b, 0.02, 'bandpass', 1500, 1.1, 0.6);
    for (let i = 0; i < 3; i++) tone(k, b[i * 2], 0.07, 'sine', 125, 62, 0.6 * b[i * 2 + 1], 0.002);
    modes(k, b[2], [2100, 3480], 0.03, 0.2, [0, 1, b[6] - b[2], 0.6]); hit(k, b[10] + 0.04, 0.18, 'bandpass', 2200, 1200, 0.12, 1.3, 0.04);
  },
  // hand closes on the grip, the gun scrapes off the ground, the parts rattle and it seats
  weaponPickup: (k) => { hit(k, 0, 0.05, 'lowpass', 900, 250, 0.3, 0.8, 0.004); whoosh(k, 0.02, 0.18, 'bandpass', 800, 1600, 900, 0.1, 1.2); ticks(k, 0.04, [0, 1, 0.05, 0.6, 0.11, 0.9], 0.012, 'bandpass', 2100, 3.5, 0.45); modes(k, 0.15, [1420, 2380, 3900], 0.03, 0.18); },

  // ================= bodies
  // k.v = 1 on open ground. Human: heel and sole, 50 ms (a six-inch player's is a tick). From about 1.5x human a stomp fades in.
  // People sneak and listen in this game, so a step 3 m away has to be plainly there (tools/audio/render.mjs holds it over -35 dBFS):
  // that came from making the step longer and giving it a knock near 400 Hz, not from a higher peak.
  footstep: (k) => {
    if (k.v) { hit(k, 0, 0.1, 'bandpass', 3200, 1400, 0.5, 1.5); ticks(k, 0.004, scatter(k, 6, 0, 0.085, 0.3, 1, 0.6), 0.012, 'bandpass', 2600, 1.2, 0.6); hit(k, 0, 0.08, 'lowpass', 600, 180, 0.62); hit(k, 0.002, 0.07, 'bandpass', 460, 300, 0.22, 1.6, 0.002); } // stones grinding under the sole
    else { hit(k, 0, 0.11, 'lowpass', 900, 180, 0.9, 0.8, 0.002); tone(k, 0, 0.07, 'sine', 150, 70, 0.15, 0.002); hit(k, 0.002, 0.09, 'bandpass', 480, 300, 0.26, 1.6, 0.002); hit(k, 0.004, 0.06, 'bandpass', 2400, 1300, 0.17, 1.2, 0.001); } // heel, the knock of the sole on pavement, its slap
    const w = clamp(Math.log2(k.s) / 2 - 0.25, 0, 1); if (w <= 0) return;
    tone(k, 0, 0.27, 'triangle', 100, 44, 1.1 * w, 0.006); burst(k, 0, 0.23, 'lowpass', 580, 87, w);
    // The stomp itself sits under 100 Hz and goes lower with size: a laptop or a phone plays none of it. This knock stays between 250 and 520 Hz
    // whatever the size (the division undoes the kit's pitch scaling), about 10 dB under the stomp, so a giant's step is still a step on small speakers
    tone(k, 0, 0.1, 'triangle', 420 / k.p, 250 / k.p, 0.6 * w, 0.004); burst(k, 0, 0.12, 'bandpass', 520 / k.p, 300 / k.p, 0.85 * w, 1.4);
    // a building-sized foot also breaks the road. Crack and rubble are placed where laptop speakers can still play them
    if (k.s > 8) { const a = clamp(Math.log2(k.s / 8) / 4, 0, 1); burst(k, 0.01, 0.2, 'bandpass', 700 / k.p, 180 / k.p, 0.6 * a, 0.9); ticks(k, 0.03, scatter(k, 8, 0, 0.25), 0.02, 'bandpass', 1500 / k.p, 1.5, 0.25 * a); }
  },
  footstepGravel: (k) => { k.v = 1; RECIPES.footstep(k); },
  // soft body on asphalt: the weight lands, the flat slap, grit under it; hard falls land twice (limbs follow the torso)
  bodyThud: (k) => {
    const f = k.f; tone(k, 0, 0.14 + 0.1 * f, 'sine', 105 - 30 * f, 44, 0.46 + 0.46 * f, 0.004); hit(k, 0, 0.07 + 0.05 * f, 'lowpass', 900 + 900 * f, 140, 0.35 + 0.35 * f, 0.8);
    hit(k, 0.012, 0.05, 'bandpass', 2600, 1500, 0.08 + 0.14 * f, 1.2); if (f > 0.5) hit(k, 0.09, 0.09, 'lowpass', 500, 120, 0.3 * f);
    // a knock between 300 and 500 Hz, about 10 dB under the thump: the part of a fall that small speakers can play. For a giant it stays there (`up` undoes the kit's pitch scaling)
    const up = k.p < 1 ? 1 / k.p : 1; hit(k, 0.002, 0.08, 'bandpass', 480 * up, 300 * up, 0.36 + 0.3 * f, 1.8, 0.002); tone(k, 0, 0.07, 'triangle', 330 * up, 190 * up, 0.17 + 0.15 * f, 0.002);
  },
  // into a wall: sharper, with the wall's hollow knock and a trickle of dust after a hard one
  bodySlam: (k) => {
    const f = k.f; tone(k, 0, 0.16, 'sine', 130, 58, 0.45 + 0.38 * f, 0.003); hit(k, 0, 0.08, 'bandpass', 420, 260, 0.7 + 0.5 * f, 2.5, 0.002); hit(k, 0, 0.03, 'highpass', 2500, 1800, 0.1 + 0.2 * f, 0.7, 0.001);
    if (f > 0.4) ticks(k, 0.06, scatter(k, 7, 0, 0.2, 0.3, 1, 0.8), 0.02, 'bandpass', 1800, 1, 0.1 * f);
  },
  // hit by a car: the thud plus the body panel it dents (sheet steel rings low and dull) and loose trim
  bodyCarHit: (k) => {
    const f = k.f; tone(k, 0, 0.2, 'sine', 95, 42, 0.6 + 0.4 * f, 0.004); hit(k, 0, 0.09, 'lowpass', 1600, 150, 0.45 + 0.3 * f, 0.8, 0.002);
    modes(k, 0.004, [148, 236, 371, 522, 804, 1190], 0.028 + 0.022 * f, 0.4 + 0.3 * f); hit(k, 0.002, 0.07, 'bandpass', 260, 170, 0.3 + 0.3 * f, 1.6, 0.002); hit(k, 0.03, 0.06, 'bandpass', 3800, 2400, 0.1 + 0.2 * f, 2); // a car door is damped: it bonks, it does not ring
    if (f > 0.6) ticks(k, 0.05, scatter(k, 5, 0, 0.25, 0.4, 1, 0.5), 0.012, 'highpass', 5000, 1, 0.12 * f);
  },
  // the sole catches and skips over the edge, the toe stubs, two catching steps
  tripScuff: (k) => {
    hit(k, 0, 0.2, 'bandpass', 2300, 1300, 0.5, 1.2, 0.01, am(k, 0, 0.2, 'sawtooth', 46, 30, 0.85)); hit(k, 0, 0.04, 'lowpass', 600, 200, 0.5);
    hit(k, 0.24, 0.06, 'lowpass', 520, 170, 0.45); hit(k, 0.4, 0.05, 'lowpass', 600, 190, 0.3); hit(k, 0.4, 0.09, 'bandpass', 2600, 1700, 0.12, 1.2);
  },
  // body and cloth through the air, shoulder then hip on the ground, feet scuffing back under
  dodgeRoll: (k) => {
    whoosh(k, 0, 0.34, 'bandpass', 280, 950, 380, 0.45, 0.9, 0.4); whoosh(k, 0.02, 0.3, 'highpass', 3500, 5200, 3500, 0.08, 0.7, 0.4);
    hit(k, 0.14, 0.08, 'lowpass', 520, 130, 0.5); hit(k, 0.3, 0.09, 'lowpass', 420, 110, 0.42); hit(k, 0.36, 0.2, 'bandpass', 2000, 1100, 0.3, 1.1, 0.02, am(k, 0.36, 0.2, 'sawtooth', 38, 22, 0.7));
  },
  // getting up: three soft swishes of fabric
  clothRustle: (k) => {
    for (const [t, d, f, a] of [[0, 0.2, 1900, 1], [0.17, 0.2, 2600, 0.7], [0.4, 0.22, 1600, 0.9]]) { grains(k, t, d, 16, f, 0.9, 0.3 * a); grains(k, t + 0.01, d, 10, f * 2.4, 1.2, 0.12 * a, 0.004); whoosh(k, t, d, 'bandpass', f * 0.5, f * 1.2, f * 0.6, 0.07 * a, 1, 0.4); }
  },
  cough: (k) => cough1(k, 0, 0.75 + 0.42 * k.f),
  // a wheeze in, then 3 to 5 coughs, each weaker. The first lands at 0.27 s and the last at 1.3 s however many there are, so the animation can rely on the length
  coughFit: (k) => { const n = 3 + Math.floor(k.rnd() * 3), a = 0.75 + 0.42 * k.f; whoosh(k, 0, 0.24, 'bandpass', 700, 1900, 1500, 0.09, 2, 0.7); for (let i = 0; i < n; i++) cough1(k, 0.27 + (i * 1.03) / (n - 1) + (i && i < n - 1 ? (k.rnd() - 0.5) * 0.05 : 0), a * (1 - (0.45 * i) / n)); },
  // 3.0 s: pull a length off the roll (grainy rip), three wraps round the arm at 0.5 / 1.3 / 2.1 s, tear and pat down. stop() cuts it anywhere
  bandage: (k) => {
    whoosh(k, 0, 0.3, 'bandpass', 2600, 4200, 3000, 0.4, 1.2, 0.5, am(k, 0, 0.3, 'sawtooth', 70, 110, 0.7));
    for (let i = 0; i < 3; i++) { // one turn: gauze dragging over gauze (grains, tighter and higher each turn), the air it moves, the hand patting it flat
      const t = 0.5 + i * 0.8; grains(k, t, 0.55, 34, 1700 + i * 220, 0.9, 0.32, 0.009); grains(k, t + 0.03, 0.5, 22, 4300 + i * 300, 1.3, 0.14, 0.005);
      whoosh(k, t, 0.55, 'bandpass', 700, 2100 + i * 160, 900, 0.12, 1.1, 0.45); hit(k, t + 0.52, 0.05, 'lowpass', 500, 180, 0.22);
    }
    hit(k, 2.72, 0.07, 'bandpass', 3200, 2000, 0.3, 1.5); hit(k, 2.86, 0.08, 'lowpass', 420, 140, 0.4);
  },
  bloodDrip: (k) => { tone(k, 0, 0.03, 'sine', 780, 1650, 0.35, 0.002); hit(k, 0, 0.012, 'bandpass', 3200, 2200, 0.2, 2, 0.001); tone(k, 0.05, 0.02, 'sine', 1300, 2100, 0.12, 0.002); },

  // ================= food, drink, smoking
  // tab lever clicks, the lid pops, pressure leaves ("tss"), the tab folds back, fizz
  canOpen: (k) => {
    ticks(k, 0, [0, 1, 0.014, 0.5], 0.006, 'bandpass', 3400, 3, 0.7); modes(k, 0, [2950, 4630, 6900], 0.02, 0.2); hit(k, 0.012, 0.19, 'highpass', 5200, 3800, 0.55, 0.7, 0.003);
    hit(k, 0.02, 0.07, 'bandpass', 1900, 1200, 0.25, 1.5, 0.004); ticks(k, 0.13, [0, 0.6], 0.008, 'bandpass', 2600, 4, 0.4); ticks(k, 0.16, scatter(k, 26, 0, 0.3, 0.2, 1, 0.8), 0.004, 'highpass', 6500, 1, 0.16);
  },
  // one swallow: a soft click, then the throat closing = a low tone sliding down, and the small release after
  gulp: (k) => {
    hit(k, 0, 0.018, 'bandpass', 1400, 900, 0.25, 2, 0.002); tone(k, 0.015, 0.11, 'sine', 340, 115, 0.8, 0.012); tone(k, 0.015, 0.09, 'triangle', 680, 230, 0.12, 0.012);
    hit(k, 0.02, 0.1, 'bandpass', 480, 220, 0.3, 3, 0.015); tone(k, 0.17, 0.06, 'sine', 150, 210, 0.3, 0.015);
  },
  // an irregular low buzz (jittering 70 to 95 Hz) through an open mouth, sagging at the end
  burp: (k) => {
    const d = 0.42, mouth = bank(k, [480, 5, 1, 1050, 6, 0.6, 2300, 5, 0.2]), o = osc(k, 0, d, 'sawtooth', 96, 66);
    vib(k, o.frequency, 0, d, 'triangle', 27, 17, 9); vib(k, o.frequency, 0, d, 'sine', 6.3, 4, 6); o.connect(am(k, 0, d, 'square', 43, 31, 0.45, to(swell(k, 0, d, 0.8, 0.22), mouth))); ch(noise(k, 0, d), swell(k, 0, d, 1.3, 0.25), mouth);
  },
  canThrow: (k) => { whoosh(k, 0, 0.28, 'bandpass', 500, 1500, 650, 0.45, 1.6, 0.45, am(k, 0, 0.28, 'sine', 24, 18, 0.4)); modes(k, 0, [2300, 3900], 0.06, 0.04); },
  canHit: (k) => { modes(k, 0, CAN, 0.035, 0.5); hit(k, 0, 0.03, 'bandpass', 2400, 1200, 0.5, 1.2, 0.001); tone(k, 0, 0.05, 'sine', 210, 120, 0.3, 0.002); },
  // six bounces closing up, then it rolls: a rattle that slows down as the can does
  canClatter: (k) => {
    const b = bounces(k, 6, 0.19, 0.62, 0.7), t = b[10] + 0.05; modes(k, 0, CAN, 0.03, 0.45, b); ticks(k, 0, b, 0.012, 'bandpass', 3000, 1.5, 0.5);
    ch(noise(k, t, 0.75), bq(k, 'bandpass', 2600, 4), am(k, t, 0.75, 'triangle', 15, 6, 0.9, to(perc(k, t, 0.75, 1.6, 0.05), k.out))); modes(k, t, [1180, 3350], 0.02, 0.12, [0, 1, 0.07, 0.8, 0.15, 0.7, 0.25, 0.5, 0.37, 0.35, 0.52, 0.2]);
  },
  // flint wheel (a very fast ratchet), the spark, the flame catching with a soft "fwup"
  lighterFlick: (k) => { hit(k, 0, 0.07, 'highpass', 3800, 2600, 0.55, 0.8, 0.004, am(k, 0, 0.07, 'sawtooth', 210, 150, 0.9)); modes(k, 0, [4100, 6350], 0.012, 0.1); ticks(k, 0.06, [0, 1, 0.012, 0.4], 0.004, 'highpass', 6000, 1, 0.5); whoosh(k, 0.075, 0.17, 'lowpass', 300, 800, 350, 0.1, 0.7, 0.25); },
  // breath in through the filter, and the ember crackling: paper and leaf, sparse and irregular
  cigDrag: (k) => { whoosh(k, 0, 1.1, 'bandpass', 1800, 2900, 2200, 0.1, 1.2, 0.6); ticks(k, 0.05, scatter(k, 34, 0, 0.95, 0.2, 1), 0.005, 'highpass', 3200, 0.8, 0.4); ticks(k, 0.1, scatter(k, 9, 0, 0.9, 0.5, 1), 0.012, 'bandpass', 1500, 2, 0.3); },
  // out through pursed lips: breath shaped by a small mouth opening (resonances near 500, 1500, 2900 Hz), unsteady, the lips closing the top end as it runs out
  cigExhale: (k) => {
    const lips = bq(k, 'lowpass', 6000, 0.7); lips.frequency.setValueAtTime(6000 * k.p, k.t); lips.frequency.exponentialRampToValueAtTime(1100 * k.p, k.t + 1.0 * k.d); lips.connect(k.out);
    noise(k, 0, 1.0).connect(am(k, 0, 1.0, 'triangle', 11, 5, 0.3, to(swell(k, 0, 1.0, 1.5, 0.18), bank(k, [520, 2, 0.5, 1500, 3, 1, 2900, 3.5, 0.6, 5200, 2, 0.2], lips))));
  },

  // ================= shops, loot, deployables
  // notes riffled between fingers, one coin settling
  cashPickup: (k) => { whoosh(k, 0, 0.09, 'highpass', 3000, 5000, 3800, 0.3, 0.8, 0.3); whoosh(k, 0.08, 0.1, 'highpass', 3500, 5500, 4000, 0.22, 0.8, 0.3); modes(k, 0.15, [3140, 4710, 6850, 9200], 0.05, 0.3, [0, 1, 0.045, 0.6, 0.07, 0.35]); },
  // the till: key and mechanism, its bell, the drawer rolling out to its stop
  purchaseOk: (k) => {
    ticks(k, 0, [0, 1, 0.03, 0.6], 0.012, 'bandpass', 1900, 3, 0.6); modes(k, 0.045, [2217, 3340, 5410, 7630, 9150], 0.2, 0.4);
    whoosh(k, 0.08, 0.14, 'bandpass', 500, 900, 400, 0.15, 1.2); hit(k, 0.21, 0.1, 'lowpass', 600, 120, 0.4); ticks(k, 0.215, scatter(k, 4, 0, 0.06, 0.3, 0.8), 0.006, 'highpass', 4000, 1, 0.12);
  },
  // two dull knocks on a dead buzzer
  purchaseDenied: (k) => { const s = soft(k, 700); for (const t of [0, 0.15]) { tone(k, t, 0.11, 'square', t ? 139 : 156, t ? 131 : 147, 0.3, 0.004, s); hit(k, t, 0.03, 'bandpass', 700, 400, 0.4, 2, 0.002); } },
  // small brass bell on a spring: the clapper strikes three times as the door swings, two close partials make it shimmer
  shopBell: (k) => { const h = [0, 1, 0.17, 0.55, 0.3, 0.35, 0.52, 0.2]; modes(k, 0, [1560, 1571, 1872, 2340, 3120, 4056, 5150], 0.34, 0.3, h); ticks(k, 0, h, 0.004, 'bandpass', 4200, 2, 0.25); },
  crateLatch: (k) => { ticks(k, 0, [0, 1, 0.07, 0.8], 0.015, 'bandpass', 1700, 3, 0.7); modes(k, 0.07, [2480, 3910, 6100], 0.035, 0.25); tone(k, 0.07, 0.05, 'sine', 190, 110, 0.3, 0.002); },
  // latch, then the hinge: stick-slip, a slow rising buzz through the resonances of the wooden lid, and the lid meeting its stop
  crateOpen: (k) => {
    RECIPES.crateLatch(k); const box = bank(k, [540, 9, 1.4, 1320, 12, 1, 2450, 10, 0.5]), o = osc(k, 0.16, 0.6, 'sawtooth', 58, 104); vib(k, o.frequency, 0.16, 0.6, 'triangle', 11, 17, 14);
    o.connect(am(k, 0.16, 0.6, 'square', 19, 31, 0.5, to(swell(k, 0.16, 0.6, 0.5, 0.5), box))); tone(k, 0.78, 0.09, 'sine', 150, 80, 0.5, 0.003); hit(k, 0.78, 0.05, 'bandpass', 800, 400, 0.4, 2, 0.002);
  },
  // spring-loaded plunger fires, pressure hisses out, the body swells
  growthShot: (k) => {
    ticks(k, 0, [0, 1], 0.01, 'bandpass', 2600, 3, 0.7); tone(k, 0, 0.03, 'sine', 300, 180, 0.3, 0.002); hit(k, 0.012, 0.3, 'highpass', 6500, 3200, 0.5, 0.7, 0.004); hit(k, 0.012, 0.2, 'bandpass', 2400, 1200, 0.2, 1.5, 0.004);
    whoosh(k, 0.1, 0.58, 'bandpass', 220, 700, 520, 0.3, 2, 0.75); sing(k, 0.1, 0.58, 'sawtooth', 82, 196, 0.2, 0.75, soft(k, 900));
  },
  // deflating: air escaping through a flap that flutters slower and slower as the pressure goes
  growthWearOff: (k) => { whoosh(k, 0, 0.95, 'bandpass', 2100, 1300, 280, 0.45, 1.4, 0.12, am(k, 0, 0.95, 'sawtooth', 34, 11, 0.8)); tone(k, 0, 0.9, 'sine', 330, 72, 0.3, 0.03); },
  // glassy partials stacking up in fifths, air, and a soft lock when it seals
  overshieldGain: (k) => { [659, 988, 1480, 2217].forEach((f, i) => sing(k, i * 0.07, 0.52 - i * 0.07, 'sine', f, f * 1.012, 0.16, 0.6)); whoosh(k, 0, 0.5, 'highpass', 3000, 7000, 5000, 0.1, 0.7, 0.7); tone(k, 0.48, 0.12, 'sine', 196, 110, 0.4, 0.004); modes(k, 0.48, [2960, 4440], 0.07, 0.15); },
  // crack, shards ringing at scattered pitches, the low drop as it is gone
  overshieldBreak: (k) => {
    hit(k, 0, 0.03, 'highpass', 3000, 6000, 0.7, 0.7, 0.001); tone(k, 0, 0.12, 'sine', 150, 55, 0.6, 0.003); tone(k, 0, 0.3, 'sine', 1480, 520, 0.12, 0.004);
    for (let i = 0; i < 7; i++) modes(k, k.rnd() * 0.13, [2100 + k.rnd() * 5200], 0.03 + k.rnd() * 0.05, 0.16); ticks(k, 0.02, scatter(k, 14, 0, 0.3, 0.3, 1, 0.9), 0.006, 'highpass', 6000, 1, 0.12);
  },
  // latches pop, gas rushes in and the pitch rises as it fills, panels lock out faster and faster, it drops onto its wheels
  deploy: (k) => {
    ticks(k, 0, [0, 1, 0.05, 0.7], 0.014, 'bandpass', 1500, 3, 0.7); whoosh(k, 0.08, 0.85, 'bandpass', 240, 1300, 900, 0.5, 1.6, 0.8); whoosh(k, 0.08, 0.85, 'highpass', 5000, 7000, 5000, 0.1, 0.7, 0.5); sing(k, 0.08, 0.85, 'triangle', 70, 210, 0.2, 0.85);
    const h = [0, 0.6, 0.17, 0.75, 0.3, 0.9, 0.39, 1]; ticks(k, 0.5, h, 0.02, 'bandpass', 900, 2.5, 0.6); modes(k, 0.5, [410, 730, 1260, 1980], 0.05, 0.25, h);
    tone(k, 0.98, 0.22, 'sine', 88, 40, 0.9, 0.004); hit(k, 0.98, 0.1, 'lowpass', 700, 120, 0.5); modes(k, 1.02, [262, 431], 0.1, 0.12);
  },
  deployDenied: (k) => { hit(k, 0, 0.05, 'bandpass', 600, 300, 0.6, 2, 0.002); tone(k, 0, 0.09, 'sine', 140, 90, 0.5, 0.003); hit(k, 0.13, 0.05, 'bandpass', 480, 260, 0.5, 2, 0.002); tone(k, 0.13, 0.13, 'square', 98, 92, 0.3, 0.004, soft(k, 600)); },
  // the can's fizz turning into a rush, a kick at the top
  sprintBoostStart: (k) => { whoosh(k, 0, 0.42, 'bandpass', 500, 3800, 2600, 0.4, 1.4, 0.7); sing(k, 0, 0.4, 'sawtooth', 174, 523, 0.16, 0.75, soft(k, 1800)); ticks(k, 0.05, scatter(k, 20, 0, 0.36), 0.004, 'highpass', 7000, 1, 0.2); tone(k, 0.36, 0.14, 'triangle', 1046, 1568, 0.2, 0.004); },
  sprintBoostEnd: (k) => { whoosh(k, 0, 0.38, 'bandpass', 2600, 1400, 400, 0.3, 1.3, 0.15); tone(k, 0, 0.32, 'triangle', 520, 150, 0.18, 0.02); hit(k, 0.3, 0.08, 'lowpass', 300, 90, 0.3); },

  // ================= vehicles
  door: (k) => { burst(k, 0, 0.12, 'lowpass', 500, 90, 1); tone(k, 0, 0.1, 'sine', 110, 60, 0.5); modes(k, 0.004, [310, 520], 0.02, 0.12); },
  ignitionOn: (k) => { for (let i = 0; i < 4; i++) { tone(k, i * 0.1, 0.09, 'sawtooth', 70 + i * 6, 95 + i * 6, 0.5); hit(k, i * 0.1, 0.06, 'bandpass', 900, 600, 0.1, 1.5); } tone(k, 0.42, 0.35, 'sawtooth', 60, 110, 0.6); },
  // the engine runs down: the last firings further and further apart shaking the body, the clunk as it stops, two ticks from the hot exhaust
  ignitionOff: (k) => {
    osc(k, 0, 0.42, 'sawtooth', 84, 26).connect(am(k, 0, 0.42, 'square', 15, 4.5, 0.85, to(perc(k, 0, 0.42, 0.55, 0.01, 0.35), soft(k, 520))));
    hit(k, 0, 0.4, 'bandpass', 900, 420, 0.09, 1.2, 0.02); hit(k, 0.4, 0.07, 'lowpass', 420, 110, 0.4, 0.8, 0.003); modes(k, 0.405, [212, 338, 587], 0.035, 0.12); ticks(k, 0.56, [0, 1, 0.13, 0.6], 0.006, 'bandpass', 3600, 4, 0.12);
  },
  // wheel into a pothole or over a kerb: the tyre thump, the spring and its bush, loose trim
  suspThump: (k) => { const f = k.f; tone(k, 0, 0.12 + 0.06 * f, 'sine', 78, 40, 0.5 + 0.5 * f, 0.004); hit(k, 0, 0.06, 'lowpass', 500 + 500 * f, 110, 0.4 + 0.3 * f); modes(k, 0.01, [310, 540, 1220], 0.04, 0.1 + 0.15 * f); hit(k, 0.02, 0.05, 'bandpass', 2600, 1600, 0.06 + 0.12 * f, 2); },
  // the hit, panels folding in bursts, the shell ringing, glass above half energy, bits settling
  crashCrunch: (k) => {
    const f = k.f; tone(k, 0, 0.3, 'sine', 90, 36, 0.6 + 0.4 * f, 0.003); hit(k, 0, 0.35 + 0.3 * f, 'lowpass', 2200, 90, 0.7, 0.8, 0.002);
    ticks(k, 0.01, scatter(k, 10 + Math.floor(f * 10), 0, 0.3 + 0.2 * f, 0.3, 1, 0.5), 0.03, 'bandpass', 1300, 1.5, 0.5); modes(k, 0.005, [142, 229, 366, 548, 871, 1310, 2050], 0.06 + 0.05 * f, 0.45);
    if (f > 0.45) { for (let i = 0; i < 6; i++) modes(k, 0.05 + k.rnd() * 0.4, [3800 + k.rnd() * 5200], 0.04, 0.12 * f); ticks(k, 0.06, scatter(k, 16, 0, 0.5, 0.2, 1, 0.8), 0.005, 'highpass', 6500, 1, 0.14 * f); }
    hit(k, 0.4 + 0.2 * f, 0.25, 'bandpass', 1500, 500, 0.08, 1, 0.05);
  },
  // the pawl over seven teeth, slowing and tightening, then the lever seats
  handbrake: (k) => { const h = [0, 0.5, 0.03, 0.55, 0.058, 0.6, 0.09, 0.7, 0.126, 0.8, 0.168, 0.9, 0.22, 1]; ticks(k, 0, h, 0.012, 'bandpass', 2300, 5, 0.6); modes(k, 0, [1850, 3120], 0.012, 0.2, h); tone(k, 0.225, 0.06, 'sine', 170, 90, 0.4, 0.003); },
  // two reed discs a major third apart through the horn's flare
  horn: (k) => { const bell = bank(k, [900, 1.5, 0.6, 2100, 2, 1, 3400, 3, 0.5]); for (const f of [392, 494]) ch(osc(k, 0, 0.42, 'sawtooth', f), hold(k, 0, 0.42, 0.3, 0.012, 0.04), bell); },
  // three blade strikes closing up, the airframe hitting and folding, the turbine running down, bits raining
  heliCrash: (k) => {
    for (const t of [0, 0.11, 0.2]) { hit(k, t, 0.08, 'bandpass', 1400, 500, 0.7, 1.2, 0.001); modes(k, t, [520, 1130, 2270], 0.05, 0.3); }
    tone(k, 0.28, 0.7, 'sine', 70, 28, 1, 0.004); hit(k, 0.28, 1.2, 'lowpass', 2400, 60, 0.9, 0.8); modes(k, 0.285, [118, 197, 322, 505, 760, 1240], 0.25, 0.5);
    ticks(k, 0.3, scatter(k, 18, 0, 0.8, 0.3, 1, 0.6), 0.04, 'bandpass', 1100, 1.4, 0.5); tone(k, 0.28, 1.4, 'sine', 3200, 400, 0.1, 0.02); ticks(k, 0.6, scatter(k, 14, 0, 1.2, 0.2, 1, 0.8), 0.008, 'highpass', 4500, 1, 0.12);
  },

  // ================= interface and own-body cues
  // a small switch: the snap, the knock of its housing, a trace of air
  uiClick: (k) => { hit(k, 0, 0.02, 'bandpass', 2300, 1500, 0.5, 4, 0.0008); tone(k, 0, 0.022, 'sine', 950, 620, 0.25, 0.001); hit(k, 0.004, 0.02, 'highpass', 5200, 4000, 0.12, 0.7, 0.001); },
  // the hammer falls on an empty chamber: sear, then hammer, dry, with the slide ringing for a moment. Two parts and metal, so it is not taken for a menu click
  uiEmpty: (k) => { ticks(k, 0, [0, 0.55, 0.017, 1], 0.009, 'bandpass', 2600, 3, 0.7); tone(k, 0.017, 0.03, 'sine', 430, 260, 0.25, 0.001); modes(k, 0.018, [3120, 4780, 7150], 0.022, 0.14); },
  // The cues below keep the notes and timing of version 1 (players know them); each gains an overtone, an onset or some air so it is not a bare beep.
  pickup: (k) => { [660, 990].forEach((f, i) => { const t = i * 0.08, d = 0.08 + i * 0.04; tone(k, t, d, 'triangle', f, f, 0.4); tone(k, t, d * 0.6, 'sine', f * 2, f * 2, 0.1, 0.002); tone(k, t, d * 0.4, 'sine', f * 3.01, f * 3.01, 0.05, 0.002); }); hit(k, 0, 0.012, 'bandpass', 3200, 2400, 0.12, 2, 0.001); },
  heal: (k) => { [440, 554, 659, 880].forEach((f, i) => { tone(k, i * 0.07, 0.12, 'sine', f, f, 0.3); tone(k, i * 0.07, 0.14, 'sine', f * 1.006, f * 1.006, 0.12); tone(k, i * 0.07, 0.07, 'triangle', f * 2, f * 2, 0.06, 0.003); }); whoosh(k, 0, 0.36, 'bandpass', 1500, 4200, 5200, 0.06, 1.2, 0.7); },
  hitmarker: (k) => { tone(k, 0, 0.04, 'square', 1400, 1100, 0.2); hit(k, 0, 0.012, 'highpass', 5000, 3500, 0.18, 0.7, 0.0005); tone(k, 0, 0.03, 'sine', 520, 300, 0.15, 0.001); },
  hurt: (k) => { tone(k, 0, 0.16, 'sawtooth', 220, 90, 0.45); hit(k, 0, 0.06, 'lowpass', 700, 160, 0.3, 0.8, 0.002); tone(k, 0, 0.09, 'sine', 110, 55, 0.3, 0.003); },
  // doubling in height: the old rising pair, plus air rushing in as the body swells and the new weight landing
  grow: (k) => {
    tone(k, 0, 0.7, 'sawtooth', 110, 660, 0.4); tone(k, 0, 0.7, 'square', 220, 1320, 0.15); tone(k, 0.7, 0.3, 'sine', 660, 880, 0.4);
    whoosh(k, 0, 0.72, 'bandpass', 240, 2600, 1400, 0.2, 1.1, 0.92); tone(k, 0.7, 0.26, 'sine', 98, 49, 0.45, 0.004); tone(k, 0.7, 0.3, 'sine', 1320, 1760, 0.08);
  },
  death: (k) => { tone(k, 0, 0.5, 'triangle', 500, 120, 0.5); tone(k, 0.12, 0.5, 'triangle', 380, 90, 0.4); whoosh(k, 0, 0.6, 'lowpass', 2200, 800, 140, 0.12, 0.7, 0.08); tone(k, 0, 0.14, 'sine', 120, 48, 0.4, 0.004); },
  victory: (k) => [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => { const t = i * 0.16; tone(k, t, 0.25, 'triangle', f, f, 0.45); tone(k, t, 0.2, 'sine', f / 2, f / 2, 0.14); tone(k, t, 0.1, 'sine', f * 2.005, f * 2.005, 0.08, 0.003); hit(k, t, 0.015, 'bandpass', 2600, 1900, 0.06, 2, 0.001); }),
  // "you are lit": a hard tick and three notes, down a tritone and back up with the last one bending sharp. Three onsets and an interval no
  // other cue uses (pickup is two notes rising a fifth). Narrow and tonal between 1.4 and 2.3 kHz, where gunfire (broadband noise) masks least
  exposureSting: (k) => {
    ticks(k, 0, [0, 1], 0.006, 'highpass', 5000, 1, 0.5); tone(k, 0, 0.05, 'sine', 1046, 1046, 0.15, 0.002);
    for (const [t, d, f0, f1, a] of [[0, 0.05, 2093, 2093, 0.4], [0.06, 0.05, 1480, 1480, 0.4], [0.12, 0.16, 2093, 2217, 0.45]]) { tone(k, t, d, 'triangle', f0, f1, a, 0.002); tone(k, t, d * 0.8, 'sine', f0 * 2, f1 * 2, 0.1, 0.002); }
  },
  // the replay starts: air and a tone pulled backwards with a film-gate flutter, then the shutter slams
  killcamIn: (k) => {
    whoosh(k, 0, 0.5, 'bandpass', 300, 2400, 3800, 0.4, 1.5, 0.92, am(k, 0, 0.5, 'square', 24, 24, 0.5)); sing(k, 0, 0.5, 'sawtooth', 55, 220, 0.22, 0.95, soft(k, 1400));
    tone(k, 0.5, 0.3, 'sine', 82, 36, 0.9, 0.003); tone(k, 0.5, 0.2, 'triangle', 164, 72, 0.3, 0.003); hit(k, 0.5, 0.04, 'bandpass', 2200, 900, 0.5, 1, 0.001);
  },
  // and ends: the tone runs down like a motor losing power, air falls away, a soft stop
  killcamOut: (k) => { tone(k, 0, 0.45, 'sawtooth', 330, 41, 0.3, 0.01, soft(k, 1200)); whoosh(k, 0, 0.45, 'bandpass', 3200, 1200, 200, 0.35, 1.2, 0.1); hit(k, 0.42, 0.12, 'lowpass', 300, 60, 0.6); tone(k, 0.42, 0.1, 'sine', 110, 50, 0.4, 0.004); },
  // one lub-dub; k.rate = bpm sets the gap between the two. Nearly all of it is under 150 Hz, so each beat also carries a soft knock between
  // 200 and 400 Hz, about 10 dB under the thump: that is all a laptop or a phone will play of it
  heartbeat: (k) => {
    const g = clamp(21 / Math.max(30, k.rate), 0.11, 0.3); tone(k, 0, 0.1, 'sine', 68, 38, 0.8, 0.006); tone(k, 0, 0.07, 'triangle', 136, 80, 0.28, 0.006); hit(k, 0, 0.05, 'lowpass', 160, 60, 0.3, 0.8, 0.004);
    tone(k, g, 0.08, 'sine', 84, 46, 0.55, 0.005); tone(k, g, 0.05, 'triangle', 168, 100, 0.16, 0.005);
    tone(k, 0, 0.05, 'sine', 330, 190, 0.3, 0.004); hit(k, 0, 0.045, 'bandpass', 420, 280, 0.32, 2, 0.003); tone(k, g, 0.04, 'sine', 390, 230, 0.2, 0.004);
  },
};
