'use strict';

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeFileAtomic, readJsonFile } = require('../lib/files');
const { loadSession, saveSession } = require('../lib/session');
const { loadAliases } = require('../lib/matching');
const { saveAlias } = require('../lib/service');
const { rememberedMapping, rememberMapping } = require('../lib/spreadsheet');
const { startServer, SESSION } = require('./support');
const { createTranslator, LANGUAGES } = require('../lib/i18n');
const { renderError } = require('../lib/alerts');

function sandbox() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'files-test-'));
  return { folder, cleanup: () => fs.rmSync(folder, { recursive: true, force: true }) };
}

const leftovers = folder => fs.readdirSync(folder).filter(name => name.endsWith('.tmp'));

test('atomic write creates and replaces the file without leaving temporary files', () => {
  const { folder, cleanup } = sandbox();
  try {
    const file = path.join(folder, 'data.json');
    writeFileAtomic(file, 'first');
    writeFileAtomic(file, 'second');
    assert.equal(fs.readFileSync(file, 'utf8'), 'second');
    assert.deepEqual(leftovers(folder), []);
  } finally {
    cleanup();
  }
});

test('a failure while writing keeps the previous content and cleans the temporary file', () => {
  const { folder, cleanup } = sandbox();
  const rename = mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); });
  try {
    const file = path.join(folder, 'data.json');
    fs.writeFileSync(file, 'original');
    assert.throws(() => writeFileAtomic(file, 'new content'), { code: 'ENOSPC' });
    assert.equal(fs.readFileSync(file, 'utf8'), 'original');
    assert.deepEqual(leftovers(folder), []);
  } finally {
    rename.mock.restore();
    cleanup();
  }
});

test('a failure creating the temporary file leaves the original untouched', () => {
  const { folder, cleanup } = sandbox();
  const file = path.join(folder, 'data.json');
  fs.writeFileSync(file, 'original');
  const write = mock.method(fs, 'writeFileSync', () => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); });
  try {
    assert.throws(() => writeFileAtomic(file, 'new content'), { code: 'ENOSPC' });
  } finally {
    write.mock.restore();
  }
  try {
    assert.equal(fs.readFileSync(file, 'utf8'), 'original');
    assert.deepEqual(leftovers(folder), []);
  } finally {
    cleanup();
  }
});

test('private files are written with restricted permissions', { skip: process.platform === 'win32' }, () => {
  const { folder, cleanup } = sandbox();
  try {
    saveSession(folder, SESSION);
    assert.equal(fs.statSync(path.join(folder, 'session.json')).mode & 0o777, 0o600);
  } finally {
    cleanup();
  }
});

test('readJsonFile returns the fallback, the parsed value or a coded error', () => {
  const { folder, cleanup } = sandbox();
  try {
    const file = path.join(folder, 'data.json');
    assert.deepEqual(readJsonFile(file, { empty: true }), { empty: true });
    fs.writeFileSync(file, '{"a":1}');
    assert.deepEqual(readJsonFile(file, {}), { a: 1 });
    fs.writeFileSync(file, '{broken');
    assert.throws(() => readJsonFile(file, {}), error => error.code === 'file_corrupted' && error.params.file === 'data.json');
  } finally {
    cleanup();
  }
});

test('corrupted session and aliases files raise file_corrupted and are never overwritten', () => {
  const { folder, cleanup } = sandbox();
  try {
    const session = path.join(folder, 'session.json');
    fs.writeFileSync(session, '{broken');
    assert.throws(() => loadSession(folder), { code: 'file_corrupted' });
    assert.equal(fs.readFileSync(session, 'utf8'), '{broken');

    const aliases = path.join(folder, 'aliases.json');
    fs.writeFileSync(aliases, 'oops');
    assert.throws(() => loadAliases(aliases), { code: 'file_corrupted' });
    assert.throws(() => saveAlias(aliases, 'Ana', 1001), { code: 'file_corrupted' });
    assert.equal(fs.readFileSync(aliases, 'utf8'), 'oops');
  } finally {
    cleanup();
  }
});

test('a corrupted remembered-format file is set aside and ignored', () => {
  const { folder, cleanup } = sandbox();
  try {
    const mappings = path.join(folder, 'mappings.json');
    fs.writeFileSync(mappings, '{broken');
    assert.equal(rememberedMapping(mappings, ['Name']), null);
    assert.equal(fs.existsSync(mappings), false);
    assert.equal(fs.readFileSync(`${mappings}.corrupt`, 'utf8'), '{broken');
    rememberMapping(mappings, ['Name'], { name: [0] });
    assert.deepEqual(rememberedMapping(mappings, ['Name']).name, [0]);
  } finally {
    cleanup();
  }
});

test('the API explains a damaged file instead of failing with a generic error', async () => {
  const app = await startServer({ language: 'pt-BR' });
  try {
    fs.writeFileSync(path.join(app.folder, 'aliases.json'), '{broken');
    const saved = await app.call('/api/aliases', 'POST', { name: 'Ana', id: 1001 });
    assert.equal(saved.status, 500);
    assert.equal(saved.data.error, 'file_corrupted');
    assert.match(saved.data.message, /aliases\.json/);
    assert.equal(fs.readFileSync(path.join(app.folder, 'aliases.json'), 'utf8'), '{broken');

    fs.writeFileSync(path.join(app.folder, 'session.json'), '{broken');
    const session = await app.call('/api/session');
    assert.equal(session.data.error, 'file_corrupted');
  } finally {
    await app.close();
  }
});

test('file_corrupted is translated in every language', () => {
  for (const language of LANGUAGES) {
    const text = renderError(createTranslator(language), { code: 'file_corrupted', params: { file: 'x.json' } });
    assert.ok(text.includes('x.json'), language);
    assert.ok(!text.startsWith('error.'), language);
  }
});
