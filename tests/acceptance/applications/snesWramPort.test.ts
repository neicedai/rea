import { expect } from "vitest";
import { verifyPackageSnesWramPort } from "../../../scripts/verify-package-snes-wram-port.mjs";
import { verifyPackageSnesPortFootprint } from "../../../scripts/verify-package-snes-port-footprint.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "follows WRAM-port copies, bounded read uncertainty and RAM calls through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-wram-port-public-",
    );
    const client = await connectTestMcp("snes-wram-port-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesWramPort(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 9, original_unchanged: true });
    expect(
      await verifyPackageSnesPortFootprint(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 26, original_unchanged: true });
    await client.ping();
  },
  180_000,
);
