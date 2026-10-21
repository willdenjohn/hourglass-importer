import { h } from '../dom.js';
import { t } from '../i18n.js';

const CODE = 'answer_outside_period';

export function periodMismatchNotice(items) {
  const flagged = items.map(item => (item.alerts ?? []).find(alert => alert.code === CODE)).filter(Boolean);
  if (!flagged.length) return null;
  const { period, from, to } = flagged[0].params;
  return h('div', { class: 'notice notice--danger', id: 'period-mismatch-notice' },
    h('strong', {}, `${t('periodMismatch.title')} `),
    t('periodMismatch.description', { count: flagged.length, total: items.length, period, from, to }));
}
