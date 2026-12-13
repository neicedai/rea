import { expect } from "vitest";
import { verifyPackageSnesReturnPredicates } from "../../../scripts/verify-package-snes-return-predicates.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "restores original RTI condition relations and indirect RAM calls through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-return-predicates-public-",
    );
    const client = await connectTestMcp(
      "snes-return-predicates-literal-oracle",
    );
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesReturnPredicates(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toEqual({
      ok: true,
      programs: 20,
      workflows: 38,
      cutoff_workflows: 18,
      original_unchanged: true,
    });
    await client.ping();
  },
  240_000,
);
