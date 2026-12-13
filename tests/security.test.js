'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { isInside } = require('../lib/files');
const { createTranslator, LANGUAGES } = require('../lib/i18n');
const { renderError } = require('../lib/alerts');
const { startServer } = require('./support');

const EXTENSION_ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const aliasesFile = app => path.join(app.folder, 'aliases.json');

test('JSON routes refuse bodies that are not declared as JSON', async () => {
  const app = await startServer();
  try {
    const body = JSON.stringify({ name: 'Ana', id: 1001 });
    for (const headers of [{ 'Content-Type': 'text/plain' }, { 'Content-Type': 'application/x-www-form-urlencoded' }, {}]) {
      const response = await fetch(`${app.base}/api/aliases`, { method: 'POST', headers: { Origin: EXTENSION_ORIGIN, ...headers }, body });
      assert.equal(response.status, 415, JSON.stringify(headers));
      assert.equal((await response.json()).error, 'unsupported_media_type');
    }
    assert.equal(fs.existsSync(aliasesFile(app)), false);
  } finally {
    await app.close();
  }
});

test('JSON routes accept application/json with parameters', async () => {
  const app = await startServer();
  try {
    const response = await fetch(`${app.base}/api/aliases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', Origin: EXTENSION_ORIGIN },
      body: JSON.stringify({ name: 'Ana', id: 1001 }),
    });
    assert.equal(response.status, 200);
    assert.equal(JSON.parse(fs.readFileSync(aliasesFile(app), 'utf8')).Ana, 1001);
  } finally {
    await app.close();
  }
});

test('the session cannot be replaced by a plain-text request from another extension', async () => {
  const app = await startServer();
  try {
    const before = fs.readFileSync(path.join(app.folder, 'session.json'), 'utf8');
    const response = await fetch(`${app.base}/api/session`, {
      method: 'POST',
      headers: { Origin: EXTENSION_ORIGIN, 'Content-Type': 'text/plain' },
      body: JSON.stringify({ hglogin: 'x', xsrf: 'y' }),
    });
    assert.equal(response.status, 415);
    assert.equal(fs.readFileSync(path.join(app.folder, 'session.json'), 'utf8'), before);
  } finally {
    await app.close();
  }
});

test('requests addressed to a foreign host name are refused', async () => {
  const app = await startServer();
  try {
    const status = await new Promise((resolve, reject) => {
      const request = http.request(`${app.base}/api/session`, { headers: { Host: 'evil.example' } }, response => {
        response.resume();
        resolve(response.statusCode);
      });
      request.on('error', reject);
      request.end();
    });
    assert.equal(status, 403);
  } finally {
    await app.close();
  }
});

test('pages from other sites cannot post even with valid JSON', async () => {
  const app = await startServer();
  try {
    const response = await app.call('/api/aliases', 'POST', { name: 'Ana', id: 1001 }, { Origin: 'https://evil.example' });
    assert.equal(response.status, 403);
    assert.equal(fs.existsSync(aliasesFile(app)), false);
  } finally {
    await app.close();
  }
});

test('isInside accepts only paths within the base folder', () => {
  const base = path.join(path.sep, 'app', 'public');
  assert.equal(isInside(base, path.join(base, 'js', 'app.js')), true);
  assert.equal(isInside(base, base), true);
  assert.equal(isInside(base, `${base}-private${path.sep}secret.txt`), false);
  assert.equal(isInside(base, path.join(base, '..', 'server.js')), false);
  assert.equal(isInside(base, path.join(path.sep, 'other')), false);
});

test('unsupported_media_type is translated in every language', () => {
  for (const language of LANGUAGES) {
    const text = renderError(createTranslator(language), { code: 'unsupported_media_type' });
    assert.ok(!text.startsWith('error.'), language);
  }
});
