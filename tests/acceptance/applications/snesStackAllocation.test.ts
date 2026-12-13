import { expect } from "vitest";
import { verifyPackageSnesStackAllocation } from "../../../scripts/verify-package-snes-stack-allocation.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "retains NMI/IRQ and nested RAM returns across stack reservations through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-stack-allocation-public-",
    );
    const client = await connectTestMcp("snes-stack-allocation-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesStackAllocation(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toEqual({
      ok: true,
      programs: 20,
      workflows: 48,
      cutoff_workflows: 28,
      original_unchanged: true,
    });
    await client.ping();
  },
  240_000,
);
