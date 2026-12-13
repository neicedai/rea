import { expect } from "vitest";
import { verifyPackageSnesBinaryFlags } from "../../../scripts/verify-package-snes-binary-flags.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "derives binary nonzero flags, generated RAM code and interrupt returns through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-binary-flags-public-",
    );
    const client = await connectTestMcp("snes-binary-flags-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesBinaryFlags(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toMatchObject({ ok: true, workflows: 36, original_unchanged: true });
    await client.ping();
  },
  240_000,
);
