import { expect } from "vitest";
import { verifyPackageSnesWriteFootprint } from "../../../scripts/verify-package-snes-write-footprint.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves RAM code and interrupt/caller proof outside possible ordinary writes through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-write-footprint-public-",
    );
    const client = await connectTestMcp("snes-write-footprint-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesWriteFootprint(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 39, original_unchanged: true });
    await client.ping();
  },
  180_000,
);
