import { tmpdir } from "node:os";
import { join } from "node:path";

export const E2E_PORT = 7421;
export const E2E_VITE_PORT = 1421;
/** A stand-in for api.github.com the backend asks about pull requests (see the pulls test). */
export const E2E_GITHUB_PORT = 7431;
/** Scratch copy of fixtures/sketch the backend serves (tests may edit it). */
export const E2E_REPO = join(tmpdir(), "gitlands-e2e", "sketch");
