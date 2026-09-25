import { defineConfig, devices } from '@playwright/test';

const chromiumExecutable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  reporter: 'line',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npx expo start --web --port 4173',
    env: {
      CI: '1',
      EXPO_PUBLIC_SUPABASE_ANON_KEY: 'playwright-anon-key',
      EXPO_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
    },
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    url: 'http://127.0.0.1:4173',
  },
  projects: [
    {
      name: 'mobile-web',
      use: {
        browserName: 'chromium',
        ...(chromiumExecutable ? { launchOptions: { executablePath: chromiumExecutable } } : {}),
        deviceScaleFactor: 3,
        hasTouch: true,
        isMobile: true,
        viewport: devices['iPhone 13'].viewport,
      },
    },
    {
      name: 'desktop-web',
      use: {
        ...devices['Desktop Chrome'],
        ...(chromiumExecutable ? { launchOptions: { executablePath: chromiumExecutable } } : {}),
      },
    },
  ],
});
