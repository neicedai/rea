import { expect } from "vitest";
import { join } from "node:path";
import { verifyPackageSnesHdma } from "../../../scripts/verify-package-snes-hdma.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "tracks HDMA table effects on WRAM code and calls through actual CLI/default SDK with complete retained output",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-snes-hdma-public-");
    const client = await connectTestMcp("snes-hdma-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesHdma(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 10, original_unchanged: true });
    const { definition, input } = delivery.contract("discover_snes_code");
    const path = join(workspace, "literal-hdma.smc");
    for (const events of [
      [{ kind: "scanline" }],
      [{ kind: "frame", before_address: 0x8000 }],
      [{ kind: "scanline", before_address: -1 }],
      [{ kind: "scanline", before_address: 0x1000000 }],
      [{ kind: "scanline", before_address: 0x8000, extra: true }],
      null,
    ]) {
      const arguments_ = {
        path,
        roots: [{ address: 0x8000, hdma_events: events }],
      };
      expect(input(arguments_)).toBe(false);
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
