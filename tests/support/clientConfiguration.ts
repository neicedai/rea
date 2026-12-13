import { expect } from "vitest";
import { configureClientConfiguration } from "../../src/application/SetupClientConfiguration.js";

/** Preserve the caller's full configuration request and its configured-status assertion. */
export async function expectClientConfigured(
  ...request: Parameters<typeof configureClientConfiguration>
) {
  expect(await configureClientConfiguration(...request)).toMatchObject({
    status: "configured",
  });
}

/** An idempotent request must return exactly the unchanged result. */
export async function expectClientUnchanged(
  ...request: Parameters<typeof configureClientConfiguration>
) {
  expect(await configureClientConfiguration(...request)).toEqual({
    status: "unchanged",
  });
}
