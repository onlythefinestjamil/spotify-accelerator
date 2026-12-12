/**
 * Run the test suite with Node's coverage report and fail below the line floor.
 * The floor is the gain from this pass, not a guess at perfection.
 */
const { spawnSync } = require('child_process');

const MIN_LINES = Number(process.env.COVERAGE_MIN_LINES || 90);

const result = spawnSync(process.execPath, [
  '--test',
  '--experimental-test-coverage',
  '--test-coverage-exclude=test/**',
  '--test-coverage-exclude=scripts/run-coverage.js',
  '--test-coverage-exclude=scripts/syntax-check.js',
], {
  encoding: 'utf8',
  stdio: ['inherit', 'pipe', 'pipe'],
});

process.stdout.write(result.stdout || '');
process.stderr.write(result.stderr || '');

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
if (result.status !== 0) process.exit(result.status || 1);

const text = `${result.stdout}\n${result.stderr}`;
const match = text.match(/all files\s+\|\s+([\d.]+)\s+\|\s+([\d.]+)\s+\|\s+([\d.]+)/);
if (!match) {
  console.error('Coverage report did not include an all-files summary.');
  process.exit(1);
}

const lines = Number(match[1]);
const branches = Number(match[2]);
const functions = Number(match[3]);
console.log(`Coverage: lines ${lines}% (minimum ${MIN_LINES}%), branches ${branches}%, functions ${functions}%`);
if (lines < MIN_LINES) {
  console.error(`Line coverage ${lines}% is below ${MIN_LINES}%.`);
  process.exit(1);
}
