import { expect } from "vitest";
import { join } from "node:path";
import { verifyPackageSnesArithmetic } from "../../../scripts/verify-package-snes-arithmetic.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "derives binary/BCD arithmetic, partial unknowns and interrupted RAM calls through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-arithmetic-public-",
    );
    const client = await connectTestMcp("snes-arithmetic-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesArithmetic(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toMatchObject({ ok: true, workflows: 27, original_unchanged: true });
    const { definition, input } = delivery.contract("discover_snes_code");
    for (const mode of ["binary", 0, {}, []]) {
      const args = {
        path: join(workspace, "literal-arithmetic-computed-code-pointer.smc"),
        roots: [{ address: 0x808000, initial_decimal_mode: mode }],
      };
      expect(input(args)).toBe(false);
      expect(
        (await client.callTool({ name: definition.name, arguments: args }))
          .isError,
      ).toBe(true);
    }
    await client.ping();
  },
  240_000,
);
