const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './e2e',
  timeout: 30000,
  workers: 1,
  reporter: 'line',
  use: {
    baseURL: 'https://127.0.0.1:4173',
    ignoreHTTPSErrors: true,
  },
  webServer: {
    command: 'node e2e/serve.js',
    url: 'http://127.0.0.1:4174/health',
    reuseExistingServer: false,
    timeout: 30000,
  },
});
