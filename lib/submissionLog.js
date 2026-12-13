'use strict';

const fs = require('fs');
const path = require('path');

function createLog(file, origin) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return (result, report) => {
    const { user, month, year, minutes, studies, credithours, pioneer, remarks } = report;
    const outcome = result.existed ? 'already_existed' : result.ok ? 'sent' : 'failed';
    const line = {
      at: new Date().toISOString(), origin, publisher: user.id, name: result.name,
      month, year, minutes, studies, credithours, pioneer, remarks, result: outcome, error: result.error ?? null,
    };
    fs.appendFileSync(file, JSON.stringify(line) + '\n');
  };
}

module.exports = { createLog };
