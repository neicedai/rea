import { expect } from "vitest";
import { verifyPackageSnesRegisterStatus } from "../../../scripts/verify-package-snes-register-status.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves partial saved status through register copies and stack transports via actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-register-status-public-",
    );
    const client = await connectTestMcp("snes-register-status-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesRegisterStatus(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toMatchObject({ ok: true, workflows: 36, original_unchanged: true });
    await client.ping();
  },
  240_000,
);
