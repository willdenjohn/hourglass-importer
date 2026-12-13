'use strict';

const fs = require('fs');
const path = require('path');
const { HttpError, readJson, readPeriod, sendJson, sendFile } = require('../http');
const { writeReview, readReview } = require('../review');
const { summarize } = require('../preparation');
const { validateSubmission, submitReports, countResults, describeReport } = require('../submission');
const { saveAlias } = require('../aliases');

const CONFIRMATION = 'SEND';

function saveSentReview(file, items, t) {
  try {
    writeReview(file, items, t);
    return true;
  } catch {
    return false;
  }
}

function startStream(res) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
  return data => res.write(JSON.stringify(data) + '\n');
}

module.exports = context => ({
  'GET /api/review': async ({ res, url }) => {
    const { month, year } = readPeriod(url);
    const file = context.files.review(month, year);
    if (!fs.existsSync(file)) throw new HttpError(404, 'review_not_found');
    const items = readReview(file);
    sendJson(res, { items, summary: summarize(items) });
  },

  'PUT /api/review': async ({ req, res, url, t }) => {
    const { month, year } = readPeriod(url);
    const { items } = await readJson(req);
    fs.mkdirSync(context.files.reviews, { recursive: true });
    writeReview(context.files.review(month, year), items, t);
    sendJson(res, { saved: true, summary: summarize(items) });
  },

  'GET /api/review.xlsx': async ({ res, url, t }) => {
    const { month, year } = readPeriod(url);
    const file = context.files.review(month, year);
    if (!fs.existsSync(file)) throw new HttpError(404, 'file_not_found');
    writeReview(file, readReview(file), t);
    sendFile(res, file, path.basename(file));
  },

  'POST /api/simulate': async ({ req, res, url, t }) => {
    const { month, year } = readPeriod(url);
    const { items } = await readJson(req);
    const { withErrors, pending, existing } = await validateSubmission(context.client(), items, month, year);
    sendJson(res, {
      errors: withErrors.map(entry => ({ row: entry.item.row, name: entry.item.hourglassName || entry.item.formName, errors: entry.errors })),
      existing: existing.map(entry => entry.item.hourglassName),
      pending: pending.map(entry => ({ row: entry.item.row, name: entry.item.hourglassName, detail: describeReport(t, entry) })),
    });
  },

  'POST /api/send': async ({ req, res, url, t }) => {
    const { month, year } = readPeriod(url);
    const { items, confirmation } = await readJson(req);
    if (confirmation !== CONFIRMATION) throw new HttpError(400, 'confirmation_missing');
    const api = context.client();
    if (!(await api.account()).permissions.submitReports) throw new HttpError(403, 'no_submit_permission');
    let write;
    const outcome = await submitReports(api, {
      folder: context.folder, items, month, year, origin: 'interface',
      onValid: total => {
        write = startStream(res);
        write({ type: 'start', total });
      },
      onProgress: (result, done, total) => write({ type: 'progress', done, total, ...result }),
    });
    if (outcome.withErrors.length) throw new HttpError(422, 'rows_with_errors');
    const reviewSaved = saveSentReview(context.files.review(month, year), outcome.items, t);
    write({ type: 'end', reviewSaved, ...countResults(outcome.results) });
    res.end();
  },

  'POST /api/aliases': async ({ req, res }) => {
    const { name, id } = await readJson(req);
    if (!name || !Number(id)) throw new HttpError(400, 'alias_incomplete');
    saveAlias(context.files.aliases, name, id);
    sendJson(res, { saved: true });
  },
});
