/**
 * Our own emails: the Cloudflare sender, the card, the sign-in link with its fallback, and the
 * website's request endpoint. Every network call is faked.
 * Run with: node --test test_sign_in_email.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sendEmail } = require('./lib/email');
const { emailCard } = require('./lib/email-card');
const { createSignInLinkSender, sendFirebaseEmail, directLink } = require('./lib/sign-in-link');
const { createSignInEmailHandler } = require('./lib/sign-in-email');
const { createLinkEmailHandler, LINK_LIFETIME_MS } = require('./lib/link-emails');
const {
  countCodeRequest, linkLimitId, LINK_HOURLY_LIMIT, CODE_HOURLY_LIMIT, IP_HOURLY_LIMIT,
} = require('./lib/email-limits');
const { signInLinkEmail, signInEmail, registerCodeEmail } = require('./lib/sms-text');

const EMAIL = { to: 'rider@example.com', subject: 'Hi', html: '<p>secret-link</p>', text: 'secret-link' };
const FIREBASE_LINK = 'https://example.firebaseapp.com/__/auth/action?apiKey=KEY&mode=signIn&oobCode=CODE-1'
  + '&continueUrl=https%3A%2F%2Ftransitstats.fyi%2F%3Fnext%3D%252Fpass&lang=en';
const DIRECT_LINK = 'https://transitstats.fyi/?next=%2Fpass&mode=signIn&oobCode=CODE-1&apiKey=KEY';
const URL_FOR_PASS = 'https://transitstats.fyi/?next=%2Fpass';

function createLog() {
  const lines = [];
  const add = (...args) => { lines.push(JSON.stringify(args)); };
  return { lines, info: add, warn: add, error: add };
}

const reply = (status, body) => async () => new Response(JSON.stringify(body), { status });
const ACCEPTED = { success: true, errors: [], result: { delivered: [], permanent_bounces: [], queued: [EMAIL.to], suppressed_recipients: [] } };

// --- Cloudflare ---

test('sends through Cloudflare in the shape its API documents', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return reply(200, ACCEPTED)(); };
  assert.equal(await sendEmail(EMAIL, { fetchImpl, token: 'TOKEN' }), true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[0-9a-f]{32}\/email\/sending\/send$/);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer TOKEN');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    ...EMAIL, from: { address: 'conductor@transitstats.fyi', name: 'TransitStats' },
  });
});

test('says no for a daily limit, an error, a bounce, a network failure or a missing token, and logs nothing private', async () => {
  const result = extra => ({ ...ACCEPTED, result: { ...ACCEPTED.result, queued: [], ...extra } });
  const cases = [
    [reply(429, { success: false, errors: [{ code: 10004, message: EMAIL.to }] }), 'http_429:10004'],
    [reply(500, 'oops'), 'http_500'],
    [reply(200, { success: false, errors: [] }), 'http_200'],
    [async () => new Response('not json', { status: 200 }), 'http_200'],
    [reply(200, result({ permanent_bounces: [EMAIL.to] })), 'bounced'],
    [reply(200, result({ suppressed_recipients: [EMAIL.to] })), 'suppressed'],
    [async () => { throw new Error(`failed for ${EMAIL.to}`); }, 'unreachable'],
  ];
  for (const [fetchImpl, reason] of cases) {
    const log = createLog();
    assert.equal(await sendEmail(EMAIL, { fetchImpl, token: 'TOKEN', log }), false, reason);
    assert.deepEqual(log.lines, [JSON.stringify(['Email not sent', { reason }])]);
  }
  const noFetch = async () => assert.fail('must not call Cloudflare');
  assert.equal(await sendEmail(EMAIL, { fetchImpl: noFetch, token: '', log: createLog() }), false);
});

test('gives up on a stalled send', async () => {
  const log = createLog();
  const fetchImpl = (url, { signal }) => new Promise((_, reject) => {
    const alive = setTimeout(() => {}, 5000); // the abort timer alone doesn't keep Node running
    signal.addEventListener('abort', () => { clearTimeout(alive); reject(signal.reason); });
  });
  assert.equal(await sendEmail(EMAIL, { fetchImpl, token: 'TOKEN', timeoutMs: 20, log }), false);
  assert.match(log.lines[0], /timeout/);
});

test('never emails anyone from the emulator', async () => {
  process.env.FUNCTIONS_EMULATOR = 'true';
  try {
    const fetchImpl = async () => assert.fail('must not send');
    assert.equal(await sendEmail(EMAIL, { fetchImpl, token: 'TOKEN', log: createLog() }), false);
    await assert.rejects(sendFirebaseEmail('a@example.com', URL_FOR_PASS, { fetchImpl, getAccessToken: async () => 'T' }));
  } finally {
    delete process.env.FUNCTIONS_EMULATOR;
  }
});

// --- The card ---

test('everything put in an email is escaped', () => {
  const nasty = '"><img src=x onerror=alert(1)>&\'';
  const html = emailCard({ title: nasty, heading: nasty, greyEnd: nasty, button: { label: nasty, link: nasty }, note: nasty, warning: nasty })
    + emailCard({ title: nasty, heading: nasty, code: nasty, note: nasty });
  assert.doesNotMatch(html, /<img src=x/);
  assert.equal(html.match(/<img /g).length, 2); // the map, once per card
  assert.ok(html.includes('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;&amp;&#39;'));
});

// The paragraphs under the button or code.
const closing = html => [...html.matchAll(/<p [^>]*font-size:14px[^>]*>(.*?)<\/p>/g)].map(([, words]) => words);

test('the sign-in email has the approved words, a plain-text version, and links only to our own site', () => {
  const { subject, html, text } = signInLinkEmail(DIRECT_LINK);
  assert.equal(subject, 'Your TransitStats sign-in link');
  assert.match(html, /Your sign&#8209;in <span[^>]*>link\.<\/span>/);
  assert.ok(html.includes('>Sign in</a>'));
  assert.deepEqual(closing(html), ['<strong>Don&#39;t share this email, since the link logs you in.</strong>',
    'You got this because someone asked to sign in to TransitStats with this email. Not you? Just ignore it.']);
  assert.ok(text.endsWith('\n\nDon\'t share this email, since the link logs you in.\n\n'
    + 'You got this because someone asked to sign in to TransitStats with this email. Not you? Just ignore it.'));
  assert.ok(html.includes(DIRECT_LINK.replace(/&/g, '&amp;')));
  assert.ok(text.includes(DIRECT_LINK));
  assert.match(text, /sign in to TransitStats/);
  for (const [, host] of html.matchAll(/https?:\/\/([^/"]+)/g)) assert.equal(host, 'transitstats.fyi');
  assert.match(html, /<img [^>]*width="\d+" height="\d+" alt=""/);
  assert.ok(registerCodeEmail('123456').html.includes('>123456</p>'));
});

test('the text-invite email warns against sharing it too', () => {
  const { html, text } = signInEmail(DIRECT_LINK);
  assert.deepEqual(closing(html), ['<strong>Don&#39;t share this email, since the link logs you in.</strong>',
    'You can also just text your trips to the TransitStats number.']);
  assert.ok(text.endsWith('\n\nDon\'t share this email, since the link logs you in.\n\n'
    + 'You can also just text your trips to the TransitStats number.'));
  assert.equal(closing(registerCodeEmail('123456').html).length, 1);
});

// --- The link, and the fallback ---

test('the button goes straight to our page with the three parts Firebase needs', () => {
  assert.equal(directLink(FIREBASE_LINK, URL_FOR_PASS), DIRECT_LINK);
  const wrapped = `https://example.firebaseapp.com/__/auth/links?link=${encodeURIComponent(FIREBASE_LINK)}`;
  assert.equal(directLink(wrapped, URL_FOR_PASS), DIRECT_LINK);
  const unknown = 'https://example.firebaseapp.com/new-shape?token=1';
  assert.equal(directLink(unknown, URL_FOR_PASS), unknown);
});

/** Holds the signInLinks records, plus the counters the lookup keeps. */
function createLinkDb({ failSave = null } = {}) {
  const data = new Map();
  const ref = key => ({
    key,
    get: async () => ({ exists: data.has(key), data: () => data.get(key) }),
    set: async value => { if (failSave) return failSave(); data.set(key, value); },
    delete: async () => { data.delete(key); },
  });
  return {
    data,
    links: () => [...data].filter(([key]) => key.startsWith('signInLinks/')),
    collection: name => ({
      doc: id => ref(`${name}/${id}`),
      where: (field, op, value) => ({ limit: () => ({
        get: async () => {
          assert.deepEqual([name, field, op], ['signInLinks', 'expiresAt', '<=']);
          return { docs: [...data].filter(([key, item]) => key.startsWith(`${name}/`) && item[field].toMillis() <= value.toMillis())
            .map(([key]) => ({ ref: ref(key) })) };
        },
      }) }),
    }),
    runTransaction: async run => run({ get: r => r.get(), set: (r, value) => data.set(r.key, value) }),
  };
}

