import { expect } from "vitest";
import { verifyPackageSnesValueSnapshot } from "../../../scripts/verify-package-snes-value-snapshot.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
cliTest(
  "preserves historical value snapshots and rejects malformed snapshot records through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-value-snapshot-public-",
      ),
      client = await connectTestMcp("snes-value-snapshot-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0,
      semanticProbes = 0;
    expect(
      await verifyPackageSnesValueSnapshot(async (command, input) => {
        const evidence = await delivery.invoke(command, input),
          name = String(input.path),
          primary = name.endsWith("literal-value-snapshot-nmi-zero-low.smc"),
          independent = name.endsWith(
            "literal-value-snapshot-nmi-bit-high.smc",
          );
        if (input.max_work_items === 512 && (primary || independent)) {
          for (const snapshot of [
            { known_mask: 0, value: 0 },
            { known_mask: 65536, value: 0 },
            { known_mask: -1, value: 0 },
            { known_mask: 127 },
            { known_mask: 127, value: 0, origin_state: 0 },
            { known_mask: 127, value: 0.5 },
            { known_mask: "127", value: 0 },
            { known_mask: 127, value: 65536 },
            null,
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
            const source = independent
              ? state.facts_after.condition_value!.negative_source!
              : state.facts_after.condition_value!;
            (source as Record<string, unknown>).value_snapshot = snapshot;
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            probes++;
          }
          const report = snesCodeDiscoveryReportSchema.parse(
              structuredClone(evidence.normalized_result),
            ),
            g = report.discovery;
          if (g.status !== "derived") throw new Error("Missing graph");
          const state = g.states.find(
            (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
          );
          if (state?.status !== "decoded") throw new Error("Missing RTI");
          const source = independent
            ? state.facts_after.condition_value!.negative_source!
            : state.facts_after.condition_value!;
          source.value_snapshot = { known_mask: 127, value: 128 };
          const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
          expect(parsed.success).toBe(false);
          if (!parsed.success)
            expect(
              parsed.error.issues.every((issue) => issue.code === "custom"),
              JSON.stringify(parsed.error.issues),
            ).toBe(true);
          semanticProbes++;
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
    expect(probes).toBe(18);
    expect(semanticProbes).toBe(2);
    await client.ping();
  },
  240_000,
);
