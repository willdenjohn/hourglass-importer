'use strict';

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { createMatcher, fullName } = require('../lib/matching');
const { PUBLISHERS } = require('./support');

const aliases = new Map([['apelido ana', 1004]]);

const GOLDEN = [
  ['Ana Clara Example', 1001, 'exact', null],
  ['ana clara example', 1001, 'exact', null],
  ['ANA CLARA EXAMPLE', 1001, 'exact', null],
  ['Ana Example', 1001, 'low', true],
  ['Ana', 1001, 'low', true],
  ['Bruno Fictional', 1002, 'high', false],
  ['Bruno Test Fictional', 1002, 'exact', null],
  ['Bruno Tset Fictional', 1002, 'low', false],
  ['Giovana Rocha', 1007, 'high', false],
  ['Giordana Rocha', 1008, 'high', false],
  ['Giovana Test Rocha', 1007, 'exact', null],
  ['Rocha', null, 'none', null],
  ['Carla Silva', 1003, 'high', false],
  ['Carla Sample Silva', 1003, 'exact', null],
  ['Karla Sample Silva', 1003, 'high', false],
  ['Daniel Costa', 1004, 'high', false],
  ['Daniel Demo Costa', 1004, 'exact', null],
  ['Elisa Souza', 1005, 'high', false],
  ['Elisa de Souza', 1005, 'high', false],
  ['Fabio Lima', 1006, 'high', false],
  ['Fábio Example Lima', 1006, 'exact', null],
  ['Heitor Nunes', 1009, 'high', false],
  ['Zzz Unknown', null, 'none', null],
  ['Apelido Ana', 1004, 'alias', null],
  ['', null, 'none', null],
  ['  ', null, 'none', null],
  ['Lima Fabio', null, 'none', null],
  ['Silva Carla Sample', null, 'none', null],
  ['Joao', null, 'none', null],
  ['Éli Sôuza', null, 'none', null],
];

test('matching results stay exactly as before the optimization', () => {
  const match = createMatcher(PUBLISHERS, aliases);
  const actual = GOLDEN.map(([name]) => {
    const result = match(name);
    return [name, result.publisher?.id ?? null, result.confidence, result.tie ?? null];
  });
  assert.deepEqual(actual, GOLDEN);
});

test('an exact name shared by two registrations prefers the one with a group', () => {
  const duplicated = [
    { id: 1, firstname: 'Ana', middlename: null, lastname: 'Twin', group_id: null },
    { id: 2, firstname: 'Ana', middlename: null, lastname: 'Twin', group_id: 5 },
  ];
  assert.equal(createMatcher(duplicated, new Map())('Ana Twin').publisher.id, 2);
  const ungrouped = duplicated.map(publisher => ({ ...publisher, group_id: null }));
  assert.equal(createMatcher(ungrouped, new Map())('Ana Twin').confidence, 'low');
});

test('an alias to a publisher that no longer exists falls back to normal matching', () => {
  const match = createMatcher(PUBLISHERS, new Map([['ana clara example', 999999]]));
  assert.equal(match('Ana Clara Example').publisher.id, 1001);
});

function crowd(size) {
  return Array.from({ length: size }, (_, index) => ({
    id: index + 1, firstname: `First${String.fromCharCode(97 + (index % 26))}`, middlename: `Mid${index}`, lastname: `Last${String.fromCharCode(97 + ((index * 7) % 26))}`, group_id: 1,
  }));
}

function countNormalizations(task) {
  const spy = mock.method(String.prototype, 'normalize');
  try {
    task();
    return spy.mock.callCount();
  } finally {
    spy.mock.restore();
  }
}

test('text normalization work does not grow with publishers times answers', () => {
  const publishers = crowd(150);
  const answers = publishers.slice(0, 60).map(fullName).concat(['Nobody Atall', 'First Mid Last']);
  const calls = countNormalizations(() => {
    const match = createMatcher(publishers, new Map());
    answers.forEach(match);
  });
  assert.ok(calls <= publishers.length + answers.length * 3, `normalizations: ${calls}`);
});

test('the matcher can be reused for many answers without being rebuilt', () => {
  const publishers = crowd(100);
  const match = createMatcher(publishers, new Map());
  const calls = countNormalizations(() => publishers.slice(0, 40).forEach(publisher => match(fullName(publisher))));
  assert.ok(calls <= 40 * 3, `normalizations per answer: ${calls / 40}`);
});

test('a large registry is matched quickly', () => {
  const publishers = crowd(600);
  const match = createMatcher(publishers, new Map());
  const started = performance.now();
  publishers.slice(0, 300).forEach(publisher => match(`${publisher.firstname} ${publisher.lastname}`));
  assert.ok(performance.now() - started < 1500);
});
