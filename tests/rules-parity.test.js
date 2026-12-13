'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');
const { buildReport } = require('../lib/review');
const { MONTHLY_LIMIT_WITH_CREDIT, MAX_MONTHLY_HOURS, PIONEER } = require('../lib/interpret');

const load = file => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', file)).href);

const base = { status: 'send', id: 1001, participated: true, hours: '', credit: '', studies: '', pioneer: '' };

const CASES = [
  ['publisher who participated', {}, false],
  ['publisher who did not participate', { participated: false }, false],
  ['publisher with studies', { studies: 3 }, false],
  ['missing publisher', { id: null }, true],
  ['participation not informed', { participated: null }, true],
  ['regular pioneer with hours', { pioneer: 'Regular', hours: 40 }, false],
  ['regular pioneer with zero hours', { pioneer: 'Regular', hours: 0 }, false],
  ['pioneer without hours', { pioneer: 'Regular', hours: '' }, true],
  ['hours with comma as decimal separator', { pioneer: 'Regular', hours: '40,5' }, true],
  ['hours as text', { pioneer: 'Regular', hours: 'abc' }, true],
  ['negative hours', { pioneer: 'Regular', hours: -5 }, true],
  ['hours above the Hourglass limit', { pioneer: 'Regular', hours: 600 }, true],
  ['credit for a regular pioneer', { pioneer: 'Regular', hours: 50, credit: 5 }, false],
  ['credit for a special pioneer', { pioneer: 'Special', hours: 50, credit: 5 }, false],
  ['credit above the monthly limit', { pioneer: 'Regular', hours: 50, credit: 6 }, true],
  ['credit exactly at the monthly limit', { pioneer: 'Regular', hours: 50, credit: 5 }, false],
  ['credit for an auxiliary pioneer', { pioneer: 'Auxiliary', hours: 30, credit: 5 }, true],
  ['credit for a publisher', { credit: 5 }, true],
  ['negative credit', { pioneer: 'Regular', hours: 40, credit: -3 }, true],
  ['negative studies', { studies: -2 }, true],
  ['fractional studies', { studies: 1.5 }, true],
  ['unknown pioneer type', { pioneer: 'Captain', hours: 40 }, true],
  ['auxiliary pioneer', { pioneer: 'Auxiliary', hours: 30 }, false],
];

for (const [name, changes, blocked] of CASES) {
  test(`both validations agree: ${name}`, async () => {
    const { itemErrors } = await load('validation.js');
    const item = { ...base, ...changes };
    const frontend = itemErrors(item).length > 0;
    const backend = buildReport(item, 2026, 9).errors.length > 0;
    assert.equal(frontend, blocked, 'browser validation');
    assert.equal(backend, blocked, 'server validation');
  });
}

test('the monthly credit limit and the pioneer types come from the same values', async () => {
  const state = await load('state.js');
  assert.equal(state.MONTHLY_LIMIT_WITH_CREDIT, MONTHLY_LIMIT_WITH_CREDIT);
  assert.equal(state.MAX_MONTHLY_HOURS, MAX_MONTHLY_HOURS);
  assert.deepEqual(state.PIONEERS, Object.values(PIONEER));
});

test('error codes that exist in both validations have the same meaning', async () => {
  const { itemErrors } = await load('validation.js');
  const codes = item => ({ front: itemErrors({ ...base, ...item }).map(error => error.code), back: buildReport({ ...base, ...item }, 2026, 9).errors.map(error => error.code) });
  assert.ok(codes({ pioneer: 'Regular', hours: 50, credit: 6 }).front.includes('credit_over_limit'));
  assert.ok(codes({ pioneer: 'Regular', hours: 50, credit: 6 }).back.includes('credit_over_limit'));
  assert.ok(codes({ pioneer: 'Auxiliary', hours: 30, credit: 5 }).front.includes('credit_regular_only'));
  assert.ok(codes({ pioneer: 'Auxiliary', hours: 30, credit: 5 }).back.includes('credit_regular_only'));
  assert.ok(codes({ pioneer: 'Regular', hours: '' }).front.includes('pioneer_without_hours'));
  assert.ok(codes({ pioneer: 'Regular', hours: '' }).back.includes('pioneer_without_hours'));
  assert.ok(codes({ participated: null }).front.includes('participated_required'));
  assert.ok(codes({ participated: null }).back.includes('participated_required'));
});

test('the invalid-field highlights follow the same rules as the validation', async () => {
  const { invalidFields } = await load('validation.js');
  assert.equal(invalidFields({ ...base, pioneer: 'Regular', hours: 40.5 }).hours, true);
  assert.equal(invalidFields({ ...base, pioneer: 'Regular', hours: 600 }).hours, true);
  assert.equal(invalidFields({ ...base, pioneer: 'Regular', hours: 40 }).hours, false);
  assert.equal(invalidFields({ ...base, pioneer: 'Regular', hours: 50, credit: 6 }).credit, true);
  assert.equal(invalidFields({ ...base, pioneer: 'Auxiliary', hours: 30, credit: 5 }).credit, true);
});
