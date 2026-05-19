import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  expect: {
    timeout: 20_000,
  },
  fullyParallel: false,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:8080",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      testIgnore: /demo-recording\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "demo-record",
      testMatch: /demo-recording\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        trace: "off",
        screenshot: "off",
        video: {
          mode: "on",
          size: { width: 1280, height: 800 },
        },
        launchOptions: {
          slowMo: 75,
        },
      },
    },
  ],
});
