'use strict';

const fs = require('fs');
const { HttpError, sendJson, sendFile } = require('../http');
const { collectMissing } = require('../missing');
const { saveMissing, shareMessage } = require('../missingReport');

const MONTH_LABEL = /^\d{4}-\d{2}$/;

module.exports = context => ({
  'GET /api/missing': async ({ res, t }) => {
    const result = await collectMissing(context.client());
    fs.mkdirSync(context.files.reviews, { recursive: true });
    saveMissing(context.files.missing(result.month), t, result);
    sendJson(res, { ...result, message: shareMessage(t, result) });
  },

  'GET /api/missing.xlsx': async ({ res, url, t }) => {
    const label = url.searchParams.get('label') ?? '';
    if (!MONTH_LABEL.test(label)) throw new HttpError(400, 'invalid_period');
    const file = context.files.missing(label);
    if (!fs.existsSync(file)) throw new HttpError(404, 'file_not_found');
    sendFile(res, file, `${t('missing.fileName')}-${label}.xlsx`);
  },
});
