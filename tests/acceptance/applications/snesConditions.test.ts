import { expect } from "vitest";
import { join } from "node:path";
import { verifyPackageSnesConditions } from "../../../scripts/verify-package-snes-conditions.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "derives N/Z/V, conditional RAM calls and intact status through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-conditions-public-",
    );
    const client = await connectTestMcp("snes-conditions-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesConditions(
        (command, input) => delivery.invoke(command, input),
        workspace,
      ),
    ).toMatchObject({ ok: true, workflows: 26, original_unchanged: true });
    const { definition, input } = delivery.contract("discover_snes_code");
    for (const conditions of [
      null,
      { zero: 0 },
      { overflow: "set" },
      { negative: true, extra: false },
    ]) {
      const args = {
        path: join(workspace, "literal-conditions-zero.smc"),
        roots: [{ address: 0x808000, initial_condition_flags: conditions }],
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
