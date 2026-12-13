import { join } from "node:path";
import { expect } from "vitest";
import { verifyPackageSnesRam } from "../../../scripts/verify-package-snes-ram.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "follows path-local SFC RAM pointers through actual CLI/default SDK with complete retained capacity output",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-snes-ram-public-");
    const client = await connectTestMcp("snes-ram-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    const { definition, input } = delivery.contract("discover_snes_code");
    expect(
      await verifyPackageSnesRam(async (command, arguments_) => {
        const evidence = await delivery.invoke(command, arguments_);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 15, original_unchanged: true });
    const path = join(workspace, "literal-snes-ram-pointers.smc");
    for (const [field, value] of [
      ["initial_direct_page", -1],
      ["initial_direct_page", 65536],
      ["initial_direct_page", 1.5],
      ["initial_data_bank", -1],
      ["initial_data_bank", 256],
      ["initial_data_bank", 1.5],
    ] as const) {
      const arguments_ = {
        path,
        roots: [{ address: "reset", [field]: value }],
      };
      expect(input(arguments_), JSON.stringify(arguments_)).toBe(false);
      expect(
        (
          await client.callTool({
            name: definition.name,
            arguments: arguments_,
          })
        ).isError,
      ).toBe(true);
    }
    await client.ping();
  },
  180_000,
);
