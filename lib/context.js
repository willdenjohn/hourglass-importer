'use strict';

const { fullName } = require('./matching');
const { paths } = require('./paths');
const { loadSession, expiration } = require('./session');
const { HttpError } = require('./http');

const MAX_SPREADSHEETS = 5;
const CACHE_TTL = 5 * 60 * 1000;

function publisherSummary(publisher) {
  return { id: publisher.id, name: fullName(publisher), status: publisher.status, group: publisher.group_id };
}

function createContext({ folder, createClient }) {
  const files = paths(folder);
  const spreadsheets = new Map();
  let cached = null;

  function storeSpreadsheet(content) {
    const id = Math.random().toString(36).slice(2, 10);
    spreadsheets.set(id, content);
    if (spreadsheets.size > MAX_SPREADSHEETS) spreadsheets.delete(spreadsheets.keys().next().value);
    return id;
  }

  function storedSpreadsheet(id) {
    const content = spreadsheets.get(id);
    if (!content) throw new HttpError(404, 'spreadsheet_not_found');
    return content;
  }

  function clientFor(session) {
    const valid = cached && cached.token === session.hglogin && Date.now() - cached.createdAt < CACHE_TTL;
    if (!valid) cached = { token: session.hglogin, createdAt: Date.now(), client: createClient(session) };
    return cached.client;
  }

  function client() {
    const session = loadSession(folder);
    if (!session) throw new HttpError(401, 'session_not_configured');
    return clientFor(session);
  }

  function forgetClient() {
    cached = null;
  }

  async function sessionState() {
    const session = loadSession(folder);
    if (!session) return { configured: false };
    const expires = expiration(session.hglogin);
    try {
      const account = await clientFor(session).account();
      return { configured: true, valid: true, expires, publishers: account.publishers, account };
    } catch (error) {
      forgetClient();
      return { configured: true, valid: false, expires, error: error.code ?? 'session_invalid' };
    }
  }

  return { folder, files, createClient, client, forgetClient, sessionState, storeSpreadsheet, storedSpreadsheet };
}

module.exports = { createContext, publisherSummary };
