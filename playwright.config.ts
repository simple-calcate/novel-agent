import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  testMatch: "*.spec.ts",
  timeout: 22_000,
  expect: { timeout: 6000 },
  workers: 1,
  forbidOnly: true,
  reporter: "list",
  use: {
    actionTimeout: 6000,
    baseURL: "http://127.0.0.1:45817",
    locale: "zh-CN",
    viewport: { width: 1320, height: 840 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    reducedMotion: "reduce",
  },
  webServer: {
    command: "node scripts/test-server.mjs",
    url: "http://127.0.0.1:45817/ready",
    timeout: 300_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 8000 },
    reuseExistingServer: false,
  },
});
