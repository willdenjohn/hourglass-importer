'use strict';

const js = require('@eslint/js');
const globals = require('globals');

const RESTRICTED_FS = ['rmSync', 'cpSync'].map(property => ({
  object: 'fs',
  property,
  message: `fs.${property} silently fails on Windows paths with accents; use unlinkSync or copy file by file`,
}));

const strictRules = {
  eqeqeq: 'error',
  'no-console': 'error',
  'prefer-const': 'error',
  'no-var': 'error',
};

module.exports = [
  { ignores: ['node_modules/**', 'reviews/**'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    ignores: ['public/**', 'extension/**'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
    rules: { ...strictRules, 'no-restricted-properties': ['error', ...RESTRICTED_FS] },
  },
  {
    files: ['tests/**/*.js'],
    rules: { 'no-restricted-properties': 'off', 'no-console': 'off' },
  },
  {
    files: ['public/js/**/*.js'],
    languageOptions: { sourceType: 'module', globals: globals.browser },
    rules: strictRules,
  },
  {
    files: ['extension/**/*.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.browser, ...globals.serviceworker, chrome: 'readonly' } },
    rules: strictRules,
  },
];
