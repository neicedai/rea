import { expect } from "vitest";
import { verifyPackageSnesSplitConditions } from "../../../scripts/verify-package-snes-split-conditions.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
cliTest(
  "restores split word byte identities and RAM returns through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-split-condition-public-",
      ),
      client = await connectTestMcp("snes-split-condition-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    expect(
      await verifyPackageSnesSplitConditions(async (command, input) => {
        const evidence = await delivery.invoke(command, input),
          name = String(input.path),
          comparison = name.endsWith(
            "literal-split-condition-nmi-compare-low.smc",
          );
        if (
          input.max_work_items === 512 &&
          (comparison || name.endsWith("literal-split-condition-nmi-zero.smc"))
        ) {
          for (const mutate of [
            (s: Record<string, unknown>) => {
              s.width = true;
            },
            (s: Record<string, unknown>) => {
              s.byte_swap = true;
            },
            (s: Record<string, unknown>) => {
              s.register = "a";
            },
            (s: Record<string, unknown>) => {
              s.register = "s";
            },
            (s: Record<string, unknown>) => {
              s.byte_sources = { low: "x_low" };
            },
            (s: Record<string, unknown>) => {
              s.byte_sources = { low: "s_low", high: "dbr" };
            },
            (s: Record<string, unknown>) => {
              s.byte_sources = { low: "x_low", high: "dbr_high" };
            },
          ]) {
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
            const source = comparison
              ? state.facts_after.condition_compare
              : state.facts_after.condition_value;
            expect(source?.register).toBeNull();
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
      programs: 22,
      workflows: 32,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(probes).toBe(14);
    await client.ping();
  },
  240_000,
);
