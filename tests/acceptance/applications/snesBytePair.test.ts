import { expect } from "vitest";
import { verifyPackageSnesBytePair } from "../../../scripts/verify-package-snes-byte-pair.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "keeps complete byte-pair differences and original RAM interrupt frames through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-byte-pair-public-",
      ),
      client = await connectTestMcp("snes-byte-pair-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesBytePair(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toEqual({
      ok: true,
      programs: 19,
      workflows: 35,
      cutoff_workflows: 16,
      original_unchanged: true,
    });
    await client.ping();
  },
  180_000,
);
