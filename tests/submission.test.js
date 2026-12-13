'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { submitReports, countResults } = require('../lib/submission');
const { paths } = require('../lib/paths');
const { createFakeHourglass, temporaryFolder } = require('./support');

const PERIOD = { month: 9, year: 2026 };

const item = (id, name, extra = {}) => ({
  status: 'send', row: id, id, formName: name, hourglassName: name, participated: true, hours: null, credit: null, studies: null, pioneer: '', alerts: [], ...extra,
});

function setup(options = {}) {
  const folder = temporaryFolder();
  const hourglass = createFakeHourglass(options);
  const client = hourglass.createClient();
  const submit = (items, extra = {}) => submitReports(client, { folder, items, ...PERIOD, origin: 'test', ...extra });
  return { folder, hourglass, client, submit, logFile: paths(folder).log(PERIOD.month, PERIOD.year) };
}

const readLog = file => fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse);
const byId = (items, id) => items.find(entry => entry.id === id);

test('sends the pending reports, marks them in the review and writes the log', async () => {
  const { submit, hourglass, logFile } = setup();
  const outcome = await submit([item(1001, 'Ana'), item(1004, 'Daniel')]);
  assert.equal(outcome.withErrors.length, 0);
  assert.deepEqual(countResults(outcome.results), { sent: 2, existed: 0, failed: 0 });
  assert.equal(hourglass.state.created.length, 2);
  assert.ok(outcome.items.every(entry => entry.status === 'already_sent' && entry.alerts[0].code === 'sent_by_importer'));
  const log = readLog(logFile);
  assert.deepEqual(log.map(entry => [entry.publisher, entry.origin, entry.result]), [[1001, 'test', 'sent'], [1004, 'test', 'sent']]);
});

test('reports already in Hourglass are marked but not sent again nor logged', async () => {
  const { submit, hourglass, logFile } = setup();
  hourglass.state.reports.push({ user: { id: 1001 }, month: 9, year: 2026, reported_at: 'now' });
  const outcome = await submit([item(1001, 'Ana'), item(1004, 'Daniel')]);
  assert.equal(hourglass.state.created.length, 1);
  assert.equal(byId(outcome.items, 1001).status, 'already_sent');
  assert.equal(readLog(logFile).length, 1);
  assert.deepEqual(countResults(outcome.results), { sent: 1, existed: 0, failed: 0 });
});

test('rows with errors stop everything before any request or callback', async () => {
  const { submit, hourglass, folder } = setup();
  const calls = [];
  const outcome = await submit([item(1001, 'Ana'), item(1004, 'Daniel', { pioneer: 'Regular', hours: 50, credit: 10 })], { onValid: total => calls.push(total) });
  assert.equal(outcome.withErrors.length, 1);
  assert.deepEqual(outcome.results, []);
  assert.deepEqual(calls, []);
  assert.equal(hourglass.state.created.length, 0);
  assert.equal(outcome.items.find(entry => entry.id === 1001).status, 'send');
  assert.equal(fs.existsSync(path.join(folder, '.send.lock')), false);
});

test('onValid announces the total once, before the progress reports', async () => {
  const { submit } = setup();
  const events = [];
  await submit([item(1001, 'Ana'), item(1004, 'Daniel'), item(1009, 'Heitor')], {
    onValid: total => events.push(['start', total]),
    onProgress: (result, done, total) => events.push(['progress', done, total, result.ok]),
  });
  assert.deepEqual(events, [['start', 3], ['progress', 1, 3, true], ['progress', 2, 3, true], ['progress', 3, 3, true]]);
});

test('the limit caps how many reports are sent', async () => {
  const { submit, hourglass } = setup();
  const outcome = await submit([item(1001, 'Ana'), item(1004, 'Daniel'), item(1009, 'Heitor')], { limit: 1 });
  assert.equal(hourglass.state.created.length, 1);
  assert.equal(outcome.items.filter(entry => entry.status === 'send').length, 2);
});

test('a permanent failure is counted, logged and the row stays ready to send', async () => {
  const { submit, logFile } = setup({ failures: { 1004: 'permanent' } });
  const outcome = await submit([item(1001, 'Ana'), item(1004, 'Daniel')]);
  assert.deepEqual(countResults(outcome.results), { sent: 1, existed: 0, failed: 1 });
  assert.equal(byId(outcome.items, 1004).status, 'send');
  assert.equal(byId(outcome.items, 1001).status, 'already_sent');
  assert.deepEqual(readLog(logFile).map(entry => entry.result), ['sent', 'failed']);
});

test('another submission holding the lock makes it fail with send_in_progress and sends nothing', async () => {
  const { submit, hourglass, folder } = setup();
  fs.writeFileSync(path.join(folder, '.send.lock'), JSON.stringify({ pid: process.pid }));
  await assert.rejects(submit([item(1001, 'Ana')]), { code: 'send_in_progress', status: 409 });
  assert.equal(hourglass.state.created.length, 0);
});

test('the lock is released when a callback throws', async () => {
  const { submit, folder } = setup();
  await assert.rejects(submit([item(1001, 'Ana')], { onValid: () => { throw new Error('closed connection'); } }), /closed connection/);
  assert.equal(fs.existsSync(path.join(folder, '.send.lock')), false);
});

test('countResults separates sent, existing and failed', () => {
  assert.deepEqual(countResults([{ ok: true }, { ok: true, existed: true }, { ok: false }, { ok: true }]), { sent: 2, existed: 1, failed: 1 });
  assert.deepEqual(countResults([]), { sent: 0, existed: 0, failed: 0 });
});
