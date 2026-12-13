import { expect } from "vitest";
import { verifyPackageSnesStatusPointerMode } from "../../../scripts/verify-package-snes-status-pointer-mode.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves status/SP mode correlations through RAM calls and NMI/IRQ RTI in actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-status-pointer-public-",
    );
    const client = await connectTestMcp("snes-status-pointer-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    const verified = await verifyPackageSnesStatusPointerMode(
      async (command, input) => {
        const e = await delivery.invoke(command, input);
        if (
          String(input.path).endsWith("literal-status-pointer-txs.smc") &&
          input.max_work_items === 512
        ) {
          const report = snesCodeDiscoveryReportSchema.parse(
            e.normalized_result,
          );
          for (const field of ["cause", "flag", "byte", "capacity"]) {
            const forged = structuredClone(e) as typeof e & {
              normalized_result: typeof report;
            };
            const g = forged.normalized_result.discovery;
            if (g.status !== "derived") throw new Error("Missing graph");
            const s = g.states.find(
              (s) => s.status === "mode-condition" && s.cause === "stack-mode",
            );
            if (s?.status !== "mode-condition")
              throw new Error("Missing checkpoint");
            if (field === "cause")
              (s as Record<string, unknown>).cause = "status-mode";
            else if (field === "flag")
              (s as Record<string, unknown>).flag = "y";
            else if (field === "byte") s.source_bytes[0]!.value = 256;
            else
              while (s.source_bytes.length < 5)
                s.source_bytes.push(structuredClone(s.source_bytes[0]!));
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
      workflows: 30,
      programs: 26,
      cutoff_workflows: 4,
      original_unchanged: true,
    });
    expect(probes).toBe(4);
    await client.ping();
  },
  180_000,
);
