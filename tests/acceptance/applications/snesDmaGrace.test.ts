import { expect } from "vitest";
import { join } from "node:path";
import { verifyPackageSnesDmaGrace } from "../../../scripts/verify-package-snes-dma-grace.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "completes trailing CPU writes before MDMA, RAM calls and interrupts through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-dma-grace-public-",
    );
    const client = await connectTestMcp("snes-dma-grace-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    const { output } = delivery.contract("discover_snes_code");
    let probes = 0;
    expect(
      await verifyPackageSnesDmaGrace(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (
          input.max_work_items === 512 &&
          input.path === join(workspace, "literal-dma-grace-absolute.smc")
        ) {
          for (const kind of ["value", "address", "position"] as const) {
            const forged = structuredClone(report);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing DMA graph");
            const write = forged.discovery.dma_triggers[0]!.grace_write!;
            if (kind === "value") write.value = 256;
            else if (kind === "address") write.cpu_address = 0x1000000;
            else write.byte_index = 4;
            expect(
              output({ ...evidence, normalized_result: forged }),
              kind,
            ).toBe(false);
            probes++;
          }
        }
        if (
          input.max_work_items === 512 &&
          input.path === join(workspace, "literal-dma-grace-unknown-long.smc")
        ) {
          const forged = structuredClone(report);
          if (forged.discovery.status !== "derived")
            throw new Error("Missing width graph");
          const mode = forged.discovery.states.find(
            (s) =>
              s.status === "mode-condition" && s.cause === "register-width",
          );
          if (mode?.status !== "mode-condition")
            throw new Error("Missing DMA width checkpoint");
          expect(mode.source_bytes).toHaveLength(1);
          while (mode.source_bytes.length < 5)
            mode.source_bytes.push(structuredClone(mode.source_bytes[0]!));
          expect(output({ ...evidence, normalized_result: forged })).toBe(
            false,
          );
          probes++;
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 39, original_unchanged: true });
    expect(probes).toBe(4);
    await client.ping();
  },
  300_000,
);
