import { expect } from "vitest";
import { verifyPackageSnesJointFlags } from "../../../scripts/verify-package-snes-joint-flags.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
cliTest(
  "retains original joint N/Z constraints and excludes contradictory RAM paths through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-joint-flags-public-",
      ),
      client = await connectTestMcp("snes-joint-flags-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let structuralProbes = 0,
      semanticProbes = 0;
    expect(
      await verifyPackageSnesJointFlags(async (command, input) => {
        const evidence = await delivery.invoke(command, input),
          name = String(input.path),
          low = name.endsWith("literal-joint-flags-nmi-low.smc"),
          dbr = name.endsWith("literal-joint-flags-dbr-low.smc");
        if (input.max_work_items === 512 && (low || dbr)) {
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
            (s: Record<string, unknown>) => {
              s.negative = 1;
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
                    s.byte_sources = { low: "dbr", high: null };
                  },
                  (s: Record<string, unknown>) => {
                    s.negative_source = { register: "dbr", origin_state: 0 };
                  },
                ]),
          ];
          for (const edit of edits) {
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
            edit(state.facts_after.condition_value as Record<string, unknown>);
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            structuralProbes++;
          }
          for (const mode of ["n-only", "bit", "independent"]) {
            const report = snesCodeDiscoveryReportSchema.parse(
                structuredClone(evidence.normalized_result),
              ),
              g = report.discovery;
            if (g.status !== "derived") throw new Error("Missing graph");
            const state = g.states.find(
              (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
            );
            if (
              state?.status !== "decoded" ||
              state.facts_after.condition_value === null
            )
              throw new Error("Missing RTI owner");
            const source = state.facts_after.condition_value;
            if (mode === "n-only") source.zero = null;
            else if (mode === "bit")
              source.zero = {
                kind: "bit-test",
                known_mask: 65535,
                value: 0x8080,
              };
            else {
              source.negative = false;
              source.negative_source = {
                register: "dbr",
                width: false,
                origin_state: source.origin_state,
                ...(source.value_snapshot === undefined
                  ? {}
                  : { value_snapshot: source.value_snapshot }),
              };
            }
            const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
            expect(parsed.success).toBe(false);
            if (!parsed.success)
              expect(
                parsed.error.issues.every((issue) => issue.code === "custom"),
                JSON.stringify(parsed.error.issues),
              ).toBe(true);
            semanticProbes++;
          }
        }
        return evidence;
      }, workspace),
    ).toEqual({
      ok: true,
      programs: 20,
      workflows: 30,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(structuralProbes).toBe(14);
    expect(semanticProbes).toBe(6);
    await client.ping();
  },
  240_000,
);
