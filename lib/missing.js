'use strict';

const { fullName } = require('./matching');

const NO_GROUP = '__none__';

function formatMonth(month) {
  const [year, number] = month.split('-');
  return `${number}/${year}`;
}

function describe(publisher, groups, months) {
  const group = groups.get(publisher?.group_id);
  return {
    group: group?.name ?? NO_GROUP,
    overseer: group?.overseer ?? '',
    name: publisher ? fullName(publisher) : '',
    status: publisher?.status ?? '',
    phone: publisher?.cellphone || publisher?.homephone || '',
    monthsMissing: months.length,
    months: months.map(formatMonth).join(', '),
  };
}

function mapGroups(groups, byId) {
  return new Map(groups.map(group => [group.id, { name: group.name, overseer: byId.get(group.overseer_id) ? fullName(byId.get(group.overseer_id)) : '' }]));
}

function sortByGroupAndName(list) {
  return list.sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
}

async function collectMissing(client) {
  const [publishers, groups, missing, totals] = await Promise.all([
    client.publishers(), client.groups(), client.missingReports(), client.monthTotals(),
  ]);
  const byId = new Map(publishers.map(publisher => [publisher.id, publisher]));
  const groupMap = mapGroups(groups, byId);
  const inactive = new Set(totals.inactiveUserIds ?? []);
  const rows = missing.missing.map(entry => ({ id: entry.user.id, ...describe(byId.get(entry.user.id), groupMap, entry.months) }));

  return {
    month: totals.month,
    totals: {
      active: totals.userCount,
      submitted: (totals.enteredByAdminUserIds?.length ?? 0) + (totals.enteredBySelfUserIds?.length ?? 0),
      missing: totals.missingUserIds?.length ?? 0,
      inactive: inactive.size,
    },
    missing: sortByGroupAndName(rows.filter(row => !inactive.has(row.id))),
    inactive: sortByGroupAndName(rows.filter(row => inactive.has(row.id))),
  };
}

module.exports = { collectMissing, formatMonth, NO_GROUP };
