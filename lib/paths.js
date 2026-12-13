'use strict';

const path = require('path');
const { LOCK_NAME } = require('./lock');

function monthLabel(month, year) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function paths(folder) {
  const reviews = path.join(folder, 'reviews');
  return {
    aliases: path.join(folder, 'aliases.json'),
    mappings: path.join(folder, 'mappings.json'),
    lock: path.join(folder, LOCK_NAME),
    reviews,
    review: (month, year) => path.join(reviews, `review-${monthLabel(month, year)}.xlsx`),
    missing: label => path.join(reviews, `missing-${label}.xlsx`),
    log: (month, year) => path.join(reviews, `submissions-${monthLabel(month, year)}.log`),
  };
}

module.exports = { monthLabel, paths };
