import { expect } from "vitest";
import { verifyPackageSnesStatusMask } from "../../../scripts/verify-package-snes-status-mask.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "keeps REP E/M/X correlations and RAM child/RTI/original callers in actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-status-mask-public-",
    );
    const client = await connectTestMcp("snes-status-mask-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    const verified = await verifyPackageSnesStatusMask(
      async (command, input) => {
        const e = await delivery.invoke(command, input);
        if (
          String(input.path).endsWith("literal-status-mask-pair.smc") &&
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
              (s) => s.status === "mode-condition" && s.cause === "status-mask",
            );
            if (s?.status !== "mode-condition")
              throw new Error("Missing REP checkpoint");
            if (field === "cause")
              (s as Record<string, unknown>).cause = "status-mode";
            else if (field === "flag")
              (s as Record<string, unknown>).flag = "y";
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
      workflows: 27,
      programs: 21,
      cutoff_workflows: 6,
      original_unchanged: true,
    });
    expect(probes).toBe(4);
    await client.ping();
  },
  180_000,
);
