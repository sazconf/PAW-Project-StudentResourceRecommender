const { defineConfig } = require('vitest/config');

module.exports = defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['tests/**/*.test.js'],
    setupFiles: ['./tests/setup/test-setup.js'],
    testTimeout: 15000,
    clearMocks: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'html', 'json-summary'],
      reportsDirectory: './coverage',
      include: [
        'app.js',
        'config/**/*.js',
        'controllers/**/*.js',
        'middlewares/**/*.js',
        'models/**/*.js',
        'routes/**/*.js',
        'services/**/*.js',
        'utils/**/*.js'
      ],
      exclude: [
        'node_modules/**',
        'coverage/**',
        'test/**',
        'tests/**',
        'evaluation/**',
        'public/**',
        'views/**',
        'database/**',
        'scripts/**',
        'tugas/**',
        'vitest.config.js'
      ]
    }
  }
});
