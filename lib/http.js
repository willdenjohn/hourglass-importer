'use strict';

const fs = require('fs');
const path = require('path');
const { isInside } = require('./files');

const MAX_BODY_SIZE = 10 * 1024 * 1024;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1)(:\d+)?$/;
const JSON_TYPE = /^application\/json\s*(;|$)/i;
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};
const LOCALES_PREFIX = '/locales/';
const FIRST_YEAR = 2020;
const LAST_YEAR = 2100;

class HttpError extends Error {
  constructor(status, code, params) {
    super(code);
    this.status = status;
    this.code = code;
    this.params = params;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on('data', part => {
      size += part.length;
      if (size > MAX_BODY_SIZE) {
        req.destroy();
        reject(new HttpError(413, 'body_too_large'));
        return;
      }
      parts.push(part);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const body = await readBody(req);
  if (!body.length) return {};
  if (!JSON_TYPE.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'unsupported_media_type');
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid_data');
  }
}

function sendJson(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function sendXlsx(res, content, name) {
  res.writeHead(200, { 'Content-Type': XLSX_TYPE, 'Content-Disposition': `attachment; filename="${name}"` });
  res.end(content);
}

function sendFile(res, file, name) {
  if (!fs.existsSync(file)) throw new HttpError(404, 'file_not_found');
  sendXlsx(res, fs.readFileSync(file), name);
}

function createStaticServer({ publicFolder, localesFolder }) {
  return function serveStatic(res, route) {
    const fromLocales = route.startsWith(LOCALES_PREFIX);
    const base = fromLocales ? localesFolder : publicFolder;
    const relative = route === '/' ? 'index.html' : route.slice(fromLocales ? LOCALES_PREFIX.length : 1);
    const file = path.normalize(path.join(base, relative));
    if (!isInside(base, file) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) throw new HttpError(404, 'page_not_found');
    res.writeHead(200, { 'Content-Type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  };
}

function isOriginAllowed(req) {
  if (!LOCAL_HOST.test(req.headers.host ?? '')) return false;
  const origin = req.headers.origin;
  if (!origin || req.method === 'GET') return true;
  if (origin.startsWith('chrome-extension://')) return true;
  return origin === `http://${req.headers.host}`;
}

function requestLanguage(req, url) {
  return url.searchParams.get('lang') || req.headers['x-language'] || (req.headers['accept-language'] ?? '').split(',')[0];
}

function readPeriod(url) {
  const month = Number(url.searchParams.get('month'));
  const year = Number(url.searchParams.get('year'));
  if (!(month >= 1 && month <= 12) || !(year >= FIRST_YEAR && year <= LAST_YEAR)) throw new HttpError(400, 'invalid_period');
  return { month, year };
}

module.exports = {
  HttpError, MAX_BODY_SIZE, readBody, readJson, sendJson, sendXlsx, sendFile,
  createStaticServer, isOriginAllowed, requestLanguage, readPeriod,
};
