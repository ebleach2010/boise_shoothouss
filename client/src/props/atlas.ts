/**
 * One 1024x1024 canvas holding every printed surface in the prop kit: bottle and can labels, packaging, the shop
 * screens and the lit menu boards. Drawn in code at first use. Every name, product and price on it is invented and
 * deliberately generic (LAGER, RYE, ENERGY, CHIPS, SMOKES): nothing here refers to a real brand.
 * "label" parts sample it as albedo, "screen" parts sample it as their emissive map, so both cost one texture.
 */
import * as THREE from 'three';
import { FONT, UVRect, canvas2d, canvasTexture, setAtlasProvider, shareTex } from './kit';

const S = 1024;
// name: x, y, w, h in pixels (y down, as drawn)
const RECTS = {
  energy: [0, 0, 256, 256], chips: [256, 0, 192, 256], rye: [448, 0, 256, 192], burger: [704, 0, 192, 192], smokes: [896, 0, 128, 192],
  lager: [0, 256, 256, 128], note: [256, 256, 256, 128], ammo: [512, 256, 192, 96], open: [704, 256, 192, 96], h24: [896, 256, 128, 128],
  register: [0, 384, 192, 128], pump: [192, 384, 128, 128], reader: [320, 384, 96, 128], kiosk: [416, 384, 256, 96],
  fridge: [0, 512, 384, 96], menu: [384, 512, 256, 192], foodmenu: [640, 512, 256, 192],
  cereal: [0, 640, 96, 128], soup: [96, 640, 96, 128], tea: [192, 640, 96, 128], hotfood: [288, 640, 96, 64],
} as const;
export type AtlasRect = keyof typeof RECTS;
/** UV rectangle of a named label, inset two pixels so neighbours never bleed in through the mip chain. */
export function atlasUV(name: AtlasRect): UVRect { const [x, y, w, h] = RECTS[name], p = 2; return [(x + p) / S, 1 - (y + h - p) / S, (x + w - p) / S, 1 - (y + p) / S]; }

