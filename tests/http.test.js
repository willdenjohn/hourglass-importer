'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const { HttpError, readBody, readJson, sendJson, isOriginAllowed, requestLanguage, createStaticServer, MAX_BODY_SIZE } = require('../lib/http');

function request(body, headers = {}) {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
  stream.headers = headers;
  return stream;
}

function response() {
  const result = { headers: {}, chunks: [], ended: false };
  result.writeHead = (status, headers) => { result.status = status; Object.assign(result.headers, headers); };
  result.end = chunk => { if (chunk) result.chunks.push(Buffer.from(chunk)); result.ended = true; };
  result.write = chunk => { result.chunks.push(Buffer.from(chunk)); return true; };
  result.on = () => result;
  result.once = () => result;
  result.emit = () => true;
  return result;
}

test('HttpError carries status, code and params', () => {
  const error = new HttpError(422, 'columns_missing', { fields: ['name'] });
  assert.equal(error.status, 422);
  assert.equal(error.code, 'columns_missing');
  assert.deepEqual(error.params, { fields: ['name'] });
  assert.ok(error instanceof Error);
});

test('readBody joins chunks and enforces the size limit', async () => {
  assert.equal((await readBody(request('hello'))).toString(), 'hello');
  assert.equal((await readBody(request())).length, 0);
  const big = Readable.from([Buffer.alloc(MAX_BODY_SIZE + 1)]);
  big.headers = {};
  big.destroy = () => {};
  await assert.rejects(readBody(big), { status: 413, code: 'body_too_large' });
});

test('readJson parses JSON, tolerates an empty body and rejects other content types', async () => {
  assert.deepEqual(await readJson(request('{"a":1}', { 'content-type': 'application/json' })), { a: 1 });
  assert.deepEqual(await readJson(request('{"a":1}', { 'content-type': 'application/json; charset=utf-8' })), { a: 1 });
  assert.deepEqual(await readJson(request()), {});
  await assert.rejects(readJson(request('{"a":1}', { 'content-type': 'text/plain' })), { status: 415, code: 'unsupported_media_type' });
  await assert.rejects(readJson(request('{"a":1}')), { status: 415 });
  await assert.rejects(readJson(request('{broken', { 'content-type': 'application/json' })), { status: 400, code: 'invalid_data' });
});

test('sendJson writes status, content type and body', () => {
  const res = response();
  sendJson(res, { ok: true }, 201);
  assert.equal(res.status, 201);
  assert.match(res.headers['Content-Type'], /application\/json/);
  assert.deepEqual(JSON.parse(Buffer.concat(res.chunks).toString()), { ok: true });
});

test('origin rules: local hosts only, same origin or the extension for writes', () => {
  const check = (method, headers) => isOriginAllowed({ method, headers });
  assert.equal(check('GET', { host: 'localhost:3434' }), true);
  assert.equal(check('GET', { host: '127.0.0.1:3434', origin: 'https://other.example' }), true);
  assert.equal(check('GET', { host: 'evil.example' }), false);
  assert.equal(check('GET', {}), false);
  assert.equal(check('POST', { host: 'localhost:3434' }), true);
  assert.equal(check('POST', { host: 'localhost:3434', origin: 'http://localhost:3434' }), true);
  assert.equal(check('POST', { host: 'localhost:3434', origin: 'chrome-extension://abc' }), true);
  assert.equal(check('POST', { host: 'localhost:3434', origin: 'https://evil.example' }), false);
  assert.equal(check('POST', { host: 'localhost.evil.example' }), false);
});

test('request language prefers the query, then the header, then the browser', () => {
  const url = query => new URL(`http://localhost/x${query}`);
  assert.equal(requestLanguage({ headers: { 'x-language': 'es', 'accept-language': 'pt-BR,pt;q=0.9' } }, url('?lang=en')), 'en');
  assert.equal(requestLanguage({ headers: { 'x-language': 'es', 'accept-language': 'pt-BR' } }, url('')), 'es');
  assert.equal(requestLanguage({ headers: { 'accept-language': 'pt-BR,pt;q=0.9' } }, url('')), 'pt-BR');
  assert.equal(requestLanguage({ headers: {} }, url('')), '');
});

test('static server serves public and locale files and refuses everything outside', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'static-test-'));
  try {
    fs.mkdirSync(path.join(root, 'public', 'js'), { recursive: true });
    fs.mkdirSync(path.join(root, 'locales'));
    fs.mkdirSync(path.join(root, 'public-secret'));
    fs.writeFileSync(path.join(root, 'public', 'index.html'), '<p>home</p>');
    fs.writeFileSync(path.join(root, 'public', 'js', 'app.js'), 'export {}');
    fs.writeFileSync(path.join(root, 'locales', 'en.json'), '{"a":"b"}');
    fs.writeFileSync(path.join(root, 'public-secret', 'key.txt'), 'secret');
    const serve = createStaticServer({ publicFolder: path.join(root, 'public'), localesFolder: path.join(root, 'locales') });
    const get = route => new Promise(resolve => {
      const res = response();
      const originalEnd = res.end;
      res.end = chunk => { originalEnd(chunk); resolve(res); };
      serve(res, route);
    });
    const home = await get('/');
    assert.equal(home.status, 200);
    assert.match(home.headers['Content-Type'], /text\/html/);
    assert.equal(home.headers['Cache-Control'], 'no-store');
    assert.equal(Buffer.concat(home.chunks).toString(), '<p>home</p>');
    assert.match((await get('/js/app.js')).headers['Content-Type'], /text\/javascript/);
    assert.match((await get('/locales/en.json')).headers['Content-Type'], /application\/json/);
    for (const route of ['/missing.js', '/js', '/../public-secret/key.txt', '/locales/../../x']) {
      assert.throws(() => serve(response(), route), { status: 404 }, route);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
