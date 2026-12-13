'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const workflow = () => fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');

test('the workflow runs on pushes and pull requests to main', () => {
  const text = workflow();
  assert.match(text, /^on:/m);
  assert.match(text, /push:\s*\n\s+branches:\s*\[main\]/);
  assert.match(text, /pull_request:/);
});

test('the workflow covers Windows and Linux on the supported Node versions', () => {
  const text = workflow();
  for (const system of ['ubuntu-latest', 'windows-latest']) assert.ok(text.includes(system), system);
  for (const version of ['20', '22', '24']) assert.match(text, new RegExp(`node:\\s*\\[[^\\]]*\\b${version}\\b`), `node ${version}`);
});

test('the workflow installs from the lock file, lints and tests, in that order', () => {
  const text = workflow();
  const steps = ['npm ci', 'npm run lint', 'npm test'].map(command => text.indexOf(command));
  assert.ok(steps.every(index => index > -1), 'all steps present');
  assert.deepEqual([...steps].sort((a, b) => a - b), steps);
  assert.match(text, /actions\/checkout@v\d+/);
  assert.match(text, /actions\/setup-node@v\d+/);
});

test('the workflow gives the token read-only permissions', () => {
  assert.match(workflow(), /permissions:\s*\n\s+contents:\s*read/);
});

test('the spreadsheet library is pinned by integrity hash in the lock file', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const entry = lock.packages['node_modules/xlsx'];
  assert.match(entry.integrity, /^sha512-/);
  assert.equal(entry.resolved, require('../package.json').dependencies.xlsx);
});

test('the test command does not depend on glob expansion, which Node 20 lacks', () => {
  const { scripts } = require('../package.json');
  assert.equal(scripts.test, 'node scripts/run-tests.js');
});

test('the test runner lists only test files, sorted, and ignores helpers', () => {
  const { listTests } = require('../scripts/run-tests');
  const folder = fs.mkdtempSync(path.join(require('os').tmpdir(), 'runner-test-'));
  try {
    for (const name of ['b.test.js', 'a.test.js', 'support.js', 'notes.md', 'c.test.json']) fs.writeFileSync(path.join(folder, name), '');
    assert.deepEqual(listTests(folder).map(file => path.basename(file)), ['a.test.js', 'b.test.js']);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('local data stays out of the repository', () => {
  const ignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split(/\r?\n/);
  for (const entry of ['session.json', 'aliases.json', 'reviews/', 'mappings.json']) {
    assert.ok(ignore.some(line => line.replace(/^\//, '') === entry), entry);
  }
});
