'use strict';

const { normalize } = require('./text');

const STOPWORDS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'del', 'la', 'las', 'los', 'y']);

function fullName(publisher) {
  return [publisher.firstname, publisher.middlename, publisher.lastname].filter(Boolean).join(' ');
}

function wordsOf(normalized) {
  return normalized.split(/[^a-z]+/).filter(word => word.length > 1 && !STOPWORDS.has(word));
}

function levenshtein(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j];
      row[j] = a[i - 1] === b[j - 1] ? previous : 1 + Math.min(previous, row[j], row[j - 1]);
      previous = current;
    }
  }
  return row[b.length];
}

function wordsAreSimilar(a, b) {
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter < 4) return false;
  const allowed = shorter >= 7 ? 2 : 1;
  return Math.abs(a.length - b.length) <= allowed && levenshtein(a, b) <= allowed;
}

function score(fromForm, fromRegistry, similar) {
  if (!fromForm.length || !fromRegistry.length) return 0;
  const common = fromForm.filter(word => fromRegistry.some(other => similar(word, other))).length;
  const firstMatches = similar(fromForm[0], fromRegistry[0]);
  const identical = fromForm.filter(word => fromRegistry.includes(word)).length;
  const coverage = common / Math.min(fromForm.length, fromRegistry.length) + identical * 0.01;
  return firstMatches ? coverage : coverage * 0.4;
}

function indexPublishers(publishers) {
  const entries = publishers.map(publisher => {
    const normalized = normalize(fullName(publisher));
    return { publisher, normalized, words: wordsOf(normalized) };
  });
  const byName = new Map();
  entries.forEach(entry => byName.set(entry.normalized, [...(byName.get(entry.normalized) ?? []), entry.publisher]));
  return { entries, byName, byId: new Map(publishers.map(publisher => [publisher.id, publisher])) };
}

function topTwo(entries, formWords, similar) {
  let best = null;
  let second = null;
  for (const entry of entries) {
    const current = { publisher: entry.publisher, score: score(formWords, entry.words, similar) };
    if (!best || current.score > best.score) {
      second = best;
      best = current;
    } else if (!second || current.score > second.score) {
      second = current;
    }
  }
  return { best, second };
}

function memoized(compare) {
  const cache = new Map();
  return (a, b) => {
    const key = `${a}|${b}`;
    if (!cache.has(key)) cache.set(key, compare(a, b));
    return cache.get(key);
  };
}

function createMatcher(publishers, aliases) {
  const { entries, byName, byId } = indexPublishers(publishers);
  const similar = memoized(wordsAreSimilar);

  return function match(formName) {
    const normalized = normalize(formName);
    const aliasId = aliases.get(normalized);
    if (aliasId && byId.has(aliasId)) return { publisher: byId.get(aliasId), confidence: 'alias' };

    const exact = byName.get(normalized) ?? [];
    const exactWithGroup = exact.filter(publisher => publisher.group_id);
    if (exact.length === 1) return { publisher: exact[0], confidence: 'exact' };
    if (exactWithGroup.length === 1) return { publisher: exactWithGroup[0], confidence: 'exact' };

    const { best, second } = topTwo(entries, wordsOf(normalized), similar);
    if (!best || best.score < 0.5) return { publisher: null, confidence: 'none' };
    const tie = Boolean(second && second.score === best.score);
    return { publisher: best.publisher, confidence: best.score >= 0.99 && !tie ? 'high' : 'low', tie };
  };
}

module.exports = { createMatcher, fullName };
