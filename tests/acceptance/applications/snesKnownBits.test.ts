import { expect } from "vitest";
import { verifyPackageSnesKnownBits } from "../../../scripts/verify-package-snes-known-bits.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "derives known-bit ALU, RAM code and interrupt returns through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-known-bits-public-",
    );
    const client = await connectTestMcp("snes-known-bits-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesKnownBits(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toMatchObject({ ok: true, workflows: 42, original_unchanged: true });
    await client.ping();
  },
  240_000,
);
