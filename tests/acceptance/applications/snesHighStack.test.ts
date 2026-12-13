import { expect } from "vitest";
import { verifyPackageSnesHighStack } from "../../../scripts/verify-package-snes-high-stack.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "qualifies hidden-high SP witnesses for RAM code and interrupt returns through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-high-stack-public-",
    );
    const client = await connectTestMcp("snes-high-stack-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    const verified = await verifyPackageSnesHighStack(
      async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (
          String(input.path).endsWith("literal-high-stack-late-nmi.smc") &&
          input.max_work_items === 512
        ) {
          for (const field of ["sp", "index", "route", "writer"]) {
            const forged = structuredClone(evidence) as typeof evidence & {
              normalized_result: typeof report;
            };
            const g = forged.normalized_result.discovery;
            if (g.status !== "derived")
              throw new Error("Missing high-stack graph");
            const state = g.states.find(
              (s) => s.status === "decoded" && s.address === 0x7e0b0b,
            );
            if (state?.status !== "decoded")
              throw new Error("Missing bound stack read");
            const read = state.data_reads[0]! as Record<string, unknown>;
            if (field === "sp") state.facts.sp_value = 65536;
            else if (field === "index") read.stack_index = -1;
            else if (field === "route") read.access = "rom";
            else read.write_index = 0;
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            probes++;
          }
        }
        return evidence;
      },
      workspace,
    );
    expect(verified).toMatchObject({
      ok: true,
      workflows: 24,
      programs: 16,
      cutoff_workflows: 8,
      original_unchanged: true,
    });
    expect(probes).toBe(4);
    await client.ping();
  },
  180_000,
);
