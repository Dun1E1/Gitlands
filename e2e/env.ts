import { tmpdir } from "node:os";
import { join } from "node:path";

export const E2E_PORT = 7421;
export const E2E_VITE_PORT = 1421;
/** Scratch copy of fixtures/sketch the backend serves (tests may edit it). */
export const E2E_REPO = join(tmpdir(), "gitlands-e2e", "sketch");
