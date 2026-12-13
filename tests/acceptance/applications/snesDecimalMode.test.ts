import { expect } from "vitest";
import { verifyPackageSnesDecimalMode } from "../../../scripts/verify-package-snes-decimal-mode.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves binary/decimal RAM calls, pointers and restored interrupt P.D through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-decimal-mode-public-",
    );
    const client = await connectTestMcp("snes-decimal-mode-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    const verified = await verifyPackageSnesDecimalMode(
      async (command, input) => {
        const e = await delivery.invoke(command, input);
        if (
          String(input.path).endsWith("literal-decimal-mode-adc-binary.smc") &&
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
              (s) =>
                s.status === "mode-condition" && s.cause === "decimal-mode",
            );
            if (s?.status !== "mode-condition")
              throw new Error("Missing decimal checkpoint");
            if (field === "cause")
              (s as Record<string, unknown>).cause = "bcd-result";
            else if (field === "flag")
              (s as Record<string, unknown>).flag = "decimal";
            else if (field === "byte") s.source_bytes[1]!.value = 256;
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
      workflows: 42,
      programs: 38,
      cutoff_workflows: 4,
      original_unchanged: true,
    });
    expect(probes).toBe(4);
    await client.ping();
  },
  180_000,
);
