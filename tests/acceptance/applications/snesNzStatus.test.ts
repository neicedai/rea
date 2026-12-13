import { expect } from "vitest";
import { verifyPackageSnesNzStatus } from "../../../scripts/verify-package-snes-nz-status.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
cliTest(
  "retains only proved N/Z status support and rejects malformed status records through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-nz-status-public-",
      ),
      client = await connectTestMcp("snes-nz-status-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let structuralProbes = 0,
      semanticProbes = 0;
    expect(
      await verifyPackageSnesNzStatus(async (command, input) => {
        const evidence = await delivery.invoke(command, input),
          name = String(input.path),
          ordinary = name.endsWith("literal-nz-status-nmi-zero-negative.smc"),
          sign = name.endsWith("literal-nz-status-sign-positive-nonzero.smc");
        if (input.max_work_items === 512 && (ordinary || sign)) {
          for (const record of [
            { origin_state: -1, allowed_mask: 7 },
            { origin_state: 0.5, allowed_mask: 7 },
            { origin_state: "0", allowed_mask: 7 },
            { origin_state: 0, allowed_mask: 0 },
            { origin_state: 0, allowed_mask: 65536 },
            { origin_state: 0, allowed_mask: 1.5 },
            { origin_state: 0, allowed_mask: "7" },
            { origin_state: 0 },
            { allowed_mask: 7 },
            { origin_state: 0, allowed_mask: 7, register: "a" },
            null,
            true,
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
              (state) =>
                state.status === "decoded" &&
                state.instruction.mnemonic === "RTI",
            );
            if (state?.status !== "decoded") throw new Error("Missing RTI");
            (state.facts_after as Record<string, unknown>).condition_support =
              record;
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            structuralProbes++;
          }
          for (const changeMask of [true, false]) {
            const report = snesCodeDiscoveryReportSchema.parse(
                structuredClone(evidence.normalized_result),
              ),
              g = report.discovery;
            if (g.status !== "derived") throw new Error("Missing graph");
            const state = g.states.find(
              (state) =>
                state.status === "decoded" &&
                state.instruction.mnemonic === "RTI",
            );
            if (
              state?.status !== "decoded" ||
              state.facts_after.condition_support === undefined
            )
              throw new Error("Missing N/Z support");
            if (changeMask)
              state.facts_after.condition_support.allowed_mask = ordinary
                ? 0x14
                : 0x15;
            else state.facts_after.condition_support.origin_state = 0;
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
      programs: 22,
      workflows: 32,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(structuralProbes).toBe(24);
    expect(semanticProbes).toBe(4);
    await client.ping();
  },
  240_000,
);
