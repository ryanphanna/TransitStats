const test = require('node:test');
const assert = require('node:assert');
const { previewTags, pageFor } = require('./lib/pass-page');

const share = (model, extra = {}) => ({ year: 2026, model: JSON.stringify(model), updatedAt: 5, ...extra });

test('a shared story gets its own preview: the rider, the year and their picture', () => {
  const tags = previewTags('abc123def', share({ NAME: 'Ryan', total: 1408 }, { preview: 'data:image/jpeg;base64,AAAA' }));
  assert.match(tags, /og:title" content="Ryan’s 2026 on transit"/);
  assert.match(tags, /1,408 rides/);
  assert.match(tags, /og:image" content="https:\/\/transitstats\.fyi\/pass-preview\/abc123def-5\.jpg"/);
});

test('without a saved picture the generic Pass picture is used', () => {
  assert.match(previewTags('abc123def', share({ NAME: 'Ryan', total: 3 })), /brand\/og-pass\.png/);
});

test('a name cannot put markup into the page', () => {
  const tags = previewTags('abc123def', share({ NAME: '"><script>x</script>', total: 1 }));
  assert.doesNotMatch(tags, /<script>/);
  assert.doesNotMatch(tags, /content="">/);
});

test('the page swaps the generic tags for the story\'s, and keeps it when there are none', () => {
  const html = '<head><meta property="og:title" content="Generic"><meta property="og:image" content="g.png"><meta name="twitter:card" content="summary_large_image"></head>';
  const out = pageFor(html, '<meta property="og:title" content="Mine">');
  assert.doesNotMatch(out, /Generic|g\.png/);
  assert.match(out, /Mine/);
  assert.match(out, /twitter:card/);
  assert.strictEqual(pageFor(html, null), html);
});

test('a broken saved story falls back to the plain page', () => {
  assert.strictEqual(previewTags('abc123def', { year: 2026, model: '{oops' }), null);
});
