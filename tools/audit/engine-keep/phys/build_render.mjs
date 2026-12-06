import { build } from 'esbuild';
const out = process.argv[2];
await build({ entryPoints: ['probe.js'], bundle: true, format: 'esm', outfile: out + '/probe.bundle.js', logLevel: 'warning' });
// TSL addons import from 'three' but need the WebGPU build: map the bare specifier only.
const webgpuAlias = { name: 'three-webgpu', setup(b) { b.onResolve({ filter: /^three$/ }, () => b.resolve('three/webgpu', { kind: 'import-statement', resolveDir: process.cwd() })); } };
await build({ entryPoints: ['probe_webgpu.js'], bundle: true, format: 'esm', target: 'es2022', outfile: out + '/probe_webgpu.bundle.js', logLevel: 'warning', plugins: [webgpuAlias] });
