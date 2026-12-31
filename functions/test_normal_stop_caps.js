const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArgs, run } = require('./scripts/normal-stop-caps');

// Only the stops collection exists: reading or writing anything else fails the test.
function fakeDb(writes) {
  const stops = { s1: { name: 'MAIN ST' }, s2: { name: 'Union Station' } };
  return {
    collection: name => {
      assert.equal(name, 'stops');
      return {
        get: async () => ({
          docs: Object.entries(stops).map(([id, data]) => ({
            id, data: () => data, ref: { update: async changes => writes.push([id, changes]) },
          })),
        }),
      };
    },
  };
}

test('dry run writes nothing', async () => {
  const writes = [];
  const result = await run(parseArgs([]), {
    db: fakeDb(writes), log: () => {}, backup: () => assert.fail('no backup in a dry run'),
  });
  assert.deepEqual(result, { status: 'dry_run', stops: 1 });
  assert.equal(writes.length, 0);
});

test('--write backs up each doc first and never touches trips', async () => {
  const writes = [];
  const backups = [];
  await run(parseArgs(['--write']), {
    db: fakeDb(writes), log: () => {}, backup: (name, data) => backups.push([name, data.name, writes.length]),
  });
  assert.deepEqual(writes, [['s1', { name: 'Main St' }]]);
  assert.deepEqual(backups, [['stops-s1', 'MAIN ST', 0]]);
});

test('an unknown argument is refused, --all-riders included', () => {
  assert.throws(() => parseArgs(['--all-riders']), /Unknown/);
  assert.throws(() => parseArgs(['--wirte']), /Unknown/);
});
