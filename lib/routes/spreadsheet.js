'use strict';

const fs = require('fs');
const spreadsheet = require('../spreadsheet');
const { generateTemplate } = require('../template');
const { HttpError, readBody, readJson, readPeriod, sendJson, sendXlsx } = require('../http');
const { publisherSummary } = require('../context');
const { writeReview } = require('../review');
const { summarize, prepareReview } = require('../preparation');

const EXAMPLES_PER_COLUMN = 3;

function columnExamples({ titles, rows }) {
  return titles.map((_, index) => [...new Set(rows.map(row => row[index]).filter(value => value !== null && String(value).trim() !== '').map(String))].slice(0, EXAMPLES_PER_COLUMN));
}

function normalizeMapping(mapping, columnCount) {
  return Object.fromEntries(spreadsheet.FIELDS.map(({ key }) => {
    const indexes = [mapping?.[key] ?? []].flat().map(Number).filter(index => Number.isInteger(index) && index >= 0 && index < columnCount);
    return [key, [...new Set(indexes)]];
  }));
}

async function openUploaded(req) {
  try {
    return spreadsheet.openSpreadsheet(await readBody(req));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'spreadsheet_unreadable');
  }
}

module.exports = context => ({
  'GET /api/template.xlsx': async ({ res, t }) => sendXlsx(res, generateTemplate(t), `${t('template.fileName')}.xlsx`),

  'POST /api/spreadsheet': async ({ req, res }) => {
    const content = await openUploaded(req);
    if (!content.titles.length || !content.rows.length) throw new HttpError(400, 'spreadsheet_empty');
    const remembered = spreadsheet.rememberedMapping(context.files.mappings, content.titles);
    const mapping = remembered ?? spreadsheet.suggestMapping(content.titles);
    sendJson(res, {
      id: context.storeSpreadsheet(content),
      fields: spreadsheet.FIELDS,
      titles: content.titles,
      examples: columnExamples(content),
      rowCount: content.rows.length,
      remembered: Boolean(remembered),
      mapping,
      missing: spreadsheet.validateMapping(mapping),
      sample: spreadsheet.sample(content, mapping),
    });
  },

  'POST /api/spreadsheet/sample': async ({ req, res }) => {
    const { id, mapping } = await readJson(req);
    const content = context.storedSpreadsheet(id);
    const normalized = normalizeMapping(mapping, content.titles.length);
    sendJson(res, { missing: spreadsheet.validateMapping(normalized), sample: spreadsheet.sample(content, normalized) });
  },

  'POST /api/prepare': async ({ req, res, url, t }) => {
    const { month, year } = readPeriod(url);
    const { id, mapping, remember } = await readJson(req);
    const content = context.storedSpreadsheet(id);
    const normalized = normalizeMapping(mapping, content.titles.length);
    const missing = spreadsheet.validateMapping(normalized);
    if (missing.length) throw new HttpError(422, 'columns_missing', { fields: missing });
    if (remember) spreadsheet.rememberMapping(context.files.mappings, content.titles, normalized);
    const answers = spreadsheet.readAnswers(content, normalized);
    const result = await prepareReview(context.client(), answers, month, year, context.files.aliases);
    fs.mkdirSync(context.files.reviews, { recursive: true });
    writeReview(context.files.review(month, year), result.items, t);
    sendJson(res, {
      items: result.items,
      summary: summarize(result.items),
      withoutAnswer: result.withoutAnswer.map(publisherSummary),
      alreadySentCount: result.alreadySentCount,
      periodMismatch: result.periodMismatch,
    });
  },
});
