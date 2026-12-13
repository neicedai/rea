import { expect } from "vitest";
import { verifyPackageSnesPartialCompare } from "../../../scripts/verify-package-snes-partial-compare.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
cliTest(
  "retains partial original comparison inputs and rejects invented byte/snapshot forms through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-partial-compare-public-",
      ),
      client = await connectTestMcp("snes-partial-compare-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    expect(
      await verifyPackageSnesPartialCompare(async (command, input) => {
        const evidence = await delivery.invoke(command, input),
          name = String(input.path),
          low = name.endsWith("literal-partial-compare-nmi-low.smc"),
          high = name.endsWith("literal-partial-compare-nmi-high.smc");
        if (input.max_work_items === 512 && (low || high)) {
          const edits = [
            (s: Record<string, unknown>) => {
              s.input_snapshot = { known_mask: 0, value: 0 };
            },
            (s: Record<string, unknown>) => {
              s.input_snapshot = { known_mask: 65536, value: 0 };
            },
            (s: Record<string, unknown>) => {
              s.input_snapshot = { known_mask: 127 };
            },
            (s: Record<string, unknown>) => {
              s.input_snapshot = { known_mask: 127, value: 1, origin_state: 0 };
            },
            (s: Record<string, unknown>) => {
              s.input_snapshot = null;
            },
            (s: Record<string, unknown>) => {
              s.input_snapshot = { known_mask: 127, value: 1.25 };
            },
            ...(low
              ? [
                  (s: Record<string, unknown>) => {
                    s.width = true;
                  },
                  (s: Record<string, unknown>) => {
                    s.byte_sources = { low: null, high: null };
                  },
                  (s: Record<string, unknown>) => {
                    s.byte_sources = { low: "x_low" };
                  },
                  (s: Record<string, unknown>) => {
                    s.byte_sources = { low: "dbr_high", high: null };
                  },
                ]
              : [
                  (s: Record<string, unknown>) => {
                    s.byte_swap = false;
                  },
                  (s: Record<string, unknown>) => {
                    s.byte_sources = { low: null, high: "dbr" };
                  },
                ]),
          ];
          for (const mutate of edits) {
            const forged = {
                ...structuredClone(evidence),
                normalized_result: snesCodeDiscoveryReportSchema.parse(
                  structuredClone(evidence.normalized_result),
                ),
              },
              g = forged.normalized_result.discovery;
            if (g.status !== "derived") throw new Error("Missing graph");
            const state = g.states.find(
              (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
            );
            if (state?.status !== "decoded") throw new Error("Missing RTI");
            const source = state.facts_after.condition_compare;
            expect(source?.input_snapshot).toEqual({
              known_mask: 0x7f7f,
              value: 1,
            });
            mutate(source as Record<string, unknown>);
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            probes++;
          }
        }
        return evidence;
      }, workspace),
    ).toEqual({
      ok: true,
      programs: 16,
      workflows: 26,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(probes).toBe(18);
    await client.ping();
  },
  240_000,
);
