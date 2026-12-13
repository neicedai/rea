import { expect } from "vitest";
import { verifyPackageSnesStackPointer } from "../../../scripts/verify-package-snes-stack-pointer.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "tracks partial SP, XCE frame compatibility and RAM calls through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-stack-pointer-public-",
    );
    const client = await connectTestMcp("snes-stack-pointer-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesStackPointer(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toMatchObject({ ok: true, workflows: 72, original_unchanged: true });
    await client.ping();
  },
  240_000,
);
