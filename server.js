'use strict';

const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const { createClient: createRealClient } = require('./lib/api');
const { createTranslator } = require('./lib/i18n');
const { renderError } = require('./lib/alerts');
const { migrateLegacyFiles } = require('./lib/migration');
const { createContext } = require('./lib/context');
const { HttpError, sendJson, createStaticServer, isOriginAllowed, requestLanguage } = require('./lib/http');
const sessionRoutes = require('./lib/routes/session');
const spreadsheetRoutes = require('./lib/routes/spreadsheet');
const reviewRoutes = require('./lib/routes/review');
const missingRoutes = require('./lib/routes/missing');

const PORT = Number(process.env.PORT) || 3434;
const HTTP_UNAUTHORIZED = 401;
const serveStatic = createStaticServer({ publicFolder: path.join(__dirname, 'public'), localesFolder: path.join(__dirname, 'locales') });

function createApp({ folder = __dirname, createClient = createRealClient } = {}) {
  const context = createContext({ folder, createClient });
  const routes = { ...sessionRoutes(context), ...spreadsheetRoutes(context), ...reviewRoutes(context), ...missingRoutes(context) };

  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const t = createTranslator(requestLanguage(req, url));
    const route = routes[`${req.method} ${url.pathname}`];
    try {
      if (!isOriginAllowed(req)) throw new HttpError(403, 'origin_not_allowed');
      if (route) return await route({ req, res, url, t });
      if (req.method === 'GET') return serveStatic(res, url.pathname);
      throw new HttpError(404, 'route_not_found');
    } catch (error) {
      if (error.status === HTTP_UNAUTHORIZED) context.forgetClient();
      if (res.headersSent) return res.end();
      const code = error.code ?? 'internal_error';
      const params = error.params ?? (error.code ? undefined : { detail: error.message });
      sendJson(res, { error: code, params, message: renderError(t, { code, params }) }, error.status ?? 500);
    }
  };
}

function openBrowser(address) {
  const commands = { win32: ['cmd', ['/c', 'start', '', address]], darwin: ['open', [address]] };
  const [program, args] = commands[process.platform] ?? ['xdg-open', [address]];
  spawn(program, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

function start(options = {}) {
  const port = options.port ?? PORT;
  const address = `http://localhost:${port}`;
  const t = createTranslator(options.language ?? Intl.DateTimeFormat().resolvedOptions().locale);
  const folder = options.folder ?? __dirname;
  const migrated = migrateLegacyFiles(folder);
  if (migrated.length) process.stdout.write(`${t('server.migrated', { files: migrated.join(', ') })}\n`);
  const server = http.createServer(createApp(options));
  server.on('error', error => {
    if (error.code !== 'EADDRINUSE') throw error;
    process.stdout.write(`${t('server.portInUse', { address, port })}\n`);
    if (options.open) openBrowser(address);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => {
    process.stdout.write(`${t('server.running', { address })}\n${t('server.howToStop')}\n`);
    if (options.open) openBrowser(address);
  });
  return server;
}

if (require.main === module) start({ open: process.argv.includes('--open') });

module.exports = { createApp, start };
