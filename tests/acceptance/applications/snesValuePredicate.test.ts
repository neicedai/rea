import { expect } from "vitest";
import { verifyPackageSnesValuePredicate } from "../../../scripts/verify-package-snes-value-predicate.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "uses branch-qualified values for RAM code, tables and restored interrupt paths via actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-value-predicate-public-",
    );
    const client = await connectTestMcp("snes-value-predicate-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesValuePredicate(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toMatchObject({ ok: true, workflows: 36, original_unchanged: true });
    await client.ping();
  },
  240_000,
);