function linkHarness({ db = createLinkDb(), ours = async () => true, theirs = async () => {}, makeLink = async () => FIREBASE_LINK } = {}) {
  const calls = { ours: [], theirs: [], links: [] };
  const log = createLog();
  const send = createSignInLinkSender({
    db,
    adminAuth: { generateSignInWithEmailLink: async (...args) => { calls.links.push(args); return makeLink(); } },
    logger: log,
    sendEmail: async email => { calls.ours.push(email); return ours(); },
    sendFallback: async (...args) => { calls.theirs.push(args); return theirs(); },
    timeoutMs: 20,
  });
  return { db, calls, log, send: () => send('rider@example.com', { url: URL_FOR_PASS, message: signInLinkEmail }) };
}

test('our email goes out, and Firebase sends nothing', async () => {
  const { calls, send } = linkHarness();
  assert.equal(await send(), true);
  assert.deepEqual(calls.links, [['rider@example.com', { url: URL_FOR_PASS, handleCodeInApp: true }]]);
  assert.equal(calls.ours[0].to, 'rider@example.com');
  assert.ok(calls.ours[0].text.includes(DIRECT_LINK));
  assert.equal(calls.theirs.length, 0);
});

test('Firebase sends its own when ours fails, or when no link could be made in time', async () => {
  const problem = Object.assign(new Error('for rider@example.com'), { code: 'auth/internal-error' });
  for (const broken of [
    { ours: async () => false },
    { makeLink: async () => { throw problem; } },
    { makeLink: () => new Promise(() => {}) },
  ]) {
    const { calls, log, send } = linkHarness(broken);
    assert.equal(await send(), true);
    assert.deepEqual(calls.theirs, [['rider@example.com', URL_FOR_PASS]]);
    assert.doesNotMatch(log.lines.join(), /rider@|CODE-1|oobCode/);
  }
});

