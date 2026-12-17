const { defineConfig } = require('@playwright/test');
const { existsSync } = require('node:fs');
const path = require('node:path');
const chromeCandidates = process.env.CHROME_PATH ? [process.env.CHROME_PATH] : process.platform === 'win32'
  ? [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe') : ''
    ].filter(Boolean)
  : ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
const chrome = chromeCandidates.find(candidate => existsSync(candidate));
module.exports = defineConfig({
  testDir: './tests',
  timeout: 20000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    viewport: { width: 1440, height: 1000 },
    launchOptions: chrome ? { executablePath: chrome } : {},
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  }
});
