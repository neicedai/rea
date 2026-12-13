import { expect } from "vitest";
import { join } from "node:path";
import { verifyPackageSnesStackDma } from "../../../scripts/verify-package-snes-stack-dma.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "resumes stack DMA, temporal RAM operands and interrupt/call outcomes through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-stack-dma-public-",
    );
    const client = await connectTestMcp("snes-stack-dma-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    const { output } = delivery.contract("discover_snes_code");
    let schemaChecked = false;
    expect(
      await verifyPackageSnesStackDma(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (
          input.path === join(workspace, "literal-stack-dma-nmi.smc") &&
          input.max_work_items === 320
        ) {
          for (const kind of ["source", "read", "write", "phase"] as const) {
            const bad = structuredClone(report);
            if (bad.discovery.status !== "derived")
              throw new Error("Missing stack DMA graph");
            const state = bad.discovery.states.find(
              (s) => s.status === "stack-step" && s.stack_action === "control",
            );
            if (state?.status !== "stack-step")
              throw new Error("Missing completed stack entry");
            if (kind === "source")
              state.source_bytes = Array(4).fill({
                cpu_address: 0x808000,
                file_offset: 512,
                value: 0xa9,
              });
            else if (kind === "read")
              state.data_reads.push(structuredClone(state.data_reads[0]!));
            else if (kind === "write") state.ram_writes = [0, 0];
            else bad.discovery.stack_bus_cursors[0]!.push_index = 5;
            expect(output({ ...evidence, normalized_result: bad }), kind).toBe(
              false,
            );
          }
          schemaChecked = true;
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 47, original_unchanged: true });
    expect(schemaChecked).toBe(true);
    await client.ping();
  },
  300_000,
);
