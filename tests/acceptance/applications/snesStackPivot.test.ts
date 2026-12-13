import { expect } from "vitest";
import { verifyPackageSnesStackPivot } from "../../../scripts/verify-package-snes-stack-pivot.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves original RAM interrupt returns across TCS/TXS stack pivots through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-stack-pivot-public-",
    );
    const client = await connectTestMcp("snes-stack-pivot-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesStackPivot(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toEqual({
      ok: true,
      programs: 23,
      workflows: 43,
      cutoff_workflows: 20,
      original_unchanged: true,
    });
    await client.ping();
  },
  240_000,
);
