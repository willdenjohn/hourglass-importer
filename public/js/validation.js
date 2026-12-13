import { MONTHLY_LIMIT_WITH_CREDIT, MAX_MONTHLY_HOURS, PIONEERS } from './state.js';

const PIONEERS_WITH_CREDIT = ['Regular', 'Special'];

function toNumber(value) {
  if (value === '' || value === null || value === undefined) return null;
  return Number(String(value).replace(',', '.'));
}

const isInvalidNumber = value => value !== null && (Number.isNaN(value) || value < 0);

export function itemErrors(item) {
  if (item.status !== 'send') return [];
  const errors = [];
  const hours = toNumber(item.hours);
  const credit = toNumber(item.credit);
  const studies = toNumber(item.studies);

  if (!item.id) errors.push({ code: 'choose_publisher' });
  if (item.pioneer && !PIONEERS.includes(item.pioneer)) errors.push({ code: 'invalid_pioneer', params: { value: item.pioneer } });
  if ([hours, credit, studies].some(isInvalidNumber) || (studies !== null && !Number.isInteger(studies))) errors.push({ code: 'non_numeric_values' });
  if (item.pioneer && hours === null) errors.push({ code: 'pioneer_without_hours' });
  if (hours !== null && !Number.isInteger(hours)) errors.push({ code: 'whole_hours' });
  if (hours > MAX_MONTHLY_HOURS) errors.push({ code: 'invalid_hours', params: { hours } });
  if (!item.pioneer && item.participated !== true && item.participated !== false) errors.push({ code: 'participated_required' });
  if (credit && !PIONEERS_WITH_CREDIT.includes(item.pioneer)) errors.push({ code: 'credit_regular_only' });
  if (credit && (hours ?? 0) + credit > MONTHLY_LIMIT_WITH_CREDIT) errors.push({ code: 'credit_over_limit', params: { hours, credit, limit: MONTHLY_LIMIT_WITH_CREDIT } });
  return errors;
}

export function invalidFields(item) {
  const hours = toNumber(item.hours);
  const credit = toNumber(item.credit);
  return {
    hours: hours !== null && (isInvalidNumber(hours) || !Number.isInteger(hours) || hours > MAX_MONTHLY_HOURS),
    credit: Boolean(credit) && (isInvalidNumber(credit) || (hours ?? 0) + credit > MONTHLY_LIMIT_WITH_CREDIT || !PIONEERS_WITH_CREDIT.includes(item.pioneer)),
  };
}