test('says so, without throwing, when both fail', async () => {
  const { log, send } = linkHarness({ ours: async () => false, theirs: async () => { throw new Error('down'); } });
  assert.equal(await send(), false);
  assert.match(log.lines.join(), /Firebase failed too/);
});

test('the Firebase fallback asks it to send the email, not to hand back the link', async () => {
  const calls = [];
  const options = status => ({
    getAccessToken: async () => 'ACCESS',
    fetchImpl: async (url, init) => { calls.push({ url, init }); return new Response('{}', { status }); },
  });
  await sendFirebaseEmail('rider@example.com', URL_FOR_PASS, options(200));
  assert.match(calls[0].url, /^https:\/\/identitytoolkit\.googleapis\.com\/v1\/projects\/[\w-]+\/accounts:sendOobCode$/);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer ACCESS');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    requestType: 'EMAIL_SIGNIN', email: 'rider@example.com', continueUrl: URL_FOR_PASS,
    canHandleCodeInApp: true, clientType: 'CLIENT_TYPE_WEB',
  });
  await assert.rejects(sendFirebaseEmail('rider@example.com', URL_FOR_PASS, options(403)), { code: 'http_403' });
});

// --- Whose link it is, for a browser that doesn't know ---

function lookupHarness(db) {
  let clock = Date.now();
  const log = createLog();
  const handler = createLinkEmailHandler({ db, logger: log, now: () => clock });
  const ask = async (oobCode, ip = '203.0.113.1') => {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
    await handler({ body: { oobCode }, headers: { 'x-forwarded-for': `1.1.1.1, ${ip}` } }, res, 'trace');
    return { status: res.statusCode, body: res.body };
  };
  return { ask, log, wait: ms => { clock += ms; } };
}

const NOBODY = { status: 200, body: { email: null } };

test('the code in a link we sent gives its email back, as often as needed, until it expires', async () => {
  const { db, send, log } = linkHarness();
  await send();
  const lookup = lookupHarness(db);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await lookup.ask('CODE-1'), { status: 200, body: { email: 'rider@example.com' } });
  }
  lookup.wait(LINK_LIFETIME_MS + 1000);
  assert.deepEqual(await lookup.ask('CODE-1'), NOBODY);
  assert.doesNotMatch([...log.lines, ...lookup.log.lines].join(), /rider@|CODE-1/);
});

