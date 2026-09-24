// ESLint checks the code for common mistakes (a misspelled name, a variable that is never used).
// Run it with: npm run lint
import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['dist/', 'releases/', 'hosting/', 'node_modules/'] },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      // Unused function arguments are fine when a name documents what is passed in.
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
    },
  },
];
