import { createRequire } from 'node:module';
const require = createRequire('/tmp/claude-0/s/403591834359/scratchpad/audit/engine-keep/phys/');
const { build } = require('esbuild');
for (const [tag, dir] of [['r170', '/tmp/claude-0/s/403591834359/scratchpad/audit/engine-keep/phys/node_modules'], ['r187', '/tmp/claude-0/s/403591834359/scratchpad/audit/engine-other/hybrid/node_modules']]) {
  await build({ entryPoints: ['probe.js'], bundle: true, format: 'esm', target: 'es2022', outfile: `probe.${tag}.js`, logLevel: 'warning', nodePaths: [dir], absWorkingDir: process.cwd() });
  console.log('built', tag);
}
