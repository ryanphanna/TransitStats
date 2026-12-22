const test = require('node:test');
const assert = require('node:assert');
const { createCoalescedQueue } = require('./lib/coalesce');

// A job that stays running until the test releases it.
function controlledJob() {
  const started = [];
  let running = 0;
  let maxRunning = 0;
  const run = (key) => new Promise((resolve, reject) => {
    running += 1;
    maxRunning = Math.max(maxRunning, running);
    started.push({
      key,
      finish: () => { running -= 1; resolve(); },
      fail: () => { running -= 1; reject(new Error('boom')); },
    });
  });
  return { run, started, maxRunning: () => maxRunning };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('a burst of calls before the run starts shares one run', async () => {
  const job = controlledJob();
  const queue = createCoalescedQueue(job.run);
  const calls = Array.from({ length: 40 }, () => queue('a'));
  await tick();
  assert.strictEqual(job.started.length, 1);
  job.started[0].finish();
  await Promise.all(calls);
  assert.strictEqual(job.started.length, 1);
});

test('calls during a run share one more run, started after it, never alongside', async () => {
  const job = controlledJob();
  const queue = createCoalescedQueue(job.run);
  const first = queue('a');
  await tick();
  let laterDone = false;
  const later = Promise.all([queue('a'), queue('a'), queue('a')]).then(() => { laterDone = true; });
  await tick();
  assert.strictEqual(job.started.length, 1);
  job.started[0].finish();
  await first;
  await tick();
  assert.strictEqual(job.started.length, 2);
  assert.strictEqual(laterDone, false, 'a later change waits for the run that reads it');
  job.started[1].finish();
  await later;
  assert.strictEqual(job.maxRunning(), 1);
});

test('different keys each get a run, one at a time', async () => {
  const job = controlledJob();
  const queue = createCoalescedQueue(job.run);
  const calls = [queue('a'), queue('b')];
  await tick();
  assert.deepStrictEqual(job.started.map(s => s.key), ['a']);
  job.started[0].finish();
  await tick();
  assert.deepStrictEqual(job.started.map(s => s.key), ['a', 'b']);
  job.started[1].finish();
  await Promise.all(calls);
  assert.strictEqual(job.maxRunning(), 1);
});

test('a failed run does not block the next one', async () => {
  const job = controlledJob();
  const queue = createCoalescedQueue(job.run);
  const first = queue('a');
  await tick();
  const second = queue('a');
  job.started[0].fail();
  await assert.rejects(first, /boom/);
  await tick();
  job.started[1].finish();
  await second;
});
