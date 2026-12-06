import { createRequire } from 'node:module';
const require = createRequire('/tmp/claude-0/s/403591834359/scratchpad/audit/engine-keep/phys/');
const { build } = require('esbuild');
await build({ entryPoints: ['probe.js'], bundle: true, format: 'esm', target: 'es2022', outfile: 'probe.bundle.js', logLevel: 'warning', nodePaths: ['/tmp/claude-0/s/403591834359/scratchpad/audit/engine-keep/phys/node_modules'], absWorkingDir: process.cwd() });
console.log('built');
