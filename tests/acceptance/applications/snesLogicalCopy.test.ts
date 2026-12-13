import { expect } from "vitest";
import { verifyPackageSnesLogicalCopy } from "../../../scripts/verify-package-snes-logical-copy.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves independent logical byte differences and RAM NMI/IRQ returns through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-logical-copy-public-",
      ),
      client = await connectTestMcp("snes-logical-copy-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesLogicalCopy(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toEqual({
      ok: true,
      programs: 23,
      workflows: 35,
      cutoff_workflows: 12,
      original_unchanged: true,
    });
    await client.ping();
  },
  180_000,
);
