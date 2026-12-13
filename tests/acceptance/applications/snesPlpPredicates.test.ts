import { expect } from "vitest";
import { verifyPackageSnesPlpPredicates } from "../../../scripts/verify-package-snes-plp-predicates.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "restores original PLP condition sources and RAM callers through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-plp-predicates-public-",
    );
    const client = await connectTestMcp("snes-plp-predicates-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesPlpPredicates(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toEqual({
      ok: true,
      programs: 35,
      workflows: 67,
      cutoff_workflows: 32,
      original_unchanged: true,
    });
    await client.ping();
  },
  240_000,
);
