import { expect } from "vitest";
import { verifyPackageSnesStatusFlow } from "../../../scripts/verify-package-snes-status-flow.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves partial status through copied RAM and WRAM-port reads via actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-status-flow-public-",
    );
    const client = await connectTestMcp("snes-status-flow-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesStatusFlow(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toMatchObject({ ok: true, workflows: 20, original_unchanged: true });
    await client.ping();
  },
  240_000,
);
