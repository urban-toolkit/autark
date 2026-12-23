const js = require('@eslint/js');
const tsParser = require('@typescript-eslint/parser');
const tsPlugin = require('@typescript-eslint/eslint-plugin');
const globals = require('globals');

module.exports = [
    {
        ignores: [
            '**/node_modules/**',
            '**/dist/**',
            '**/docs/**',
            '**/.git/**',
            '**/.cache/**',
            '**/*.d.ts',
            '._*',
            '**/._*',
        ],
    },
    js.configs.recommended,
    {
        files: ['**/*.{ts,tsx}'],
        languageOptions: {
            parser: tsParser,
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: {
                ...globals.browser,
                ...globals.node,
            },
        },
        plugins: {
            '@typescript-eslint': tsPlugin,
        },
        rules: {
            ...tsPlugin.configs.recommended.rules,
            'no-undef': 'off',
            // Use the TypeScript rule so legal overload signatures share one implementation.
            'no-redeclare': 'off',
            '@typescript-eslint/no-redeclare': 'error',
            'no-useless-assignment': 'warn',
            'no-useless-escape': 'warn',
            '@typescript-eslint/no-explicit-any': 'off',
            '@typescript-eslint/no-this-alias': 'off',
            '@typescript-eslint/ban-ts-comment': 'off',
            '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
        },
    },
    {
        // Built-in definitions use the same public surface as third-party algorithms.
        files: ['autk-compute/src/algorithms/builtin/**/*.ts'],
        rules: {
            'no-restricted-imports': ['error', {
                patterns: [{
                    regex: '^(?!(?:\\.\\./){3}index$)\\.{1,2}/',
                    message: 'Use the public Compute API from ../../../index in algorithm definitions.',
                }],
            }],
        },
    },
    {
        files: ['**/*.{js,mjs,cjs}'],
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: {
                ...globals.browser,
                ...globals.node,
            },
        },
    },
];
