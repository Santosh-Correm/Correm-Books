// @ts-check
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { ignores: ['dist/**', 'coverage/**', 'node_modules/**', 'playwright-report/**', 'test-results/**', 'src/api/schema.d.ts', 'public/**'] },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: { projectService: { allowDefaultProject: ['eslint.config.js'] }, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh, 'jsx-a11y': jsxA11y },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.flatConfigs.strict.rules,
      // Fast refresh (dev only) is enforced on pages and layouts. Shared component
      // files deliberately keep a component's hooks/helpers beside it; editing one
      // of those reloads the page in development, nothing more.
      'react-refresh/only-export-components': 'off',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false, arguments: false } }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': 'error',
      // Money must never pass through binary floating point: use utils/money (decimal.js).
      'no-restricted-globals': ['error', { name: 'parseFloat', message: 'Use utils/money (decimal) for amounts.' }],
      'no-restricted-properties': ['error', { object: 'Number', property: 'parseFloat', message: 'Use utils/money (decimal) for amounts.' }],
      'no-restricted-syntax': [
        'error',
        { selector: "CallExpression[callee.property.name='toFixed']", message: 'Format amounts with utils/money, not Number#toFixed.' },
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: 'Never render untrusted HTML.' },
        { selector: "Literal[value='#']", message: 'No placeholder links: use a real route or a button.' },
      ],
    },
  },
  {
    files: ['src/modules/**/pages/**/*.tsx', 'src/layouts/**/*.tsx', 'src/app/system-pages/**/*.tsx'],
    rules: { 'react-refresh/only-export-components': ['error', { allowConstantExport: true }] },
  },
  {
    files: ['src/utils/money.ts', 'src/utils/tax-preview.ts'],
    rules: { 'no-restricted-syntax': 'off' },
  },
  {
    files: ['**/*.test.{ts,tsx}', 'src/test/**', 'e2e/**'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off', '@typescript-eslint/no-unsafe-assignment': 'off', '@typescript-eslint/no-unsafe-member-access': 'off' },
  },
  {
    files: ['vite.config.ts', 'playwright.config.ts', 'eslint.config.js', 'e2e/**'],
    languageOptions: { globals: { ...globals.node } },
  },
  // This file is plain JavaScript and imports untyped plugins: lint it without type information.
  { files: ['eslint.config.js'], extends: [tseslint.configs.disableTypeChecked] },
);
