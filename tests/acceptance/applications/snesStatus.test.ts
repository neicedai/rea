import { expect } from "vitest";
import { verifyPackageSnesStatus } from "../../../scripts/verify-package-snes-status.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "follows saved-P bytes into RAM code and pointers through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-snes-status-public-");
    const client = await connectTestMcp("snes-saved-status-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesStatus(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toMatchObject({ ok: true, workflows: 22, original_unchanged: true });
    await client.ping();
  },
  240_000,
);
