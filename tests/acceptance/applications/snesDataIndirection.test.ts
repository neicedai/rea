import { expect } from "vitest";
import { verifyPackageSnesData } from "../../../scripts/verify-package-snes-data.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "resolves SFC data indirection and PEI with exact pointer witnesses through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-snes-data-public-");
    const client = await connectTestMcp("snes-data-indirection-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesData(async (command, arguments_) => {
        const evidence = await delivery.invoke(command, arguments_);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 7, original_unchanged: true });
    await client.ping();
  },
  180_000,
);
