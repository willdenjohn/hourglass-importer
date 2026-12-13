'use strict';

const xlsx = require('xlsx');
const { formatMonth, NO_GROUP } = require('./missing');
const { writeFileAtomic } = require('./files');

const COLUMNS = [['group', 12], ['overseer', 28], ['name', 38], ['status', 26], ['phone', 18], ['monthsMissing', 14], ['months', 60]];

const groupLabel = (t, group) => (group === NO_GROUP ? t('missing.noGroup') : group);
const statusLabel = (t, status) => (status ? t(`registry.${status}`) : '');

function cellValue(t, row, key) {
  if (key === 'group') return groupLabel(t, row.group);
  if (key === 'status') return statusLabel(t, row.status);
  return row[key];
}

function printMissing(t, { month, totals, missing, inactive }, write) {
  write(`\n═══ ${t('missing.title', { month: formatMonth(month) })} ═══`);
  write(t('missing.totalsLine', totals));
  let currentGroup;
  for (const row of missing) {
    if (row.group !== currentGroup) {
      currentGroup = row.group;
      write(`\n${groupLabel(t, row.group)}${row.overseer ? ` — ${t('missing.overseer', { name: row.overseer })}` : ''}`);
    }
    const late = row.monthsMissing > 1 ? ` — ${t('missing.lateMonths', { count: row.monthsMissing, months: row.months })}` : '';
    write(`  - ${row.name} (${statusLabel(t, row.status)})${row.phone ? ` — ${row.phone}` : ''}${late}`);
  }
  if (inactive.length) write(`\n${t('missing.inactiveLine', { names: inactive.map(row => row.name).join('; ') })}`);
}

function sheetOf(t, list) {
  const header = COLUMNS.map(([key]) => t(`missing.column.${key}`));
  const sheet = xlsx.utils.aoa_to_sheet([header, ...list.map(row => COLUMNS.map(([key]) => cellValue(t, row, key)))]);
  sheet['!cols'] = COLUMNS.map(([, width]) => ({ wch: width }));
  return sheet;
}

function saveMissing(file, t, { missing, inactive }) {
  const book = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book, sheetOf(t, missing), t('missing.sheet.missing'));
  xlsx.utils.book_append_sheet(book, sheetOf(t, inactive), t('missing.sheet.inactive'));
  writeFileAtomic(file, xlsx.write(book, { type: 'buffer', bookType: 'xlsx' }));
}

function shareMessage(t, { month, missing }) {
  const groups = new Map();
  missing.forEach(row => groups.set(row.group, [...(groups.get(row.group) || []), row]));
  const blocks = [...groups.entries()].map(([group, members]) =>
    [`*${groupLabel(t, group)}*`, ...members.map(member => `• ${member.name}${member.monthsMissing > 1 ? ` (${t('missing.months', { count: member.monthsMissing })})` : ''}`)].join('\n'));
  return [
    t('message.greeting'),
    t('message.intro', { month: formatMonth(month), count: missing.length }),
    ...blocks,
    t('message.closing'),
  ].join('\n\n');
}

module.exports = { printMissing, saveMissing, shareMessage };
