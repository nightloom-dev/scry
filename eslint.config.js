import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default [
  {
    ignores: [
      '**/node_modules/', '**/dist/', '.longhaul/', '.claude/', '**/.expo/', '**/android/', '**/ios/',
      '**/target/', 'programs/**/.anchor/', '**/expo-env.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // tsconfig Expo включает lib DOM: необъявленная `close`/`name`/`event`… типизируется как глобал браузера и падает в Hermes.
  { rules: { 'no-restricted-globals': ['error', 'close', 'open', 'name', 'event', 'status', 'length', 'parent', 'top', 'self', 'origin', 'stop', 'find', 'print', 'blur', 'focus'] } },
  {
    files: ['**/*.cjs', '**/*.config.js', '**/metro.config.js', '**/babel.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: { module: 'writable', require: 'readonly', __dirname: 'readonly', process: 'readonly' } },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
];
