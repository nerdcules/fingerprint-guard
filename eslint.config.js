// Security-focused lint: catches unsafe DOM sinks (innerHTML, insertAdjacentHTML,
// document.write…), eval-like calls and risky patterns.
import nounsanitized from 'eslint-plugin-no-unsanitized';
import security from 'eslint-plugin-security';
import globals from 'globals';

export default [
  { ignores: ['node_modules/**', 'dist/**'] },
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.webextensions, ...globals.node }
    },
    plugins: { 'no-unsanitized': nounsanitized, security },
    rules: {
      ...security.configs.recommended.rules,
      'no-unsanitized/method': 'error',
      'no-unsanitized/property': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-script-url': 'error',
      // Object-key access by variable is everywhere in normal code and mostly noise.
      'security/detect-object-injection': 'off'
    }
  },
  {
    // Build and test tooling: reads files at paths built from the repo itself,
    // and the tests feed deliberately malicious strings (javascript: URLs) to validators.
    files: ['scripts/**', 'test/**'],
    rules: { 'security/detect-non-literal-fs-filename': 'off', 'security/detect-non-literal-regexp': 'off', 'no-script-url': 'off' }
  },
  {
    files: ['src/content/**/*.js'],
    languageOptions: { sourceType: 'script' }
  }
];
