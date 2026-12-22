import js from '@eslint/js';
import babel from '@babel/eslint-parser';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';

// Parse TypeScript syntax independently of the TypeScript 7 checker.
const parserOptions = {
  requireConfigFile: false,
  babelOptions: { babelrc: false, configFile: false, parserOpts: { plugins: ['typescript'] } },
};
export default [
  { ignores: ['dist/**', 'verification/*.html'] },
  { ...js.configs.recommended, files: ['**/*.{js,mjs,ts,svelte}'] },
  { files: ['**/*.{js,mjs}'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  { files: ['**/*.ts'], languageOptions: { parser: babel, parserOptions } },
  ...svelte.configs.recommended,
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: { parserOptions: { ...parserOptions, parser: babel } },
  },
  { files: ['src/**/*.{ts,svelte}'], rules: { complexity: ['error', 15] } },
  // TypeScript checks references and unused symbols, including types and template bindings.
  {
    files: ['**/*.{ts,svelte}'],
    rules: { 'no-undef': 'off', 'no-unused-vars': 'off', 'no-redeclare': 'off' },
  },
];
