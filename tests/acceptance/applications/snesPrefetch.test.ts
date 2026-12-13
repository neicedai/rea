import { expect } from "vitest";
import { join } from "node:path";
import { verifyPackageSnesPrefetch } from "../../../scripts/verify-package-snes-prefetch.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves pre-MDMA CPU reads and post-transfer RAM operands through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-prefetch-public-",
    );
    const client = await connectTestMcp("snes-prefetch-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    const { output } = delivery.contract("discover_snes_code");
    let schemaChecked = false;
    expect(
      await verifyPackageSnesPrefetch(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (
          input.path === join(workspace, "literal-prefetch-sta-absolute.smc") &&
          input.max_work_items === 512
        ) {
          for (const kind of ["read", "write", "byte", "index"] as const) {
            const forged = structuredClone(report);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing prefetch graph");
            const state = forged.discovery.states.find(
              (s) => s.status === "dma-prefetch",
            );
            if (state?.status !== "dma-prefetch")
              throw new Error("Missing CPU boundary read");
            if (kind === "read")
              state.data_reads.push(structuredClone(state.data_reads[0]!));
            else if (kind === "write") state.ram_writes.push(0);
            else if (kind === "byte")
              forged.discovery.prefetches[0]!.byte.value = 256;
            else forged.discovery.prefetches[0]!.index = -1;
            expect(
              output({ ...evidence, normalized_result: forged }),
              kind,
            ).toBe(false);
          }
          schemaChecked = true;
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 40, original_unchanged: true });
    expect(schemaChecked).toBe(true);
    await client.ping();
  },
  300_000,
);
