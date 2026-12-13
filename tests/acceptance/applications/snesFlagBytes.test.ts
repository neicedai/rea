import { expect } from "vitest";
import { verifyPackageSnesFlagBytes } from "../../../scripts/verify-package-snes-flag-bytes.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "restores byte-dependent saved N/Z owners and RAM callers through original P identities through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-flag-bytes-public-",
    );
    const client = await connectTestMcp("snes-flag-bytes-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesFlagBytes(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toEqual({
      ok: true,
      programs: 16,
      workflows: 26,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    await client.ping();
  },
  240_000,
);
