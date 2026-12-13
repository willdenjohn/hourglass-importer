'use strict';

const { STATUS, buildReport } = require('./review');
const { withLock } = require('./lock');
const { alert } = require('./alerts');
const { paths } = require('./paths');
const { createLog } = require('./submissionLog');

const RETRY_DELAY = 2000;

async function validateSubmission(client, items, month, year, limit) {
  const prepared = items
    .filter(item => item.status === STATUS.send)
    .map(item => ({ item, ...buildReport(item, year, month) }));
  const perPublisher = new Map();
  prepared.forEach(entry => perPublisher.set(entry.report.user.id, (perPublisher.get(entry.report.user.id) || 0) + 1));
  prepared
    .filter(entry => entry.report.user.id && perPublisher.get(entry.report.user.id) > 1)
    .forEach(entry => entry.errors.push({ code: 'duplicate_publisher' }));
  const withErrors = prepared.filter(entry => entry.errors.length);
  const valid = prepared.filter(entry => !entry.errors.length);
  if (withErrors.length) return { withErrors, pending: [], existing: [] };

  const sent = new Set((await client.reportsOfMonth(year, month)).map(report => report.user.id));
  return {
    withErrors,
    existing: valid.filter(entry => sent.has(entry.report.user.id)),
    pending: valid.filter(entry => !sent.has(entry.report.user.id)).slice(0, limit),
  };
}

async function isAlreadySent(client, report) {
  return Boolean(await client.reportOfPublisher(report.user.id, report.year, report.month));
}

async function sendOne(client, report) {
  if (await isAlreadySent(client, report)) return { ok: true, existed: true };
  try {
    await client.createReport(report);
    return { ok: true };
  } catch (error) {
    if (!error.temporary) throw error;
    await new Promise(resolve => setTimeout(resolve, RETRY_DELAY));
    if (await isAlreadySent(client, report)) return { ok: true };
    await client.createReport(report);
    return { ok: true };
  }
}

async function sendReports(client, pending, onProgress = () => {}, log = () => {}) {
  const results = [];
  for (const { item, report } of pending) {
    const base = { id: report.user.id, name: item.hourglassName };
    try {
      results.push({ ...base, ...(await sendOne(client, report)) });
    } catch (error) {
      results.push({ ...base, ok: false, error: error.code ?? error.message, errorParams: error.params });
    }
    const last = results[results.length - 1];
    log(last, report);
    onProgress(last, results.length, pending.length);
  }
  return results;
}

function countResults(results) {
  return {
    sent: results.filter(result => result.ok && !result.existed).length,
    existed: results.filter(result => result.existed).length,
    failed: results.filter(result => !result.ok).length,
  };
}

function markSent(items, results) {
  const sent = new Set(results.filter(result => result.ok).map(result => result.id));
  return items.map(item => (item.status === STATUS.send && sent.has(Number(item.id))
    ? { ...item, status: STATUS.alreadySent, alerts: [alert('sent_by_importer'), ...(item.alerts ?? [])] }
    : item));
}

async function submitReports(client, { folder, items, month, year, origin, limit, onValid = () => {}, onProgress = () => {} }) {
  return withLock(folder, async () => {
    const { withErrors, pending, existing } = await validateSubmission(client, items, month, year, limit);
    if (withErrors.length) return { withErrors, results: [], items };
    onValid(pending.length);
    const log = createLog(paths(folder).log(month, year), origin);
    const results = await sendReports(client, pending, onProgress, log);
    const alreadyInHourglass = existing.map(entry => ({ id: entry.report.user.id, ok: true }));
    return { withErrors, results, items: markSent(items, [...results, ...alreadyInHourglass]) };
  });
}

function describeReport(t, { report }) {
  const hours = report.pioneer
    ? t(report.credithours ? 'report.hoursWithCredit' : 'report.hours', { hours: report.minutes / 60, credit: report.credithours })
    : t(report.minutes ? 'report.participated' : 'report.didNotParticipate');
  const studies = report.studies ? t('report.studies', { count: report.studies }) : null;
  const pioneer = report.pioneer ? t(`pioneer.${report.pioneer}`) : null;
  return [hours, studies, pioneer].filter(Boolean).join(' — ');
}

module.exports = { validateSubmission, sendReports, submitReports, countResults, markSent, describeReport };