test('the code itself is never stored, and expired records go when the next link is made', async () => {
  const { db, send } = linkHarness();
  const old = { email: 'old@example.com', expiresAt: { toMillis: () => Date.now() - 1 } };
  db.data.set('signInLinks/old', old);
  await send();
  assert.equal(db.links().length, 1);
  assert.doesNotMatch(JSON.stringify(db.links()), /CODE-1|old@/);
});

test('unknown and malformed codes get the same answer', async () => {
  const { ask } = lookupHarness(createLinkDb());
  for (const code of ['CODE-2', '', undefined, null, 7, { a: 1 }, ['CODE-1'], 'a/b', 'x'.repeat(5000)]) {
    assert.deepEqual(await ask(code), NOBODY);
  }
});

test('lookups are limited per IP, without using up requests for links', async () => {
  const { db, send } = linkHarness();
  await send();
  const { ask, log } = lookupHarness(db);
  for (let i = 0; i < IP_HOURLY_LIMIT; i++) await ask('CODE-2');
  const blocked = await ask('CODE-1');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.email, undefined);
  assert.equal((await ask('CODE-1', '203.0.113.2')).body.email, 'rider@example.com');
  assert.deepEqual([...db.data.keys()].filter(key => /^emailLimits\/(ip|link)-/.test(key)), []);
  assert.doesNotMatch(log.lines.join(), /203\.0|CODE-/);
});

test('the email still goes out when its record cannot be saved, or saving stalls', async () => {
  for (const failSave of [async () => { throw new Error('rider@example.com CODE-1'); }, () => new Promise(() => {})]) {
    const { calls, log, send } = linkHarness({ db: createLinkDb({ failSave }) });
    assert.equal(await send(), true);
    assert.equal(calls.ours.length, 1);
    assert.doesNotMatch(log.lines.join(), /rider@|CODE-1/);
  }
});

// --- The endpoint ---

function endpointHarness({ seed = {}, send = async () => true, botCheck = true, leastWaitMs = 0 } = {}) {
  const data = new Map(Object.entries(seed));
  const log = createLog();
  const sent = [];
  let clock = 1000000000000;
  const ref = key => ({ key, get: async () => ({ exists: data.has(key), data: () => data.get(key) }) });
  const db = {
    collection: name => ({ doc: id => ref(`${name}/${id}`) }),
    runTransaction: async run => run({ get: r => r.get(), set: (r, value) => data.set(r.key, value) }),
  };
  const handler = createSignInEmailHandler({
    db, logger: log, leastWaitMs, now: () => clock,
    passesTurnstile: async (req, res) => {
      if (botCheck) return true;
      res.status(403).json({ error: 'Security check failed.' });
      return false;
    },
    sendSignInLink: async (email, options) => { sent.push({ email, ...options }); return send(); },
  });
  const ask = async (email, { returnPath = '/?next=%2Fpass', ip = '203.0.113.1' } = {}) => {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
    await handler({ body: { email, returnPath }, headers: { 'x-forwarded-for': `1.1.1.1, ${ip}` } }, res, 'trace');
    return { status: res.statusCode, body: res.body };
  };
  return { db, data, log, sent, ask, wait: ms => { clock += ms; } };
}

const LISTED = { 'allowedUsers/rider@example.com': { email: 'rider@example.com' } };

test('the answer is the same with or without an account, and when nothing could be sent', async () => {
  const listed = endpointHarness({ seed: LISTED });
  const failing = endpointHarness({ seed: LISTED, send: async () => false });
  const throwing = endpointHarness({ seed: LISTED, send: async () => { throw new Error('rider@example.com'); } });
  const stranger = endpointHarness({ seed: LISTED });
  const answers = [
    await listed.ask(' Rider@Example.com '), await failing.ask('rider@example.com'),
    await throwing.ask('rider@example.com'), await stranger.ask('stranger@example.com'),
  ];
  for (const answer of answers) assert.deepEqual(answer, { status: 200, body: { success: true } });
  assert.equal(listed.sent.length, 1);
  assert.equal(listed.sent[0].email, 'rider@example.com');
  assert.equal(stranger.sent.length, 0);
  assert.doesNotMatch([listed, failing, throwing, stranger].flatMap(h => h.log.lines).join(), /@example\.com/);
});

