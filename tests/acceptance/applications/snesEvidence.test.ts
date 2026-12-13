import { expect } from "vitest";
import { verifyPackageSnesEvidence } from "../../../scripts/verify-package-snes-evidence.mjs";
import { assertSnesEvidenceIntegrity } from "../../support/snesEvidenceIntegrity.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves cartridge-bound ROM coordinates across actual CLI/default SDK reports and rejects semantic forgeries",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-evidence-public-",
    );
    const client = await connectTestMcp("snes-evidence-coordinate-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesEvidence(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        assertSnesEvidenceIntegrity(command, evidence);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 16, original_unchanged: true });
    await client.ping();
  },
  180_000,
);
