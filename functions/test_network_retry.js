const test = require('node:test');
const assert = require('node:assert');
const { runFreshTransaction } = require('./lib/network');

const fakeDb = failures => {
  let calls = 0;
  return {
    get calls() { return calls; },
    async runTransaction(fn) {
      calls += 1;
      const failure = failures[calls - 1];
      if (failure) throw Object.assign(new Error(failure.message), { code: failure.code });
      return fn('tx');
    },
  };
};

test('an expired transaction is retried with a fresh one', async () => {
  const db = fakeDb([{ code: 3, message: '3 INVALID_ARGUMENT: The referenced transaction has expired or is no longer valid.' }]);
  const result = await runFreshTransaction(db, 'networkGraph/x', async tx => `done:${tx}`, { waitMs: 0 });
  assert.strictEqual(result, 'done:tx');
  assert.strictEqual(db.calls, 2);
});

test('contention (ABORTED) is retried, and gives up after 3 attempts naming the document', async () => {
  const aborted = { code: 10, message: '10 ABORTED: Too much contention' };
  const db = fakeDb([aborted, aborted, aborted, aborted]);
  await assert.rejects(runFreshTransaction(db, 'routeStopIndex/ttc_union', async () => {}, { waitMs: 0 }), /routeStopIndex\/ttc_union: 10 ABORTED/);
  assert.strictEqual(db.calls, 3);
});

test('a real INVALID_ARGUMENT (bad write) fails at once', async () => {
  const db = fakeDb([{ code: 3, message: '3 INVALID_ARGUMENT: Cannot use "undefined" as a Firestore value' }]);
  await assert.rejects(runFreshTransaction(db, 'networkGraph/y', async () => {}, { waitMs: 0 }), /networkGraph\/y: .*undefined/);
  assert.strictEqual(db.calls, 1);
});
