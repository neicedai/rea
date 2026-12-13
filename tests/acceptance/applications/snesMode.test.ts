import { expect } from "vitest";
import { verifyPackageSnesMode } from "../../../scripts/verify-package-snes-mode.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "qualifies SFC modes and common stack movements with exact interrupt/return evidence via actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-snes-mode-public-");
    const client = await connectTestMcp("snes-mode-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesMode(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toMatchObject({ ok: true, workflows: 36, original_unchanged: true });
    await client.ping();
  },
  240_000,
);
