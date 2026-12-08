import fs from 'node:fs';
const buf = fs.readFileSync(process.argv[2]);
const m = new WebAssembly.Module(buf);
const imps = WebAssembly.Module.imports(m);
console.log(JSON.stringify(imps.map(i => `${i.module}.${i.name}:${i.kind}`)));
// which glue names do they map to? look in the js glue for the import object
const js = fs.readFileSync(process.argv[3], 'utf8');
const mm = js.match(/var wasmImports=\{[^}]{0,800}\}/) || js.match(/wasmImports\s*=\s*\{[^}]{0,800}\}/);
console.log(mm ? mm[0] : 'wasmImports literal not found');
for (const k of ['Math.sin','Math.cos','Math.pow','Math.exp','Math.atan2','Math.tan','Math.log']) console.log(k, (js.split(k).length - 1));
