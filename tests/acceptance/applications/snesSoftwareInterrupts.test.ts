import { expect } from "vitest";
import { verifyPackageSnesSoftwareInterrupts } from "../../../scripts/verify-package-snes-software-interrupts.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "discovers BRK/COP signatures, exact RTI PCs and RAM/call effects through actual CLI/default SDK with retained capacity output",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-software-public-",
    );
    const client = await connectTestMcp("snes-software-interrupt-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesSoftwareInterrupts(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 18, original_unchanged: true });
    await client.ping();
  },
  240_000,
);
