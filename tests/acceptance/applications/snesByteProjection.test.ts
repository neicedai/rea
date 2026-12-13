import { expect } from "vitest";
import { verifyPackageSnesByteProjection } from "../../../scripts/verify-package-snes-byte-projection.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";

cliTest(
  "projects exchanged bytes through original status, comparison carry and RAM callers through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-byte-projection-public-",
    );
    const client = await connectTestMcp("snes-byte-projection-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let projectionProbes = 0;
    expect(
      await verifyPackageSnesByteProjection(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const name = String(input.path);
        const comparison = name.endsWith(
            "literal-byte-projection-word-compare-order.smc",
          ),
          independent = name.endsWith("literal-byte-projection-word-bit.smc");
        if (
          input.max_work_items === 512 &&
          (comparison ||
            independent ||
            name.endsWith("literal-byte-projection-word-nmi.smc"))
        ) {
          const forged = {
            ...structuredClone(evidence),
            normalized_result: snesCodeDiscoveryReportSchema.parse(
              structuredClone(evidence.normalized_result),
            ),
          };
          const graph = forged.normalized_result.discovery;
          if (graph.status !== "derived") throw new Error("Missing graph");
          const state = graph.states.find(
            (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
          );
          if (state?.status !== "decoded") throw new Error("Missing RTI");
          const source = comparison
            ? state.facts_after.condition_compare
            : independent
              ? state.facts_after.condition_value?.negative_source
              : state.facts_after.condition_value;
          expect(source?.byte_swap).toBe(true);
          (source as Record<string, unknown>).byte_swap = false;
          expect(delivery.contract("discover_snes_code").output(forged)).toBe(
            false,
          );
          projectionProbes++;
        }
        return evidence;
      }, workspace),
    ).toEqual({
      ok: true,
      programs: 22,
      workflows: 32,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(projectionProbes).toBe(3);
    await client.ping();
  },
  240_000,
);
