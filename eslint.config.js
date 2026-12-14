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
  // The Expo tsconfig includes lib DOM: an undeclared `close`/`name`/`event`... type-checks as a browser global but throws ReferenceError in Hermes.
  {
    rules: {
      'no-restricted-globals': ['error', 'close', 'closed', 'open', 'opener', 'name', 'event', 'status', 'length', 'parent', 'top', 'self', 'origin',
        'stop', 'find', 'print', 'blur', 'focus', 'history', 'location', 'screen', 'confirm', 'scroll', 'frames'],
    },
  },
  {
    files: ['**/*.cjs', '**/*.config.js', '**/metro.config.js', '**/babel.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: { module: 'writable', require: 'readonly', __dirname: 'readonly', process: 'readonly' } },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
];
