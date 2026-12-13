import { expect } from "vitest";
import { verifyPackageSnesPartialValue } from "../../../scripts/verify-package-snes-partial-value.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
cliTest(
  "retains partial original Z/BIT conditions and rejects malformed byte carriers through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-partial-value-public-",
      ),
      client = await connectTestMcp("snes-partial-value-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    expect(
      await verifyPackageSnesPartialValue(async (command, input) => {
        const evidence = await delivery.invoke(command, input),
          name = String(input.path),
          low = name.endsWith("literal-partial-value-nmi-zero-low.smc"),
          high = name.endsWith("literal-partial-value-nmi-bit-high.smc");
        if (input.max_work_items === 512 && (low || high)) {
          const edits = [
            (s: Record<string, unknown>) => {
              s.byte_swap = false;
            },
            (s: Record<string, unknown>) => {
              s.width = 1;
            },
            (s: Record<string, unknown>) => {
              s.register = "s";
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
                  (s: Record<string, unknown>) => {
                    s.byte_swap = true;
                  },
                ]
              : [
                  (s: Record<string, unknown>) => {
                    s.byte_sources = { low: null, high: "dbr" };
                  },
                  (s: Record<string, unknown>) => {
                    s.negative_source = { register: "dbr", origin_state: 0 };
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
            mutate(
              state.facts_after.condition_value as Record<string, unknown>,
            );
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
      programs: 18,
      workflows: 28,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(probes).toBe(13);
    await client.ping();
  },
  240_000,
);
