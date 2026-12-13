import { expect } from "vitest";
import { verifyPackageSnesHighArithmetic } from "../../../scripts/verify-package-snes-high-arithmetic.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves proved high-byte word arithmetic, RAM code and original interrupt returns through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-high-arithmetic-public-",
      ),
      client = await connectTestMcp("snes-high-arithmetic-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    const verified = await verifyPackageSnesHighArithmetic(
      (command, input) => delivery.invoke(command, input),
      workspace,
    );
    expect(verified).toEqual({
      ok: true,
      programs: 27,
      workflows: 33,
      cutoff_workflows: 6,
      original_unchanged: true,
    });
    await client.ping();
  },
  180_000,
);
