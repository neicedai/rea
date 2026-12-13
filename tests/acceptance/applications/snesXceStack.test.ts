import { expect } from "vitest";
import { verifyPackageSnesXceStack } from "../../../scripts/verify-package-snes-xce-stack.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "keeps original RAM interrupt returns across XCE projections through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-xce-stack-public-",
    );
    const client = await connectTestMcp("snes-xce-stack-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesXceStack(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toEqual({
      ok: true,
      programs: 15,
      workflows: 37,
      cutoff_workflows: 22,
      original_unchanged: true,
    });
    await client.ping();
  },
  240_000,
);
