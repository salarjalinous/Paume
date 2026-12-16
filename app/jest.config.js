const preset = require('jest-expo/jest-preset');

// Compile app code with the React Compiler, as Metro does for the phone (app.json
// experiments.reactCompiler), so tests catch hooks the compiler memoizes too eagerly.
const BABEL = '\\.[jt]sx?$';
const [babelJest, babelOptions] = preset.transform[BABEL];

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  testMatch: ['**/__tests__/**/*.test.ts?(x)'],
  moduleNameMapper: { '\\.css$': '<rootDir>/jest/style-mock.js' },
  transform: {
    ...preset.transform,
    [BABEL]: [babelJest, { ...babelOptions, caller: { ...babelOptions.caller, supportsReactCompiler: true } }],
  },
};
