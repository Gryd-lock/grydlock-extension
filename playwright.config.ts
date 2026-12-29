import { resolve } from 'node:path'
import { defineConfig, devices } from '@playwright/test'

// Match the Linux baseline fonts without changing the user's system settings.
if (process.platform === 'linux') {
  process.env.FONTCONFIG_FILE = resolve('tests/visual/fonts.conf')
}

const localChromeConfig = process.env.CI || process.platform === 'linux'
  ? {}
  : {
      channel: 'chrome' as const,
    }

export default defineConfig({
  testDir: './tests/visual',
  fullyParallel: true,
  snapshotPathTemplate: '{testDir}/{testFilePath}-snapshots/{arg}{ext}',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium',
    headless: true,
    viewport: { width: 320, height: 420 },
    screenshot: 'only-on-failure',
    ...localChromeConfig,
  },
  webServer: {
    command: 'npm run visual:serve',
    url: 'http://127.0.0.1:4173/src/popup/index.html',
    reuseExistingServer: true,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
})
