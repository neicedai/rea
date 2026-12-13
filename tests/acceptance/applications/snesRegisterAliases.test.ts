import { expect } from "vitest";
import { verifyPackageSnesRegisterAliases } from "../../../scripts/verify-package-snes-register-aliases.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "restores flags through register copies before saves and across changed source registers through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-register-aliases-public-",
    );
    const client = await connectTestMcp("snes-register-aliases-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesRegisterAliases(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toEqual({
      ok: true,
      programs: 14,
      workflows: 24,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    await client.ping();
  },
  240_000,
);
