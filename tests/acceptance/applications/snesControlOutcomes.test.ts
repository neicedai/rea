import { expect } from "vitest";
import { verifyPackageSnesControlOutcomes } from "../../../scripts/verify-package-snes-control-outcomes.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "retains opcode-owned control outcomes and qualified WAI RAM/caller paths",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-snes-control-public-");
    const client = await connectTestMcp("snes-control-outcomes-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesControlOutcomes(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 20, original_unchanged: true });
    await client.ping();
  },
  180_000,
);
