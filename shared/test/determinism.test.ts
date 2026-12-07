import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The determinism rule of docs/BUILD_CONTRACTS.md, enforced: code under shared/src/physics and shared/src/lighting
 * may only use operations ECMAScript defines exactly. Comments are stripped first, so prose may name the forbidden ones.
 */
const ROOT = path.resolve(__dirname, '../src');
const ALLOWED = new Set(['sqrt', 'abs', 'min', 'max', 'floor', 'ceil', 'round', 'trunc', 'sign', 'imul', 'fround']);
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('determinism rule', () => {
  const list = [...files(path.join(ROOT, 'physics')), ...files(path.join(ROOT, 'lighting'))];
  it('finds the folders', () => { expect(list.length).toBeGreaterThanOrEqual(12); });
  for (const f of list) {
    it(`${path.relative(ROOT, f)} uses exact operations only`, () => {
      const code = strip(fs.readFileSync(f, 'utf8'));
      const bad: string[] = [];
      for (const m of code.matchAll(/Math\.(\w+)/g)) if (!ALLOWED.has(m[1])) bad.push(m[0]);
      if (/\*\*/.test(code)) bad.push('** operator');
      for (const w of ['Date', 'performance', 'setTimeout', 'setInterval']) if (new RegExp(`\\b${w}\\b`).test(code)) bad.push(w);
      expect(bad).toEqual([]);
    });
  }
  it('no unfinished function is called from the running game', () => {
    const repo = path.resolve(ROOT, '../..');
    const all = [...files(ROOT), ...files(path.join(repo, 'server/src')), ...files(path.join(repo, 'client/src'))];
    const stubs: { name: string; file: string }[] = [];
    for (const f of files(ROOT)) for (const m of fs.readFileSync(f, 'utf8').matchAll(/throw new Error\('not implemented: (\w+)'\)/g)) stubs.push({ name: m[1], file: f });
    expect(stubs.length).toBe(0); // every foundation stub has been implemented; a new one must be finished before it lands
    // the scan itself must still work, so it can never pass by finding nothing: a known, finished definition is found in its own file
    const known = { name: 'stepChassis', file: path.join(ROOT, 'physics/chassis.ts') }; let knownFound = 0;
    const callers: string[] = []; let defined = 0;
    for (const f of all) {
      const code = strip(fs.readFileSync(f, 'utf8'));
      if (f === known.file) knownFound += (code.match(new RegExp(`\\b${known.name}\\(`, 'g')) ?? []).length;
      for (const st of stubs) {
        const uses = (code.match(new RegExp(`\\b${st.name}\\(`, 'g')) ?? []).length;
        if (f === st.file && uses >= 1) defined++;
        if (uses > (f === st.file ? 1 : 0)) callers.push(`${st.name} in ${path.relative(repo, f)}`); // its own definition is the one allowed occurrence
      }
    }
    expect(all).toContain(known.file); expect(knownFound).toBeGreaterThanOrEqual(1);
    expect(defined).toBe(stubs.length); // the scan really finds each definition, so finding no caller means something
    expect(callers).toEqual([]);
  });
  it('every unfinished function fails loudly with its own name', () => {
    for (const f of [...list, path.join(ROOT, 'sim.ts'), path.join(ROOT, 'venues.ts'), path.join(ROOT, 'interact.ts'), path.join(ROOT, 'scenes.ts')]) {
      const code = fs.readFileSync(f, 'utf8');
      for (const m of code.matchAll(/throw new Error\('([^']*)'\)/g)) expect(m[1]).toMatch(/^not implemented: [A-Za-z.]+\w$/);
    }
  });
});
