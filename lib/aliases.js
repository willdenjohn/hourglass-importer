'use strict';

const { normalize } = require('./text');
const { readJsonFile, writeFileAtomic } = require('./files');

function loadAliases(file) {
  const content = readJsonFile(file, {});
  return new Map(Object.entries(content).map(([name, id]) => [normalize(name), Number(id)]));
}

function saveAlias(file, name, id) {
  const current = readJsonFile(file, {});
  current[name] = Number(id);
  writeFileAtomic(file, JSON.stringify(current, null, 2) + '\n');
}

module.exports = { loadAliases, saveAlias };
