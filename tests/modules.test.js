'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { monthLabel, paths } = require('../lib/paths');
const { loadAliases, saveAlias } = require('../lib/aliases');
const { createLog } = require('../lib/submissionLog');
const { answerPeriod, periodCheck, summarize, prepareReview } = require('../lib/preparation');
const { describeReport, markSent, validateSubmission, sendReports, submitReports, countResults } = require('../lib/submission');
const { createTranslator } = require('../lib/i18n');
const { createFakeHourglass } = require('./support');

const t = createTranslator('en');

function sandbox() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'modules-test-'));
  return { folder, cleanup: () => fs.rmSync(folder, { recursive: true, force: true }) };
}

test('the old catch-all service module is gone', () => {
  assert.equal(fs.existsSync(path.join(__dirname, '..', 'lib', 'service.js')), false);
});

test('every module exposes its public functions', () => {
  for (const fn of [monthLabel, paths, loadAliases, saveAlias, createLog, answerPeriod, periodCheck, summarize, prepareReview, describeReport, markSent, validateSubmission, sendReports, submitReports, countResults]) {
    assert.equal(typeof fn, 'function', fn.name);
  }
});

test('paths builds every file location from one folder', () => {
  const files = paths(path.join(path.sep, 'app'));
  assert.equal(monthLabel(3, 2027), '2027-03');
  assert.equal(path.basename(files.review(3, 2027)), 'review-2027-03.xlsx');
  assert.equal(path.basename(files.log(11, 2026)), 'submissions-2026-11.log');
  assert.equal(path.basename(files.missing('2026-11')), 'missing-2026-11.xlsx');
  assert.equal(path.basename(files.aliases), 'aliases.json');
  assert.equal(path.basename(files.mappings), 'mappings.json');
  assert.equal(path.basename(files.lock), '.send.lock');
  assert.equal(path.dirname(files.review(1, 2026)), files.reviews);
});

test('aliases are saved by name and read back ignoring case and accents', () => {
  const { folder, cleanup } = sandbox();
  try {
    const file = paths(folder).aliases;
    assert.equal(loadAliases(file).size, 0);
    saveAlias(file, 'João da Silva', '1001');
    saveAlias(file, 'Maria', 1002);
    const aliases = loadAliases(file);
    assert.equal(aliases.get('joao da silva'), 1001);
    assert.equal(aliases.get('maria'), 1002);
    saveAlias(file, 'Maria', 1003);
    assert.equal(loadAliases(file).get('maria'), 1003);
  } finally {
    cleanup();
  }
});

test('the submission log appends one JSON line per result with the origin', () => {
  const { folder, cleanup } = sandbox();
  try {
    const file = path.join(folder, 'logs', 'submissions.log');
    const log = createLog(file, 'test');
    const report = { id: 0, user: { id: 7 }, month: 9, year: 2026, minutes: 60, studies: null, credithours: null, pioneer: 'Regular', remarks: null };
    log({ ok: true, name: 'Ana' }, report);
    log({ ok: true, existed: true, name: 'Ana' }, report);
    log({ ok: false, name: 'Ana', error: 'hourglass_http' }, report);
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse);
    assert.deepEqual(lines.map(line => line.result), ['sent', 'already_existed', 'failed']);
    assert.equal(lines[0].origin, 'test');
    assert.equal(lines[0].publisher, 7);
    assert.equal(lines[0].minutes, 60);
    assert.equal(lines[2].error, 'hourglass_http');
    assert.equal('user' in lines[0], false);
    assert.ok(!Number.isNaN(Date.parse(lines[0].at)));
  } finally {
    cleanup();
  }
});

test('the answer window runs from day 20 of the month to the end of the next one', () => {
  assert.deepEqual(answerPeriod(9, 2026), { period: '2026-09', from: '2026-09-20', to: '2026-10-31' });
  assert.deepEqual(answerPeriod(12, 2026), { period: '2026-12', from: '2026-12-20', to: '2027-01-31' });
  assert.equal(answerPeriod(1, 2028).to, '2028-02-29');
  assert.equal(answerPeriod(1, 2027).to, '2027-02-28');
});

test('periodCheck counts only dated answers outside the window', () => {
  const window = answerPeriod(9, 2026);
  assert.equal(periodCheck([{ answeredAt: '2026-09-25' }, { answeredAt: null }], window), null);
  assert.deepEqual(periodCheck([{ answeredAt: '2026-09-25' }, { answeredAt: '2026-08-30' }, { answeredAt: null }], window), { ...window, count: 1, total: 2 });
});

test('summarize counts items by status', () => {
  assert.deepEqual(summarize([{ status: 'send' }, { status: 'send' }, { status: 'ignore' }]), { send: 2, ignore: 1 });
  assert.deepEqual(summarize([]), {});
});

test('describeReport words the report for pioneers and publishers', () => {
  const entry = report => ({ report });
  assert.equal(describeReport(t, entry({ pioneer: null, minutes: 1, studies: 2 })), `${t('report.participated')} — ${t('report.studies', { count: 2 })}`);
  assert.equal(describeReport(t, entry({ pioneer: null, minutes: 0, studies: null })), t('report.didNotParticipate'));
  assert.match(describeReport(t, entry({ pioneer: 'Regular', minutes: 3000, credithours: 5, studies: null })), /50/);
});

test('markSent flags only the rows that were sent or already existed', () => {
  const items = [{ status: 'send', id: 1 }, { status: 'send', id: 2 }, { status: 'review', id: 3 }, { status: 'send', id: '4' }];
  const marked = markSent(items, [{ id: 1, ok: true }, { id: 2, ok: false }, { id: 3, ok: true }, { id: 4, ok: true }]);
  assert.deepEqual(marked.map(item => item.status), ['already_sent', 'send', 'review', 'already_sent']);
  assert.equal(marked[0].alerts[0].code, 'sent_by_importer');
  assert.equal(items[0].status, 'send');
});

test('prepareReview reports publishers without an answer and what was already sent', async () => {
  const hourglass = createFakeHourglass();
  hourglass.state.reports.push({ user: { id: 1004 }, month: 9, year: 2026, reported_at: 'now' });
  const { folder, cleanup } = sandbox();
  try {
    const answers = [{ row: 2, name: 'Ana Clara Example', participated: 'Sim' }];
    const result = await prepareReview(hourglass.createClient(), answers, 9, 2026, paths(folder).aliases);
    assert.equal(result.items.length, 1);
    assert.equal(result.alreadySentCount, 1);
    assert.ok(result.withoutAnswer.every(publisher => publisher.id !== 1004 && publisher.id !== 1001));
    assert.equal(result.periodMismatch, null);
  } finally {
    cleanup();
  }
});

test('validateSubmission, sendReports and submitReports work from the submission module', async () => {
  const hourglass = createFakeHourglass();
  const client = hourglass.createClient();
  const items = [{ status: 'send', row: 2, id: 1001, hourglassName: 'Ana', participated: true, alerts: [] }];
  const validation = await validateSubmission(client, items, 9, 2026);
  assert.equal(validation.pending.length, 1);
  const results = await sendReports(client, validation.pending);
  assert.deepEqual(countResults(results), { sent: 1, existed: 0, failed: 0 });
  assert.equal(typeof submitReports, 'function');
});
