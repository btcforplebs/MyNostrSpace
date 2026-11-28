// CI test gate: runs the suite and fails unless every test ran and passed. A skipped, todo or cancelled test fails
// the build too (a test that quietly stops running is how a guard stops guarding), and so does a run of zero tests.
import { spawnSync } from 'node:child_process';

// A glob, not the directory: Node 24 (CI) runs `node --test test/` as one module named test (Node 26 expands it).

const run = spawnSync(
  process.execPath,
  [
    '--test',
    '--test-force-exit',
    '--test-timeout=20000',
    '--test-reporter=tap',
    'test/**/*.test.ts',
  ],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
);
process.stdout.write(run.stdout ?? '');
process.stderr.write(run.stderr ?? '');
const count = (name) =>
  Number((run.stdout ?? '').match(new RegExp(`^# ${name} (\\d+)$`, 'm'))?.[1] ?? NaN);
const tally = Object.fromEntries(
  ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'].map((k) => [k, count(k)])
);
const problems = [];
if (run.status !== 0) problems.push(`node --test exited ${run.status}`);
if (!(tally.tests > 0)) problems.push('no tests ran');
for (const k of ['fail', 'cancelled', 'skipped', 'todo'])
  if (tally[k] !== 0) problems.push(`${k}: ${tally[k]}`);
if (tally.pass !== tally.tests) problems.push(`pass ${tally.pass} of ${tally.tests}`);
if (problems.length) {
  console.error(`\nTest gate FAILED: ${problems.join(', ')}`);
  process.exit(1);
}
console.log(`\nTest gate: ${tally.pass}/${tally.tests} passed, none skipped.`);
