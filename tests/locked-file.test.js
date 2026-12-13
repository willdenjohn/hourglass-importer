'use strict';

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeFileAtomic } = require('../lib/files');
const { writeReview, readReview } = require('../lib/review');
const { createTranslator, LANGUAGES } = require('../lib/i18n');
const { renderError } = require('../lib/alerts');
const { startServer, formsSpreadsheet, parseNdjson } = require('./support');

const PERIOD = 'month=9&year=2026';
const t = createTranslator('en');
const fail = code => () => { throw Object.assign(new Error(code), { code }); };

function sandbox() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'locked-test-'));
  return { folder, cleanup: () => fs.rmSync(folder, { recursive: true, force: true }) };
}

async function prepared(app) {
  const uploaded = await app.call('/api/spreadsheet', 'POST', formsSpreadsheet());
  return (await app.call(`/api/prepare?${PERIOD}`, 'POST', { id: uploaded.data.id, mapping: uploaded.data.mapping })).data.items;
}

for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
  test(`${code} while replacing a file becomes file_locked and keeps the original`, () => {
    const { folder, cleanup } = sandbox();
    const file = path.join(folder, 'review-2026-09.xlsx');
    fs.writeFileSync(file, 'original');
    const rename = mock.method(fs, 'renameSync', fail(code));
    try {
      assert.throws(() => writeFileAtomic(file, 'new'), error => error.code === 'file_locked' && error.params.file === 'review-2026-09.xlsx');
    } finally {
      rename.mock.restore();
    }
    try {
      assert.equal(fs.readFileSync(file, 'utf8'), 'original');
      assert.deepEqual(fs.readdirSync(folder).filter(name => name.endsWith('.tmp')), []);
    } finally {
      cleanup();
    }
  });
}

test('other write failures keep their own code', () => {
  const { folder, cleanup } = sandbox();
  const rename = mock.method(fs, 'renameSync', fail('ENOSPC'));
  try {
    assert.throws(() => writeFileAtomic(path.join(folder, 'x.json'), 'data'), { code: 'ENOSPC' });
  } finally {
    rename.mock.restore();
    cleanup();
  }
});

test('the review spreadsheet is replaced atomically and survives a locked file', () => {
  const { folder, cleanup } = sandbox();
  const file = path.join(folder, 'review.xlsx');
  const items = [{ status: 'send', row: 2, formName: 'Ana', id: 1001, hourglassName: 'Ana', participated: true, alerts: [] }];
  try {
    writeReview(file, items, t);
    const rename = mock.method(fs, 'renameSync', fail('EBUSY'));
    try {
      assert.throws(() => writeReview(file, [], t), { code: 'file_locked' });
    } finally {
      rename.mock.restore();
    }
    assert.equal(readReview(file).length, 1);
  } finally {
    cleanup();
  }
});

test('saving the review while the file is open elsewhere answers 423 with a clear message', async () => {
  const app = await startServer({ language: 'pt-BR' });
  try {
    const items = await prepared(app);
    const rename = mock.method(fs, 'renameSync', fail('EBUSY'));
    let response;
    try {
      response = await app.call(`/api/review?${PERIOD}`, 'PUT', { items });
    } finally {
      rename.mock.restore();
    }
    assert.equal(response.status, 423);
    assert.equal(response.data.error, 'file_locked');
    assert.match(response.data.message, /review-2026-09\.xlsx/);
    assert.match(response.data.message, /Excel/);
    assert.equal((await app.call(`/api/review?${PERIOD}`)).data.items.length, items.length);
  } finally {
    await app.close();
  }
});

test('a review that cannot be saved after sending still reports the sent reports', async () => {
  const app = await startServer();
  try {
    const items = await prepared(app);
    const rename = mock.method(fs, 'renameSync', fail('EBUSY'));
    let events;
    try {
      events = parseNdjson((await app.call(`/api/send?${PERIOD}`, 'POST', { items, confirmation: 'SEND' })).data);
    } finally {
      rename.mock.restore();
    }
    const end = events.find(event => event.type === 'end');
    assert.ok(end, 'the stream must finish with an end event');
    assert.equal(end.sent, app.hourglass.state.created.length);
    assert.ok(end.sent > 0);
    assert.equal(end.reviewSaved, false);
  } finally {
    await app.close();
  }
});

test('a normal send reports the review as saved', async () => {
  const app = await startServer();
  try {
    const items = await prepared(app);
    const end = parseNdjson((await app.call(`/api/send?${PERIOD}`, 'POST', { items, confirmation: 'SEND' })).data).find(event => event.type === 'end');
    assert.equal(end.reviewSaved, true);
  } finally {
    await app.close();
  }
});

test('file_locked and the unsaved review warning exist in every language', () => {
  for (const language of LANGUAGES) {
    const translate = createTranslator(language);
    const text = renderError(translate, { code: 'file_locked', params: { file: 'x.xlsx' } });
    assert.ok(text.includes('x.xlsx'), language);
    assert.notEqual(translate('send.reviewNotSaved'), 'send.reviewNotSaved', language);
  }
});
