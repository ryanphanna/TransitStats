const test = require('node:test');
const assert = require('node:assert');
const { countText, monthKey } = require('./lib/sms-budget');

function fakeDb() {
  const store = new Map();
  const ref = (col, id) => ({ key: `${col}/${id}` });
  return {
    store,
    collection: col => ({ doc: id => ref(col, id) }),
    runTransaction: async fn => fn({
      get: async r => ({ data: () => store.get(r.key) }),
      set: (r, value) => store.set(r.key, { ...(store.get(r.key) || {}), ...value }),
    }),
  };
}

test('texts in and out are counted per Toronto month', async () => {
  const db = fakeDb(), now = new Date('2026-12-15T12:00:00Z');
  await countText('in', { db, now, alertAt: 100 });
  await countText('out', { db, now, alertAt: 100 });
  await countText('out', { db, now, alertAt: 100 });
  assert.deepStrictEqual(db.store.get('usage/sms-2026-12'), { sent: 2, received: 1 });
});

test('the alert fires once, on the text that reaches the level', async () => {
  const db = fakeDb(), now = new Date('2026-12-15T12:00:00Z');
  const results = [];
  for (let i = 0; i < 5; i++) results.push(await countText(i % 2 ? 'in' : 'out', { db, now, alertAt: 3 }));
  assert.deepStrictEqual(results, [null, null, 3, null, null]);
});

test('a new month starts from zero (Toronto time, not UTC)', () => {
  assert.strictEqual(monthKey(new Date('2027-01-01T03:00:00Z')), '2026-12');
  assert.strictEqual(monthKey(new Date('2027-01-01T06:00:00Z')), '2027-01');
});
