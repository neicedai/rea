import { expect } from "vitest";
import { verifyPackageSnesApuIo } from "../../../scripts/verify-package-snes-apu-io.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves RAM code and interrupt returns through APUIO writes with actual CLI/default SDK parity",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-snes-apu-io-public-");
    const client = await connectTestMcp("snes-apu-io-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesApuIo(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 13, original_unchanged: true });
    await client.ping();
  },
  180_000,
);
