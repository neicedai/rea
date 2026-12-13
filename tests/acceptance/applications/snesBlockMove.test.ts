import { expect } from "vitest";
import { verifyPackageSnesBlockMove } from "../../../scripts/verify-package-snes-block-move.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "qualifies block-move counters, RAM calls and interrupt/transfer effects through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-block-count-public-",
    );
    const client = await connectTestMcp("snes-block-move-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesBlockMove(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toMatchObject({ ok: true, workflows: 20, original_unchanged: true });
    await client.ping();
  },
  180_000,
);
