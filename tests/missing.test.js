'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const xlsx = require('xlsx');
const { collectMissing, formatMonth, NO_GROUP } = require('../lib/missing');
const { printMissing, saveMissing, shareMessage } = require('../lib/missingReport');
const { createTranslator } = require('../lib/i18n');

const publishers = [
  { id: 1, firstname: 'Ana', middlename: 'Clara', lastname: 'Example', status: 'Baptized Publisher', group_id: 10, cellphone: '(00) 11111-1111' },
  { id: 2, firstname: 'Bruno', middlename: null, lastname: 'Test', status: 'Regular Pioneer', group_id: 10, homephone: '(00) 2222-2222' },
  { id: 3, firstname: 'Carla', middlename: null, lastname: 'Sample', status: 'Baptized Publisher', group_id: 20 },
  { id: 4, firstname: 'Daniel', middlename: null, lastname: 'Demo', status: 'Baptized Publisher', group_id: null },
  { id: 5, firstname: 'Elisa', middlename: null, lastname: 'Inactive', status: 'Baptized Publisher', group_id: 20 },
];
const groups = [{ id: 10, name: 'GROUP 1', overseer_id: 3 }, { id: 20, name: 'GROUP 2', overseer_id: 1 }];

function stubClient(overrides = {}) {
  return {
    publishers: async () => publishers,
    groups: async () => groups,
    missingReports: async () => ({
      missing: [
        { user: { id: 2 }, months: ['2026-09', '2026-10'] },
        { user: { id: 1 }, months: ['2026-10'] },
        { user: { id: 3 }, months: ['2026-10'] },
        { user: { id: 4 }, months: ['2026-10'] },
        { user: { id: 5 }, months: ['2026-10'] },
      ],
    }),
    monthTotals: async () => ({
      month: '2026-10', userCount: 5, missingUserIds: [1, 2, 3, 4], enteredByAdminUserIds: [9], enteredBySelfUserIds: [8, 7], inactiveUserIds: [5],
    }),
    ...overrides,
  };
}

const tempFile = name => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'missing-test-'));
  return { file: path.join(folder, name), cleanup: () => fs.rmSync(folder, { recursive: true, force: true }) };
};

test('formatMonth shows month and year the Brazilian way', () => {
  assert.equal(formatMonth('2026-10'), '10/2026');
});

test('collectMissing groups, orders and separates inactive publishers', async () => {
  const result = await collectMissing(stubClient());
  assert.equal(result.month, '2026-10');
  assert.deepEqual(result.totals, { active: 5, submitted: 3, missing: 4, inactive: 1 });
  assert.deepEqual(result.missing.map(row => row.name), ['Daniel Demo', 'Ana Clara Example', 'Bruno Test', 'Carla Sample']);
  assert.deepEqual(result.missing.map(row => row.group), [NO_GROUP, 'GROUP 1', 'GROUP 1', 'GROUP 2']);
  assert.deepEqual(result.inactive.map(row => row.name), ['Elisa Inactive']);
});

test('collectMissing fills overseer, phone and late months', async () => {
  const { missing } = await collectMissing(stubClient());
  const bruno = missing.find(row => row.id === 2);
  assert.equal(bruno.overseer, 'Carla Sample');
  assert.equal(bruno.phone, '(00) 2222-2222');
  assert.equal(bruno.monthsMissing, 2);
  assert.equal(bruno.months, '09/2026, 10/2026');
  assert.equal(missing.find(row => row.id === 1).phone, '(00) 11111-1111');
  assert.equal(missing.find(row => row.id === 4).overseer, '');
});

test('collectMissing copes with an empty month', async () => {
  const result = await collectMissing(stubClient({
    missingReports: async () => ({ missing: [] }),
    monthTotals: async () => ({ month: '2026-11', userCount: 0 }),
  }));
  assert.deepEqual(result.totals, { active: 0, submitted: 0, missing: 0, inactive: 0 });
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.inactive, []);
});

test('shareMessage lists each group with a late-months note and the greeting and closing', async () => {
  const t = createTranslator('pt-BR');
  const result = await collectMissing(stubClient());
  const message = shareMessage(t, result);
  assert.ok(message.startsWith(t('message.greeting')));
  assert.ok(message.endsWith(t('message.closing')));
  assert.match(message, /10\/2026/);
  assert.match(message, /\*GROUP 1\*\n• Ana Clara Example\n• Bruno Test \(/);
  assert.match(message, new RegExp(`\\*${t('missing.noGroup')}\\*`));
  assert.ok(!message.includes('Elisa'));
});

test('printMissing writes the title, totals, groups, phones and the inactive line', async () => {
  const t = createTranslator('en');
  const lines = [];
  printMissing(t, await collectMissing(stubClient()), line => lines.push(line));
  const text = lines.join('\n');
  assert.match(text, /10\/2026/);
  assert.match(text, /GROUP 1/);
  assert.match(text, /Ana Clara Example/);
  assert.match(text, /\(00\) 2222-2222/);
  assert.match(text, /Elisa Inactive/);
  assert.ok(lines.length > 5);
});

test('saveMissing writes one sheet for pending and one for inactive publishers', async () => {
  const t = createTranslator('en');
  const { file, cleanup } = tempFile('missing.xlsx');
  try {
    saveMissing(file, t, await collectMissing(stubClient()));
    const book = xlsx.readFile(file);
    assert.deepEqual(book.SheetNames, [t('missing.sheet.missing'), t('missing.sheet.inactive')]);
    const pending = xlsx.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1 });
    assert.equal(pending.length, 5);
    assert.equal(pending[0][2], t('missing.column.name'));
    assert.equal(pending[1][0], t('missing.noGroup'));
    assert.equal(pending[2][2], 'Ana Clara Example');
    const inactive = xlsx.utils.sheet_to_json(book.Sheets[book.SheetNames[1]], { header: 1 });
    assert.equal(inactive[1][2], 'Elisa Inactive');
  } finally {
    cleanup();
  }
});

test('the report keeps working when the file is locked by another program', async () => {
  const t = createTranslator('en');
  const { file, cleanup } = tempFile('missing.xlsx');
  const rename = require('node:test').mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); });
  try {
    assert.throws(() => saveMissing(file, t, { missing: [], inactive: [] }), { code: 'file_locked' });
  } finally {
    rename.mock.restore();
    cleanup();
  }
});
