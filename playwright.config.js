const { defineConfig } = require('@playwright/test');
const { existsSync } = require('node:fs');
const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
module.exports = defineConfig({
  testDir: './tests',
  timeout: 20000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    viewport: { width: 1440, height: 1000 },
    launchOptions: existsSync(chrome) ? { executablePath: chrome } : {},
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  }
});
