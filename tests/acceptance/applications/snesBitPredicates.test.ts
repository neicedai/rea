import { expect } from "vitest";
import { verifyPackageSnesBitPredicates } from "../../../scripts/verify-package-snes-bit-predicates.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "qualifies independent N and masked Z for SFC RAM code and interrupt returns through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-bit-predicate-public-",
    );
    const client = await connectTestMcp("snes-bit-predicate-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    const verified = await verifyPackageSnesBitPredicates(
      async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        if (
          String(input.path).endsWith("literal-bit-predicate-split-n-z.smc") &&
          input.max_work_items === 512
        ) {
          const report = snesCodeDiscoveryReportSchema.parse(
            evidence.normalized_result,
          );
          for (const field of ["mask", "kind", "origin", "width"]) {
            const forged = structuredClone(evidence) as typeof evidence & {
              normalized_result: typeof report;
            };
            const g = forged.normalized_result.discovery;
            if (g.status !== "derived") throw new Error("Missing BIT graph");
            const state = g.states.find(
              (s) => s.status === "decoded" && s.instruction.mnemonic === "BIT",
            );
            if (state?.status !== "decoded") throw new Error("Missing BIT");
            const predicate = state.facts_after.condition_value!;
            if (field === "mask")
              (predicate.zero! as Record<string, unknown>).known_mask = 65536;
            else if (field === "kind")
              (predicate.zero! as Record<string, unknown>).kind = "unmodeled";
            else if (field === "origin")
              predicate.negative_source!.origin_state = -1;
            else
              (predicate.negative_source! as Record<string, unknown>).width =
                "byte";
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
      workflows: 19,
      programs: 16,
      cutoff_workflows: 3,
      original_unchanged: true,
    });
    expect(probes).toBe(4);
    await client.ping();
  },
  180_000,
);
