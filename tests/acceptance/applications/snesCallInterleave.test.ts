import { expect } from "vitest";
import { verifyPackageSnesCallInterleave } from "../../../scripts/verify-package-snes-call-interleave.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "follows late RAM call aliases, physical returns and intact interrupt parents through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-call-interleave-public-",
    );
    const client = await connectTestMcp("snes-call-interleave-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesCallInterleave(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 25, original_unchanged: true });
    await client.ping();
  },
  300_000,
);
