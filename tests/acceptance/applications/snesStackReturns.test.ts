import { expect } from "vitest";
import { verifyPackageSnesStackReturns } from "../../../scripts/verify-package-snes-stack-returns.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "follows stack-constructed returns and distinguishes their caller/interrupt provenance through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-stack-returns-public-",
    );
    const client = await connectTestMcp("snes-stack-returns-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesStackReturns(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toMatchObject({ ok: true, workflows: 31, original_unchanged: true });
    await client.ping();
  },
  240_000,
);