type G = CanvasRenderingContext2D;
const text = (g: G, s: string, x: number, y: number, px: number, fill: string, align: CanvasTextAlign = 'center', maxW?: number) => { g.font = `900 ${px}px ${FONT}`; g.textAlign = align; g.textBaseline = 'middle'; g.fillStyle = fill; g.fillText(s, x, y, maxW); };
const rr = (g: G, x: number, y: number, w: number, h: number, r: number) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
const poly = (g: G, p: number[], fill: string) => { g.beginPath(); for (let i = 0; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.closePath(); g.fillStyle = fill; g.fill(); };
const row = (g: G, a: string, b: string, y: number, w: number, px: number, ca: string, cb: string) => { text(g, a, 16, y, px, ca, 'left', w - 96); text(g, b, w - 14, y, px, cb, 'right'); };

const DRAW: Record<AtlasRect, (g: G, w: number, h: number) => void> = {
  energy(g, w, h) {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#0d1a44'); gr.addColorStop(1, '#03060f'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = '#18d8ff'; for (let i = -2; i < 8; i++) poly(g, [i * 48, h, i * 48 + 14, h, i * 48 + 110, 0, i * 48 + 96, 0], 'rgba(24,216,255,0.22)');
    poly(g, [138, 22, 92, 128, 122, 128, 100, 232, 170, 108, 136, 108, 164, 22], '#ffe14a');
    g.save(); g.translate(46, h / 2); g.rotate(-Math.PI / 2); text(g, 'ENERGY', 0, 0, 44, '#ffffff'); g.restore();
    g.save(); g.translate(214, h / 2); g.rotate(-Math.PI / 2); text(g, 'ENERGY', 0, 0, 44, '#18d8ff'); g.restore();
  },
  chips(g, w, h) {
    g.fillStyle = '#1f7a3a'; g.fillRect(0, 0, w, h); g.fillStyle = '#14522a'; g.fillRect(0, 150, w, 70);
    for (const [x, y, r] of [[58, 96, 0.4], [124, 112, -0.5], [92, 62, 1.1]]) { g.save(); g.translate(x, y); g.rotate(r); g.beginPath(); g.ellipse(0, 0, 36, 23, 0, 0, 7); g.fillStyle = '#f2c84a'; g.fill(); g.strokeStyle = '#c8962a'; g.lineWidth = 3; g.stroke(); g.restore(); }
    text(g, 'CHIPS', w / 2, 186, 50, '#ffe14a'); text(g, 'SALTED', w / 2, 234, 20, '#d8f0c0');
  },
  rye(g, w, h) {
    g.fillStyle = '#efe4c8'; g.fillRect(0, 0, w, h); g.strokeStyle = '#5a1e14'; g.lineWidth = 6; g.strokeRect(9, 9, w - 18, h - 18); g.fillStyle = '#5a1e14'; g.fillRect(9, 124, w - 18, 34);
    text(g, 'RYE', w / 2, 72, 88, '#5a1e14'); text(g, '90 PROOF', w / 2, 142, 22, '#efe4c8');
  },
  burger(g, w, h) {
    g.fillStyle = '#e8b040'; g.fillRect(0, 0, w, h); g.fillStyle = '#c0281c'; g.beginPath(); g.arc(w / 2, 78, 62, 0, 7); g.fill();
    g.fillStyle = '#ffe9b0'; g.beginPath(); g.ellipse(w / 2, 62, 44, 24, 0, Math.PI, 0); g.fill(); rr(g, w / 2 - 46, 70, 92, 12, 6); g.fillStyle = '#5a2c12'; g.fill(); rr(g, w / 2 - 44, 88, 88, 14, 7); g.fillStyle = '#ffe9b0'; g.fill();
    text(g, 'BURGER', w / 2, 164, 38, '#6a1a0c');
  },
  smokes(g, w, h) {
    g.fillStyle = '#eeeae0'; g.fillRect(0, 0, w, h); g.fillStyle = '#1c2c5a'; g.fillRect(0, 62, w, 58); g.fillStyle = '#c8a040'; g.fillRect(0, 56, w, 5); g.fillRect(0, 121, w, 5);
    text(g, 'SMOKES', w / 2, 92, 24, '#ffffff'); g.beginPath(); g.arc(w / 2, 30, 19, 0, 7); g.fillStyle = '#c8a040'; g.fill(); text(g, '20', w / 2, 31, 20, '#1c2c5a');
    g.fillStyle = '#d8d6ce'; g.fillRect(10, 142, w - 20, 40); g.fillStyle = '#8a8880'; for (let i = 0; i < 3; i++) g.fillRect(18, 150 + i * 10, w - 36, 4);
  },
  lager(g, w, h) {
    g.fillStyle = '#f0e2bc'; g.fillRect(0, 0, w, h); g.strokeStyle = '#1e5a30'; g.lineWidth = 8; g.strokeRect(6, 6, w - 12, h - 12); g.fillStyle = '#b8261c'; g.fillRect(0, 42, w, 46);
    text(g, 'LAGER', w / 2, 66, 35, '#fff6dc'); text(g, 'COLD', w / 2, 26, 16, '#1e5a30'); text(g, '12 OZ', w / 2, 106, 14, '#1e5a30');
  },
  note(g, w, h) {
    g.fillStyle = '#a9cf96'; g.fillRect(0, 0, w, h); g.strokeStyle = '#2f6a3a'; g.lineWidth = 10; g.strokeRect(9, 9, w - 18, h - 18); g.lineWidth = 2; g.strokeRect(22, 22, w - 44, h - 44);
    g.fillStyle = '#d6ecc6'; g.beginPath(); g.ellipse(w / 2, h / 2, 44, 36, 0, 0, 7); g.fill(); g.stroke(); text(g, '$', w / 2, h / 2 + 2, 52, '#2f6a3a');
    text(g, '20', 48, 44, 24, '#2f6a3a'); text(g, '20', w - 48, h - 42, 24, '#2f6a3a'); text(g, 'CASH', w - 54, 44, 15, '#2f6a3a'); text(g, 'CASH', 54, h - 42, 15, '#2f6a3a');
  },
  ammo(g, w, h) { g.fillStyle = '#4d5a34'; g.fillRect(0, 0, w, h); text(g, 'AMMO', w / 2, 38, 46, '#f2c230'); text(g, '200 RDS', w / 2, 76, 18, '#f2c230'); },
  open(g, w, h) { g.fillStyle = '#060404'; g.fillRect(0, 0, w, h); rr(g, 8, 8, w - 16, h - 16, 18); g.strokeStyle = '#3ad0ff'; g.lineWidth = 5; g.stroke(); text(g, 'OPEN', w / 2, h / 2 + 2, 54, '#ff5a38'); },
  h24(g, w, h) { g.fillStyle = '#04060a'; g.fillRect(0, 0, w, h); g.beginPath(); g.arc(w / 2, h / 2, 54, 0, 7); g.strokeStyle = '#ffd23c'; g.lineWidth = 6; g.stroke(); text(g, '24H', w / 2, h / 2 + 2, 42, '#3ae0ff'); },
  register(g, w, h) { g.fillStyle = '#04100a'; g.fillRect(0, 0, w, h); text(g, 'TOTAL', 14, 30, 24, '#3aff8a', 'left'); text(g, '$20.00', w - 12, 84, 46, '#b8ffd0', 'right'); g.fillStyle = '#1c6a3c'; g.fillRect(12, 50, w - 24, 3); },
  pump(g, w, h) { g.fillStyle = '#0a0e0c'; g.fillRect(0, 0, w, h); text(g, '$ 00.00', w - 10, 30, 28, '#d8ffe0', 'right'); text(g, 'GAL 0.000', w - 10, 68, 20, '#9adfae', 'right'); g.fillStyle = '#ffd23c'; g.fillRect(8, 90, w - 16, 30); text(g, 'REG 3.19', w / 2, 106, 20, '#101010'); },
  reader(g, w, h) { g.fillStyle = '#0a1018'; g.fillRect(0, 0, w, h); rr(g, 20, 22, 56, 38, 6); g.strokeStyle = '#ffffff'; g.lineWidth = 4; g.stroke(); g.fillStyle = '#ffffff'; g.fillRect(20, 32, 56, 7); text(g, 'TAP', w / 2, 94, 28, '#3ae0ff'); },
  kiosk(g, w, h) { g.fillStyle = '#ffe9a0'; g.fillRect(0, 0, w, h); text(g, 'PAY HERE', w / 2, h / 2 + 2, 44, '#201408'); },
  fridge(g, w, h) { const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#0a58c8'); gr.addColorStop(1, '#18b8e8'); g.fillStyle = gr; g.fillRect(0, 0, w, h); text(g, 'COLD DRINKS', w / 2, h / 2 + 2, 46, '#ffffff'); },
  menu(g, w, h) {
    g.fillStyle = '#0c0c0a'; g.fillRect(0, 0, w, h); text(g, 'DRINKS', w / 2, 28, 30, '#ffb648'); g.fillStyle = '#ffb648'; g.fillRect(16, 50, w - 32, 3);
    row(g, 'LAGER', '$20', 82, w, 26, '#f4f0e0', '#7dffa0'); row(g, 'RYE SHOT', '$35', 120, w, 26, '#f4f0e0', '#7dffa0'); row(g, 'WATER', '$2', 158, w, 26, '#f4f0e0', '#7dffa0');
  },
  foodmenu(g, w, h) {
    g.fillStyle = '#0c0a08'; g.fillRect(0, 0, w, h); text(g, 'HOT FOOD', w / 2, 26, 28, '#ff8a3a'); g.fillStyle = '#ff8a3a'; g.fillRect(16, 46, w - 32, 3);
    row(g, 'BURGER', '$15', 72, w, 24, '#f4f0e0', '#7dffa0'); row(g, 'HOT DOG', '$10', 104, w, 24, '#f4f0e0', '#7dffa0'); row(g, 'CHIPS', '$5', 136, w, 24, '#f4f0e0', '#7dffa0'); row(g, 'ENERGY', '$12', 168, w, 24, '#f4f0e0', '#7dffa0');
  },
  cereal(g, w, h) { g.fillStyle = '#d8402c'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffd23c'; g.beginPath(); g.arc(w / 2, 78, 30, 0, 7); g.fill(); text(g, 'OATS', w / 2, 26, 24, '#ffffff'); },
  soup(g, w, h) { g.fillStyle = '#f4f0e6'; g.fillRect(0, 0, w, h); g.fillStyle = '#b8241c'; g.fillRect(0, 0, w, 58); text(g, 'SOUP', w / 2, 30, 26, '#ffffff'); g.fillStyle = '#d8a84a'; g.beginPath(); g.arc(w / 2, 62, 13, 0, 7); g.fill(); text(g, 'BEAN', w / 2, 98, 18, '#1a1a1a'); },
  tea(g, w, h) { g.fillStyle = '#1e6a4a'; g.fillRect(0, 0, w, h); g.fillStyle = '#e8e0c0'; rr(g, 12, 40, w - 24, 50, 8); g.fill(); text(g, 'TEA', w / 2, 66, 30, '#1e6a4a'); },
  hotfood(g, w, h) { g.fillStyle = '#ff7a28'; g.fillRect(0, 0, w, h); text(g, 'HOT', w / 2, h / 2 + 2, 36, '#fff4d0'); },
};

function build(): THREE.Texture | null {
  const cv = canvas2d(S, S); if (!cv) return null; const { c, g } = cv; g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S);
  for (const k of Object.keys(RECTS) as AtlasRect[]) { const [x, y, w, h] = RECTS[k]; g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.translate(x, y); DRAW[k](g, w, h); g.restore(); }
  return canvasTexture(c);
}
/** The shared atlas texture (null without a DOM). Reference counted: pair every call with releaseTex. */
export const atlasTexture = () => shareTex('atlas', build);
setAtlasProvider(atlasTexture);
