import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const evidence = process.argv[2];
function readRows(name) {
  return readFileSync(join(evidence, name + '.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map(JSON.parse);
}
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
const timings = readRows('timing');
const result = {};
for (const scenario of ['cold', 'warm', 'repeat', 'normal']) {
  result[scenario] = {};
  for (const manager of ['npm', 'pnpm']) {
    const rows = timings.filter(
      (row) => row.manager === manager && row.scenario === scenario,
    );
    const samples = rows.filter((row) => row.phase === 'measured');
    assert.equal(samples.length, 20, scenario + ' ' + manager);
    assert.equal(rows.filter((row) => row.phase === 'warm-up').length, 4);
    assert.equal(samples.filter((row) => row.network.misses > 0).length, 0);
    assert.equal(
      samples.every((row) =>
        scenario === 'cold'
          ? row.network.requests > 0
          : row.network.requests === 0,
      ),
      true,
    );
    const times = samples.map((row) => row.milliseconds / 1000);
    const shape = samples.map((row) => [row.round, row.sample]);
    assert.deepEqual(
      shape,
      [1, 2].flatMap((round) =>
        Array.from({ length: 10 }, (_, i) => [round, i + 1]),
      ),
    );
    result[scenario][manager] = {
      median: median(times),
      min: Math.min(...times),
      max: Math.max(...times),
      batchMedians: [1, 2].map((round) =>
        median(
          samples
            .filter((row) => row.round === round)
            .map((row) => row.milliseconds / 1000),
        ),
      ),
      requests: median(samples.map((row) => row.network.requests)),
      bytes: median(samples.map((row) => row.network.bytes)),
    };
  }
  result[scenario].ratio =
    result[scenario].npm.median / result[scenario].pnpm.median;
}
const storage = readRows('storage').filter(
  (row) => 'marginalProjectBytes' in row,
);
assert.equal(storage.length, 2);
console.log(JSON.stringify({ timing: result, storage }, null, 2));
