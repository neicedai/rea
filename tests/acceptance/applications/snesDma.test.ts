import { expect } from "vitest";
import { verifyPackageSnesDma } from "../../../scripts/verify-package-snes-dma.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "discovers DMA-copied WRAM code through actual CLI/default SDK with complete retained output",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-snes-dma-public-");
    const client = await connectTestMcp("snes-dma-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesDma(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 15, original_unchanged: true });
    for (const value of [-1, 256, 1.5, true, "0"]) {
      const input = {
        path: "/absolute/unused.sfc",
        roots: [{ address: "reset", initial_hdma_enable: value }],
      };
      expect(delivery.contract("discover_snes_code").input(input)).toBe(false);
      expect(
        (
          await client.callTool({
            name: "discover_snes_code",
            arguments: input,
          })
        ).isError,
      ).toBe(true);
    }
    await client.ping();
  },
  180_000,
);
