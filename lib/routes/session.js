'use strict';

const { HttpError, readJson, sendJson } = require('../http');
const { publisherSummary } = require('../context');
const { normalizeSession, isSessionFilled, saveSession } = require('../session');
const { LANGUAGES } = require('../i18n');

module.exports = context => ({
  'GET /api/session': async ({ res }) => sendJson(res, await context.sessionState()),

  'POST /api/session': async ({ req, res }) => {
    const session = normalizeSession(await readJson(req));
    if (!isSessionFilled(session)) throw new HttpError(400, 'session_incomplete');
    await context.createClient(session).publishers().catch(error => { throw new HttpError(401, error.code ?? 'session_invalid'); });
    saveSession(context.folder, session);
    sendJson(res, await context.sessionState());
  },

  'GET /api/publishers': async ({ res }) => {
    const publishers = await context.client().publishers();
    sendJson(res, publishers.map(publisherSummary).sort((a, b) => a.name.localeCompare(b.name)));
  },

  'GET /api/languages': async ({ res }) => sendJson(res, LANGUAGES),
});
