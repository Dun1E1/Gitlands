import { defineConfig } from "@playwright/test";
import { E2E_PORT, E2E_VITE_PORT } from "./e2e/env";

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: `http://localhost:${E2E_VITE_PORT}`,
    viewport: { width: 1280, height: 820 },
    // Software GL so it runs on CI machines without a GPU.
    launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "node scripts/e2e-serve.mjs",
      url: `http://127.0.0.1:${E2E_PORT}/api/health`,
      timeout: 600_000,
      reuseExistingServer: false,
    },
    {
      command: `pnpm exec vite --port ${E2E_VITE_PORT} --strictPort`,
      url: `http://localhost:${E2E_VITE_PORT}/`,
      timeout: 120_000,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
