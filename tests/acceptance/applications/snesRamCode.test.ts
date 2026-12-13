import { expect } from "vitest";
import { verifyPackageSnesRamCode } from "../../../scripts/verify-package-snes-ram-code.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "discovers WRAM code and calls with exact write witnesses through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-ram-code-public-",
    );
    const client = await connectTestMcp("snes-ram-code-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesRamCode(async (command, arguments_) => {
        const evidence = await delivery.invoke(command, arguments_);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 15, original_unchanged: true });
    await client.ping();
  },
  180_000,
);