test('someone without an account waits as long as someone with one', async () => {
  const { ask } = endpointHarness({ leastWaitMs: 60 });
  const started = Date.now();
  await ask('stranger@example.com');
  assert.ok(Date.now() - started >= 55);
});

test('a failed bot check sends nothing and uses up no limit', async () => {
  const { ask, sent, data } = endpointHarness({ seed: LISTED, botCheck: false });
  assert.equal((await ask('rider@example.com')).status, 403);
  assert.equal(sent.length, 0);
  assert.equal(data.size, 1);
});

test('a bad email is refused', async () => {
  const { ask, sent } = endpointHarness({ seed: LISTED });
  for (const email of ['', undefined, 'nope', 'a/b@example.com', { email: 1 }]) {
    assert.deepEqual(await ask(email), { status: 400, body: { error: 'Enter a valid email address.', code: 'invalid-email' } });
  }
  assert.equal(sent.length, 0);
});

test('the per-email limit is the same for everyone, and runs out after an hour', async () => {
  const answers = [];
  for (const email of ['rider@example.com', 'stranger@example.com']) {
    const { ask, wait, data } = endpointHarness({ seed: LISTED });
    // From different places, so only the per-email limit can stop it.
    for (let i = 0; i < LINK_HOURLY_LIMIT; i++) assert.equal((await ask(email, { ip: `203.0.113.${i}` })).status, 200);
    answers.push(await ask(email, { ip: '203.0.113.99' }));
    assert.ok(data.has(`emailLimits/${linkLimitId(email)}`));
    assert.doesNotMatch([...data.keys()].filter(key => key.startsWith('emailLimits/')).join(), /@/);
    wait(60 * 60 * 1000 + 1);
    assert.equal((await ask(email)).status, 200);
  }
  assert.equal(answers[0].status, 429);
  assert.deepEqual(answers[0], answers[1]);
});

test('code emails and sign-in links never use up each other', async () => {
  const codes = endpointHarness({ seed: LISTED });
  for (let i = 0; i < CODE_HOURLY_LIMIT; i++) assert.equal(await countCodeRequest(codes.db, 'Rider@example.com'), true);
  assert.equal(await countCodeRequest(codes.db, 'rider@example.com'), false);
  assert.equal((await codes.ask('rider@example.com')).status, 200);

  const links = endpointHarness({ seed: LISTED });
  for (let i = 0; i < LINK_HOURLY_LIMIT; i++) await links.ask('rider@example.com');
  assert.equal((await links.ask('rider@example.com')).status, 429);
  assert.equal(await countCodeRequest(links.db, 'rider@example.com'), true);
});

test('the per-IP limit uses the address Google adds, not one the visitor sent', async () => {
  const { ask } = endpointHarness();
  assert.equal(IP_HOURLY_LIMIT, 60);
  for (let i = 0; i < IP_HOURLY_LIMIT; i++) assert.equal((await ask(`rider${i}@example.com`)).status, 200);
  assert.equal((await ask('one-more@example.com')).status, 429);
  assert.equal((await ask('one-more@example.com', { ip: '203.0.113.2' })).status, 200);
});

test('the link can only open our own sign-in card or import page', async () => {
  const cases = {
    '/?next=%2Fpass': '/?next=%2Fpass',
    '/?next=%2Fwelcome': '/?next=%2Fwelcome',
    '/import': '/import',
    '/import/presto': '/import/presto',
    'https://evil.example/': '/?next=%2Fdashboard',
    '//evil.example/import': '/?next=%2Fdashboard',
    '/import@evil.example': '/?next=%2Fdashboard',
    '/?next=https://evil.example': '/?next=%2Fdashboard',
    '/?next=//evil.example&code=X&oobCode=Y': '/?next=%2Fdashboard',
    '': '/?next=%2Fdashboard',
  };
  for (const [returnPath, expected] of Object.entries(cases)) {
    const { ask, sent } = endpointHarness({ seed: LISTED });
    await ask('rider@example.com', { returnPath });
    assert.equal(sent[0].url, `https://transitstats.fyi${expected}`, returnPath);
  }
  assert.equal(signInEmail(DIRECT_LINK).subject, 'Your TransitStats sign-in link');
});
