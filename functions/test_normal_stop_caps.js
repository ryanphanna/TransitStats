const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArgs, run } = require('./scripts/normal-stop-caps');

function fakeDb(collections, writes) {
  const snapshot = docs => ({ docs: Object.entries(docs).map(([id, data]) => ({ id, data: () => data, ref: { update: async changes => writes.push([id, changes]) } })) });
  return { collection: name => ({ get: async () => snapshot(collections[name]), where: () => ({ get: async () => snapshot(collections[name]) }) }) };
}

const collections = {
  stops: { s1: { name: 'MAIN ST' }, s2: { name: 'Union Station' } },
  trips: { mine: { userId: 'me', startStopName: 'MAIN ST', endStopName: 'Union Station' }, theirs: { userId: 'other', startStopName: 'KING ST' } },
  profiles: { me: { isAdmin: true } },
};

test('dry run writes nothing and lists only the admin trips', async () => {
  const writes = [], lines = [];
  const result = await run(parseArgs([]), { db: fakeDb(collections, writes), log: line => lines.push(line), backup: () => assert.fail('no backup in a dry run') });
  assert.deepEqual(result, { status: 'dry_run', stops: 1, trips: 1, otherTrips: 1 });
  assert.equal(writes.length, 0);
  assert.ok(!lines.join('\n').includes('KING ST'));
});

test('--write backs up each doc first and leaves other riders out unless asked', async () => {
  const writes = [], backups = [];
  await run(parseArgs(['--write']), { db: fakeDb(collections, writes), log: () => {}, backup: name => backups.push([name, writes.length]) });
  assert.deepEqual(writes, [['s1', { name: 'Main St' }], ['mine', { startStopName: 'Main St' }]]);
  assert.deepEqual(backups, [['stops-s1', 0], ['trips-mine', 1]]);
  writes.length = 0;
  await run(parseArgs(['--write', '--all-riders']), { db: fakeDb(collections, writes), log: () => {}, backup: () => {} });
  assert.equal(writes.length, 3);
});

test('an unknown argument is refused', () => {
  assert.throws(() => parseArgs(['--wirte']), /Unknown/);
});
