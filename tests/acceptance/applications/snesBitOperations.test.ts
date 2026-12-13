import { expect } from "vitest";
import { verifyPackageSnesBitOperations } from "../../../scripts/verify-package-snes-bit-operations.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "follows computed SFC RAM code, modified pointers and operand-derived carry through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-snes-bits-public-");
    const client = await connectTestMcp("snes-bits-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesBitOperations(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toMatchObject({ ok: true, workflows: 18, original_unchanged: true });
    await client.ping();
  },
  180_000,
);
