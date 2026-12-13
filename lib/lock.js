'use strict';

const fs = require('fs');
const path = require('path');
const { removeFile } = require('./files');

const STALE_LOCK = 30 * 60 * 1000;
const HEARTBEAT = 60 * 1000;
const LOCK_NAME = '.send.lock';

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function ownerOf(file) {
  try {
    const { pid } = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Number.isInteger(pid) ? pid : null;
  } catch {
    return null;
  }
}

function isAbandoned(file, isAlive) {
  const owner = ownerOf(file);
  if (owner !== null && !isAlive(owner)) return true;
  return Date.now() - fs.statSync(file).mtimeMs > STALE_LOCK;
}

function acquireLock(file, { isAlive = isProcessAlive } = {}) {
  try {
    if (fs.existsSync(file) && isAbandoned(file, isAlive)) removeFile(file);
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') return null;
    throw error;
  }
  return () => removeFile(file);
}

function keepAlive(file, interval) {
  const timer = setInterval(() => {
    const now = new Date();
    try {
      fs.utimesSync(file, now, now);
    } catch {
      clearInterval(timer);
    }
  }, interval);
  timer.unref();
  return () => clearInterval(timer);
}

async function withLock(folder, task, { heartbeat = HEARTBEAT, isAlive } = {}) {
  const file = path.join(folder, LOCK_NAME);
  const release = acquireLock(file, { isAlive });
  if (!release) throw Object.assign(new Error('send_in_progress'), { code: 'send_in_progress', status: 409 });
  const stopKeepAlive = keepAlive(file, heartbeat);
  try {
    return await task();
  } finally {
    stopKeepAlive();
    release();
  }
}

module.exports = { acquireLock, withLock, isProcessAlive, LOCK_NAME };
