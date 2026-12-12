/**
 * syntax-check.js — node --check every JavaScript file outside dependencies.
 */
const { readdirSync, statSync } = require('fs');
const { spawnSync } = require('child_process');
const path = require('path');

const SKIP = new Set(['node_modules', 'coverage', 'data']);

function walk(dir, files) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, files);
    else if (name.endsWith('.js')) files.push(full);
  }
}

const files = [];
walk(process.cwd(), files);
let failed = false;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    failed = true;
    process.stderr.write(`${file}\n${result.stderr || ''}`);
  }
}
if (files.length === 0) {
  console.error('No JavaScript files found.');
  process.exit(1);
}
process.exit(failed ? 1 : 0);
