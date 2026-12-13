import { expect } from "vitest";
import { verifyPackageSnesRamStack } from "../../../scripts/verify-package-snes-ram-stack.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "follows WRAM stack reads, pivots and redirected interrupt returns through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-ram-stack-public-",
    );
    const client = await connectTestMcp("snes-ram-stack-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesRamStack(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toMatchObject({ ok: true, workflows: 22, original_unchanged: true });
    await client.ping();
  },
  240_000,
);
