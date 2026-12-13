'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { ESLint } = require('eslint');

const ROOT = path.join(__dirname, '..');
const eslint = new ESLint({ cwd: ROOT });

async function lint(code, file) {
  const [result] = await eslint.lintText(code, { filePath: path.join(ROOT, file) });
  return result.messages.map(message => message.ruleId);
}

test('the whole project passes the linter', async () => {
  const results = await eslint.lintFiles(['**/*.js']);
  const problems = results.flatMap(result => result.messages.map(message => `${path.relative(ROOT, result.filePath)}:${message.line} ${message.ruleId} ${message.message}`));
  assert.deepEqual(problems, []);
});

test('clean server code passes', async () => {
  assert.deepEqual(await lint("'use strict';\n\nconst fs = require('fs');\n\nmodule.exports = file => fs.existsSync(file);\n", 'lib/sample.js'), []);
});

test('rmSync and cpSync are refused in the application because they fail on accented paths', async () => {
  assert.ok((await lint("'use strict';\nconst fs = require('fs');\nfs.rmSync('x', { recursive: true });\n", 'lib/sample.js')).includes('no-restricted-properties'));
  assert.ok((await lint("'use strict';\nconst fs = require('fs');\nfs.cpSync('a', 'b');\n", 'server.js')).includes('no-restricted-properties'));
});

test('tests may use rmSync to clean temporary folders', async () => {
  assert.deepEqual(await lint("'use strict';\nconst fs = require('fs');\nfs.rmSync('x', { recursive: true });\n", 'tests/sample.test.js'), []);
});

test('console output is refused in the application', async () => {
  assert.ok((await lint("'use strict';\nconsole.log('x');\n", 'lib/sample.js')).includes('no-console'));
  assert.ok((await lint("console.log('x');\n", 'public/js/sample.js')).includes('no-console'));
});

test('unused variables and loose equality are refused', async () => {
  assert.ok((await lint("'use strict';\nconst unused = 1;\n", 'lib/sample.js')).includes('no-unused-vars'));
  assert.ok((await lint("'use strict';\nmodule.exports = value => value == 1;\n", 'lib/sample.js')).includes('eqeqeq'));
});

test('browser files know the browser globals but not Node ones', async () => {
  assert.deepEqual(await lint("export const title = () => document.title;\n", 'public/js/sample.js'), []);
  assert.ok((await lint("export const load = () => require('fs');\n", 'public/js/sample.js')).includes('no-undef'));
});

test('extension files know the chrome global', async () => {
  assert.deepEqual(await lint("chrome.runtime.sendMessage({});\n", 'extension/sample.js'), []);
});

test('server files do not see browser globals', async () => {
  assert.ok((await lint("'use strict';\nmodule.exports = () => document.title;\n", 'lib/sample.js')).includes('no-undef'));
});

test('package scripts expose the linter', () => {
  const { scripts } = require('../package.json');
  assert.match(scripts.lint, /eslint/);
});
