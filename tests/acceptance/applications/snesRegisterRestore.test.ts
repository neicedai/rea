import { expect } from "vitest";
import { verifyPackageSnesRegisterRestore } from "../../../scripts/verify-package-snes-register-restore.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "restores saved register identities, RAM callers and interrupt returns through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-register-restore-public-",
    );
    const client = await connectTestMcp("snes-register-restore-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesRegisterRestore(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toEqual({
      ok: true,
      programs: 24,
      workflows: 34,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    await client.ping();
  },
  240_000,
);
