'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const TESTS_FOLDER = path.join(__dirname, '..', 'tests');
const TEST_FILE = /\.test\.js$/;

function listTests(folder = TESTS_FOLDER) {
  return fs.readdirSync(folder)
    .filter(name => TEST_FILE.test(name))
    .sort()
    .map(name => path.join(folder, name));
}

function run() {
  const result = spawnSync(process.execPath, ['--test', ...listTests()], { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
}

if (require.main === module) run();

module.exports = { listTests };
