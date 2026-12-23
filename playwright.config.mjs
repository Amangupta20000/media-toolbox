import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3300",
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: {
    command: "PORT=3300 npm run dev:web",
    url: "http://127.0.0.1:3300",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
