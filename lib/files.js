'use strict';

const fs = require('fs');
const path = require('path');

function removeFile(file) {
  try {
    fs.unlinkSync(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

const LOCKED_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);
const HTTP_LOCKED = 423;

function locked(file) {
  return Object.assign(new Error('file_locked'), { code: 'file_locked', status: HTTP_LOCKED, params: { file: path.basename(file) } });
}

function writeFileAtomic(file, content, { mode } = {}) {
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temporary, content, mode === undefined ? undefined : { mode });
    fs.renameSync(temporary, file);
  } catch (error) {
    try {
      removeFile(temporary);
    } catch (cleanupError) {
      error.cleanupError = cleanupError;
    }
    throw LOCKED_CODES.has(error.code) ? locked(file) : error;
  }
}

function corrupted(file) {
  return Object.assign(new Error('file_corrupted'), { code: 'file_corrupted', params: { file: path.basename(file) } });
}

function readJsonFile(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw corrupted(file);
  }
}

function setAsideCorrupted(file) {
  fs.renameSync(file, `${file}.corrupt`);
}

function isInside(base, file) {
  const relative = path.relative(base, file);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

module.exports = { removeFile, writeFileAtomic, readJsonFile, setAsideCorrupted, isInside };
