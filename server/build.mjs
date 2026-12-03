// Bundle ignition.mjs (+ the shared ../loop.js, ../schedule.js, ../copy.js, ../modes) -> dist/ignition.zip(.b64), the Neon deploy format.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
await build({ entryPoints: ['ignition.mjs'], bundle: true, platform: 'node', target: 'node24', format: 'esm', minify: true, outfile: 'dist/index.mjs' });
if (process.platform === 'win32') execFileSync('powershell', ['-NoProfile', '-Command', 'Compress-Archive -Path dist/index.mjs -DestinationPath dist/ignition.zip -Force']);
else execFileSync('zip', ['-j', '-q', 'dist/ignition.zip', 'dist/index.mjs']);
writeFileSync('dist/ignition.zip.b64', readFileSync('dist/ignition.zip').toString('base64'));
console.log('built', readFileSync('dist/ignition.zip').length, 'bytes');
