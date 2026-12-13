'use strict';

const { interpretAnswer } = require('./interpret');
const { createMatcher, fullName } = require('./matching');
const { loadAliases } = require('./aliases');
const { STATUS } = require('./review');
const { normalize } = require('./text');
const { alert } = require('./alerts');
const { monthLabel } = require('./paths');

const EARLIEST_ANSWER_DAY = 20;

function flagDuplicates(answers) {
  const lastRowByName = new Map(answers.map(answer => [normalize(answer.name), answer.row]));
  return answers.map(answer => ({ ...answer, duplicate: lastRowByName.get(normalize(answer.name)) !== answer.row }));
}

function answerPeriod(month, year) {
  const next = month === 12 ? { month: 1, year: year + 1 } : { month: month + 1, year };
  const lastDay = new Date(Date.UTC(next.year, next.month, 0)).getUTCDate();
  return {
    period: monthLabel(month, year),
    from: `${monthLabel(month, year)}-${EARLIEST_ANSWER_DAY}`,
    to: `${monthLabel(next.month, next.year)}-${String(lastDay).padStart(2, '0')}`,
  };
}

const isOutside = (answer, window) => Boolean(answer.answeredAt) && (answer.answeredAt < window.from || answer.answeredAt > window.to);

function periodCheck(answers, window) {
  const dated = answers.filter(answer => answer.answeredAt);
  const outside = dated.filter(answer => isOutside(answer, window));
  return outside.length ? { ...window, count: outside.length, total: dated.length } : null;
}

function buildItem(answer, match, matchInactive, alreadySent, window) {
  const base = { row: answer.row, formName: answer.name, formType: answer.type ?? '', rawHours: answer.hours ?? '', notes: answer.notes ?? '', answeredAt: answer.answeredAt ?? '' };
  if (answer.duplicate) return { ...base, status: STATUS.ignore, alerts: [alert('duplicate_answer')] };

  const { publisher, confidence, tie } = match(answer.name);
  if (!publisher) {
    const inactive = matchInactive(answer.name).publisher;
    const reason = inactive ? alert('inactive_in_hourglass', { name: fullName(inactive) }) : alert('not_found');
    return { ...base, status: STATUS.notFound, match: 'none', alerts: [reason] };
  }

  const result = interpretAnswer(answer, publisher);
  const alerts = [...result.alerts];
  if (isOutside(answer, window)) alerts.unshift(alert('answer_outside_period', { date: answer.answeredAt, ...window }));
  if (confidence === 'low') alerts.unshift(alert(tie ? 'ambiguous_name' : 'similar_name'));
  const sent = alreadySent.has(publisher.id);
  if (sent) alerts.unshift(alert('report_exists'));

  return {
    ...base,
    id: publisher.id,
    hourglassName: fullName(publisher),
    registry: publisher.status,
    status: sent ? STATUS.alreadySent : alerts.length ? STATUS.review : STATUS.send,
    match: confidence,
    participated: result.participated,
    hours: result.hours,
    credit: result.credit,
    studies: result.studies,
    pioneer: result.pioneer ?? '',
    alerts,
  };
}

function flagSharedTargets(items) {
  const count = new Map();
  items.filter(item => item.id && item.status !== STATUS.ignore).forEach(item => count.set(item.id, (count.get(item.id) || 0) + 1));
  for (const item of items) {
    if (count.get(item.id) > 1 && [STATUS.send, STATUS.review].includes(item.status)) {
      item.status = STATUS.review;
      item.alerts = [alert('shared_publisher'), ...(item.alerts ?? [])];
    }
  }
}

function summarize(items) {
  const byStatus = {};
  items.forEach(item => { byStatus[item.status] = (byStatus[item.status] || 0) + 1; });
  return byStatus;
}

async function prepareReview(client, rawAnswers, month, year, aliasesFile) {
  const answers = flagDuplicates(rawAnswers);
  const [publishers, inactive, reports] = await Promise.all([
    client.publishers(), client.inactivePublishers(), client.reportsOfMonth(year, month),
  ]);
  const match = createMatcher(publishers, loadAliases(aliasesFile));
  const matchInactive = createMatcher(inactive, new Map());
  const alreadySent = new Set(reports.map(report => report.user.id));

  const window = answerPeriod(month, year);
  const items = answers.map(answer => buildItem(answer, match, matchInactive, alreadySent, window));
  flagSharedTargets(items);

  const answered = new Set(items.map(item => item.id).filter(Boolean));
  const withoutAnswer = publishers.filter(publisher => publisher.group_id && !answered.has(publisher.id) && !alreadySent.has(publisher.id));
  return { items, withoutAnswer, publishers, alreadySentCount: reports.length, periodMismatch: periodCheck(answers, window) };
}

module.exports = { answerPeriod, periodCheck, summarize, prepareReview };
