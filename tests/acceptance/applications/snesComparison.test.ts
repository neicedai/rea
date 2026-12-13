import { expect } from "vitest";
import { verifyPackageSnesComparison } from "../../../scripts/verify-package-snes-comparison.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";

cliTest(
  "qualifies comparison C/N/Z for RAM code and NMI/IRQ returns through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-comparison-public-",
    );
    const client = await connectTestMcp("snes-comparison-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0,
      semanticProbes = 0;
    const verified = await verifyPackageSnesComparison(
      async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        if (
          String(input.path).endsWith("literal-comparison-cpx.smc") &&
          input.max_work_items === 512
        ) {
          const report = snesCodeDiscoveryReportSchema.parse(
            evidence.normalized_result,
          );
          for (const field of [
            "mask",
            "register",
            "origin",
            "width",
            "unknown-width",
            "old-width-link",
          ]) {
            const forged = structuredClone(evidence) as typeof evidence & {
              normalized_result: typeof report;
            };
            const g = forged.normalized_result.discovery;
            if (g.status !== "derived")
              throw new Error("Missing comparison graph");
            const s = g.states.find(
              (s) => s.status === "decoded" && s.instruction.mnemonic === "CPX",
            );
            if (s?.status !== "decoded") throw new Error("Missing CPX");
            const p = s.facts_after.condition_compare!;
            if (field === "mask") p.operand.known_mask = 65536;
            else if (field === "register")
              (p as Record<string, unknown>).register = "s";
            else if (field === "origin") p.origin_state = -1;
            else if (field === "unknown-width")
              (p as Record<string, unknown>).width = null;
            else if (field === "old-width-link")
              (p as Record<string, unknown>).width_flag = "m";
            else (p as Record<string, unknown>).width = "byte";
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            probes++;
          }
          const forged = {
            ...structuredClone(evidence),
            normalized_result: structuredClone(report),
          };
          const graph = forged.normalized_result.discovery;
          if (graph.status !== "derived") throw new Error("Missing graph");
          const compare = graph.states.find(
            (s) => s.status === "decoded" && s.instruction.mnemonic === "CPX",
          );
          if (compare?.status !== "decoded") throw new Error("Missing CPX");
          compare.facts_after.condition_compare!.register = "d";
          expect(delivery.contract("discover_snes_code").output(forged)).toBe(
            true,
          );
          const parsed = snesCodeDiscoveryReportSchema.safeParse(
            forged.normalized_result,
          );
          expect(parsed.success).toBe(false);
          if (!parsed.success)
            expect(parsed.error.issues.every((i) => i.code === "custom")).toBe(
              true,
            );
          semanticProbes++;
        }
        return evidence;
      },
      workspace,
    );
    expect(verified).toMatchObject({
      ok: true,
      workflows: 24,
      programs: 20,
      cutoff_workflows: 4,
      original_unchanged: true,
    });
    expect(probes).toBe(6);
    expect(semanticProbes).toBe(1);
    await client.ping();
  },
  180_000,
);
