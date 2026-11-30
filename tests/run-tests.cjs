'use strict';
const {spawnSync} = require('node:child_process');
const path = require('node:path');
const tests = ['test.cjs', 'capabilities-test.cjs', 'playback-state-test.cjs', 'diagnostic-test.cjs', 'fixtures-test.cjs', 'youtube-test.cjs', 'tiktok-test.cjs', 'hls-test.cjs', 'dash-test.cjs',
  'stream-hook-test.cjs', 'background-test.cjs', 'quality-coordinator-test.cjs', 'media-bytes-test.cjs', 'media-tools-test.cjs', 'media-controller-test.cjs', 'stream-quality-browser-test.mjs', 'media-audio-browser-test.mjs', 'popup_smoke_test.mjs', 'badge-drag-browser-test.mjs', 'real_browser_test.mjs'];
for (const test of tests) {
  console.log('\nnode tests/' + test);
  const result = spawnSync(process.execPath, [path.join(__dirname, test)], {cwd: path.join(__dirname, '..'), stdio: 'inherit'});
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) process.exit(result.status || 1);
  if (test.endsWith('.mjs')) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  }
}
console.log('\nPASS: All ' + tests.length + ' test scripts');
