/**
 * Tests for parseStopSignImage stop-code handling (lib/gemini.js).
 * The Gemini model is faked, so no network calls happen.
 * Run with: node test_gemini.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

let responses = [];
let prompts = [];
let askedModel = null;
let responseExtras = {};

class FakeGenerativeAI {
  getGenerativeModel({ model }) {
    askedModel = model;
    return {
      generateContent: async (parts) => {
        prompts.push(parts[1].text);
        const text = responses.length > 0 ? responses.shift() : 'null';
        return { response: { text: () => text, ...responseExtras } };
      },
    };
  }
}

const geminiPath = require.resolve('./lib/gemini');
delete require.cache[geminiPath];
const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === '@google/generative-ai') return { GoogleGenerativeAI: FakeGenerativeAI };
  return originalLoad(request, parent, isMain);
};
let parseStopSignImage;
try {
  ({ parseStopSignImage } = require('./lib/gemini'));
} finally {
  Module._load = originalLoad;
}

function firstPass(stopCode) {
  return JSON.stringify({
    stopCode,
    stopName: 'Spadina / College',
    routes: [{ route: '510', agency: 'TTC' }],
  });
}

async function parseWith(first, focused) {
  responses = focused === undefined ? [first] : [first, focused];
  prompts = [];
  return parseStopSignImage('fake-image', 'image/jpeg');
}

test('gemini: texting number as stopCode is rejected and the focused pass runs', async () => {
  const parsed = await parseWith(firstPass('898882'), '11985');
  assert.equal(parsed.stopCode, '11985');
  assert.equal(prompts.length, 2);
});

test('gemini: numeric texting number as stopCode is rejected', async () => {
  const parsed = await parseWith(firstPass(898882), '11985');
  assert.equal(parsed.stopCode, '11985');
  assert.equal(prompts.length, 2);
});

test('gemini: phone number as stopCode is rejected and the focused pass runs', async () => {
  const parsed = await parseWith(firstPass('4165551234'), '11985');
  assert.equal(parsed.stopCode, '11985');
  assert.equal(prompts.length, 2);
});

test('gemini: focused sentence picks the first number that is not a texting number', async () => {
  const parsed = await parseWith(firstPass(null), 'Text 898882 with stop code 11985.');
  assert.equal(parsed.stopCode, '11985');
});

test('gemini: focused reply skips written-out phone numbers and stray short numbers', async () => {
  for (const reply of ['Call 416-555-0123, stop 11985', '1 sticker: (416) 555-0123, stop 11985']) {
    assert.equal((await parseWith(firstPass(null), reply)).stopCode, '11985', reply);
  }
  assert.equal((await parseWith(firstPass(null), 'Call 416-555-0123')).stopCode, null);
});

test('gemini: focused reply with only a texting number yields no stop code', async () => {
  const parsed = await parseWith(firstPass(null), '898882');
  assert.equal(parsed.stopCode, null);
});

test('gemini: valid stop codes are kept without a focused pass', async () => {
  for (const code of ['110', '8128', '11985', '1234567']) {
    const parsed = await parseWith(firstPass(code));
    assert.equal(parsed.stopCode, code, code);
    assert.equal(prompts.length, 1, code);
  }
});

test('gemini: both prompts say the number you text TO is not the stop code', async () => {
  await parseWith(firstPass('898882'), '11985');
  assert.equal(prompts.length, 2);
  assert.match(prompts[0], /text TO is not the stop code/);
  assert.match(prompts[1], /text TO is not the stop code/);
});

test('gemini: logs token use, and warns when another model answered', async (t) => {
  const infos = t.mock.method(console, 'log', () => {});
  const warns = t.mock.method(console, 'warn', () => {});
  t.after(() => { responseExtras = {}; });
  const usageMetadata = { promptTokenCount: 1337, candidatesTokenCount: 86 };

  await parseWith(firstPass('11985'));
  responseExtras = { modelVersion: askedModel, usageMetadata };
  await parseWith(firstPass('11985'));
  assert.equal(warns.mock.callCount(), 0);
  const logged = JSON.stringify(infos.mock.calls.map((call) => call.arguments));
  assert.match(logged, /1337/);
  assert.ok(logged.includes(askedModel));

  responseExtras = { modelVersion: 'some-other-model', usageMetadata };
  const parsed = await parseWith(firstPass('11985'));
  assert.equal(parsed.stopCode, '11985');
  assert.equal(warns.mock.callCount(), 1);
  assert.match(JSON.stringify(warns.mock.calls[0].arguments), /some-other-model/);
});
