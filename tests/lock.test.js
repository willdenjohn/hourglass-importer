'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { acquireLock, withLock, isProcessAlive } = require('../lib/lock');

const MINUTE = 60 * 1000;
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function lockFolder() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-test-'));
  return { folder, file: path.join(folder, '.send.lock'), cleanup: () => fs.rmSync(folder, { recursive: true, force: true }) };
}

const writeLock = (file, content) => fs.writeFileSync(file, JSON.stringify(content));

function backdate(file, minutes) {
  const old = new Date(Date.now() - minutes * MINUTE);
  fs.utimesSync(file, old, old);
}

test('lock owned by a dead process is taken over immediately', () => {
  const { file, cleanup } = lockFolder();
  try {
    writeLock(file, { pid: 999999, startedAt: new Date().toISOString() });
    const release = acquireLock(file, { isAlive: () => false });
    assert.equal(typeof release, 'function');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, process.pid);
    release();
    assert.equal(fs.existsSync(file), false);
  } finally {
    cleanup();
  }
});

test('lock owned by a live process blocks', () => {
  const { file, cleanup } = lockFolder();
  try {
    writeLock(file, { pid: 4242, startedAt: new Date().toISOString() });
    const checked = [];
    const release = acquireLock(file, { isAlive: pid => { checked.push(pid); return true; } });
    assert.equal(release, null);
    assert.deepEqual(checked, [4242]);
  } finally {
    cleanup();
  }
});

test('lock without a readable pid only expires by age', () => {
  const { file, cleanup } = lockFolder();
  try {
    fs.writeFileSync(file, '{}');
    assert.equal(acquireLock(file, { isAlive: () => false }), null);
    fs.writeFileSync(file, 'not json');
    assert.equal(acquireLock(file, { isAlive: () => false }), null);
    backdate(file, 31);
    assert.equal(typeof acquireLock(file, { isAlive: () => false }), 'function');
  } finally {
    cleanup();
  }
});

test('lock from a live process but older than the limit is discarded', () => {
  const { file, cleanup } = lockFolder();
  try {
    writeLock(file, { pid: 4242 });
    backdate(file, 31);
    assert.equal(typeof acquireLock(file, { isAlive: () => true }), 'function');
  } finally {
    cleanup();
  }
});

test('two acquisitions in the same process do not overlap', () => {
  const { file, cleanup } = lockFolder();
  try {
    const first = acquireLock(file);
    assert.equal(typeof first, 'function');
    assert.equal(acquireLock(file), null);
    first();
    assert.equal(typeof acquireLock(file), 'function');
  } finally {
    cleanup();
  }
});

test('isProcessAlive tells the current process from a finished one', () => {
  assert.equal(isProcessAlive(process.pid), true);
  assert.equal(isProcessAlive(0), false);
  assert.equal(isProcessAlive(-5), false);
  assert.equal(isProcessAlive('abc'), false);
  assert.equal(isProcessAlive(2 ** 31), false);
});

test('withLock keeps a long task alive by refreshing the lock', async () => {
  const { folder, file, cleanup } = lockFolder();
  try {
    await withLock(folder, async () => {
      backdate(file, 29);
      const before = fs.statSync(file).mtimeMs;
      await wait(120);
      assert.ok(fs.statSync(file).mtimeMs > before + 20 * MINUTE);
    }, { heartbeat: 20 });
    assert.equal(fs.existsSync(file), false);
  } finally {
    cleanup();
  }
});

test('heartbeat stops after the lock is released and never recreates the file', async () => {
  const { folder, file, cleanup } = lockFolder();
  try {
    await withLock(folder, async () => {}, { heartbeat: 10 });
    await wait(80);
    assert.equal(fs.existsSync(file), false);
  } finally {
    cleanup();
  }
});

test('lock is released and the error propagates when the task fails', async () => {
  const { folder, file, cleanup } = lockFolder();
  try {
    await assert.rejects(withLock(folder, async () => { throw new Error('boom'); }, { heartbeat: 10 }), /boom/);
    assert.equal(fs.existsSync(file), false);
  } finally {
    cleanup();
  }
});

test('withLock reports send_in_progress with status 409 while another live process holds it', async () => {
  const { folder, file, cleanup } = lockFolder();
  try {
    writeLock(file, { pid: 4242 });
    await assert.rejects(
      withLock(folder, async () => {}, { isAlive: () => true }),
      error => error.code === 'send_in_progress' && error.status === 409,
    );
  } finally {
    cleanup();
  }
});
