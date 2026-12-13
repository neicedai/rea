import { expect } from "vitest";
import { verifyPackageSnesECondition } from "../../../scripts/verify-package-snes-e-condition.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "retains both E modes through interrupt entry, physical RTI and RAM caller returns via actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-e-condition-public-",
    );
    const client = await connectTestMcp("snes-e-condition-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesECondition(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 35, original_unchanged: true });
    await client.ping();
  },
  240_000,
);
