'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

const PERIOD = { month: 9, year: 2026 };
const encoder = new TextEncoder();
const original = globalThis.fetch;
let requests;

const loadApi = () => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'api.js')).href).then(module => module.api);

function streamOf(chunks, { failWith } = {}) {
  const queue = chunks.map(chunk => (typeof chunk === 'string' ? encoder.encode(chunk) : chunk));
  return new ReadableStream({
    pull(controller) {
      if (queue.length) return controller.enqueue(queue.shift());
      if (failWith) return controller.error(failWith);
      return controller.close();
    },
  });
}

function respondWith(body, init = { status: 200 }) {
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return new Response(body, init);
  };
}

const line = event => `${JSON.stringify(event)}\n`;
const END = { type: 'end', sent: 2, existed: 0, failed: 0, reviewSaved: true };

async function collect(api, items = []) {
  const events = [];
  const outcome = await api.send(PERIOD, items, event => events.push(event)).then(() => null, error => error);
  return { events, error: outcome };
}

beforeEach(() => { requests = []; });
afterEach(() => { globalThis.fetch = original; });

test('events arrive complete even when chunks cut lines and characters in half', async () => {
  const api = await loadApi();
  const bytes = encoder.encode(line({ type: 'start', total: 2 }) + line({ type: 'progress', done: 1, total: 2, name: 'Conceição' }) + line(END));
  respondWith(streamOf([bytes.slice(0, 7), bytes.slice(7, 61), bytes.slice(61, 62), bytes.slice(62)]));
  const { events, error } = await collect(api);
  assert.equal(error, null);
  assert.deepEqual(events.map(event => event.type), ['start', 'progress', 'end']);
  assert.equal(events[1].name, 'Conceição');
});

test('the confirmation, items and language travel with the request', async () => {
  const api = await loadApi();
  respondWith(streamOf([line(END)]));
  await collect(api, [{ id: 1001 }]);
  const [{ url, options }] = requests;
  assert.match(url, /^\/api\/send\?month=9&year=2026/);
  assert.equal(options.method, 'POST');
  assert.deepEqual(JSON.parse(options.body), { items: [{ id: 1001 }], confirmation: 'SEND' });
  assert.ok(options.headers['X-Language']);
});

test('a final line without a newline is not lost', async () => {
  const api = await loadApi();
  respondWith(streamOf([line({ type: 'start', total: 1 }), JSON.stringify(END)]));
  const { events, error } = await collect(api);
  assert.equal(error, null);
  assert.equal(events.at(-1).type, 'end');
});

test('a stream that closes without the end event is reported as interrupted', async () => {
  const api = await loadApi();
  respondWith(streamOf([line({ type: 'start', total: 3 }), line({ type: 'progress', done: 1, total: 3, name: 'Ana' })]));
  const { events, error } = await collect(api);
  assert.equal(events.length, 2);
  assert.equal(error.code, 'send_interrupted');
});

test('a connection that drops mid-stream is reported as interrupted after delivering what arrived', async () => {
  const api = await loadApi();
  respondWith(streamOf([line({ type: 'start', total: 3 })], { failWith: new TypeError('network error') }));
  const { events, error } = await collect(api);
  assert.equal(events.length, 1);
  assert.equal(error.code, 'send_interrupted');
});

test('an unreadable line is reported as interrupted instead of crashing the dialog', async () => {
  const api = await loadApi();
  respondWith(streamOf([line({ type: 'start', total: 1 }), '{broken\n']));
  const { error } = await collect(api);
  assert.equal(error.code, 'send_interrupted');
});

test('server errors keep their own code', async () => {
  const api = await loadApi();
  respondWith(JSON.stringify({ error: 'send_in_progress' }), { status: 409, headers: { 'Content-Type': 'application/json' } });
  const { error } = await collect(api);
  assert.equal(error.code, 'send_in_progress');
  assert.equal(error.status, 409);
});

test('send_interrupted is translated in every language', () => {
  const { LANGUAGES, createTranslator } = require('../lib/i18n');
  const { renderError } = require('../lib/alerts');
  for (const language of LANGUAGES) {
    assert.ok(!renderError(createTranslator(language), { code: 'send_interrupted' }).startsWith('error.'), language);
  }
});
