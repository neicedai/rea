import { expect } from "vitest";
import { verifyPackageSnesMemoryWidth } from "../../../scripts/verify-package-snes-memory-width.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";

cliTest(
  "preserves pre-access width branches, RAM handler calls and unknown saved M through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-memory-width-public-",
    );
    const client = await connectTestMcp("snes-memory-width-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    const verified = await verifyPackageSnesMemoryWidth(
      async (command, input) => {
        const e = await delivery.invoke(command, input);
        if (
          String(input.path).endsWith("literal-memory-width-store.smc") &&
          input.max_work_items === 512
        ) {
          const report = snesCodeDiscoveryReportSchema.parse(
            e.normalized_result,
          );
          for (const field of ["old-cause", "flag", "byte", "long-source"]) {
            const forged = structuredClone(e) as typeof e & {
              normalized_result: typeof report;
            };
            const g = forged.normalized_result.discovery;
            if (g.status !== "derived") throw new Error("Missing graph");
            const s = g.states.find(
              (s) =>
                s.status === "mode-condition" && s.cause === "operand-width",
            );
            if (s?.status !== "mode-condition")
              throw new Error("Missing operand checkpoint");
            if (field === "old-cause")
              (s as Record<string, unknown>).cause = "dma-width";
            else if (field === "flag")
              (s as Record<string, unknown>).flag = "a";
            else if (field === "byte") s.source_bytes[0]!.value = 256;
            else s.source_bytes.push(structuredClone(s.source_bytes[0]!));
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            probes++;
          }
        }
        return e;
      },
      workspace,
    );
    expect(verified).toMatchObject({
      ok: true,
      workflows: 12,
      programs: 8,
      cutoff_workflows: 4,
      original_unchanged: true,
    });
    expect(probes).toBe(4);
    await client.ping();
  },
  180_000,
);
