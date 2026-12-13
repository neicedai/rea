import { expect } from "vitest";
import { verifyPackageSnesMultiAnchor } from "../../../scripts/verify-package-snes-multi-anchor.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves multiple saved interrupt-stack coordinates through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-multi-anchor-public-",
    );
    const client = await connectTestMcp("snes-multi-anchor-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    expect(
      await verifyPackageSnesMultiAnchor(async (command, input) => {
        const e = await delivery.invoke(command, input);
        if (
          String(input.path).endsWith(
            "literal-multi-anchor-native-opaque.smc",
          ) &&
          input.max_work_items === 512
        ) {
          const report = snesCodeDiscoveryReportSchema.parse(
            e.normalized_result,
          );
          for (const field of [
            "sp",
            "mode",
            "height",
            "source",
            "gap",
            "tail",
            "recursive",
            "empty",
            "new-tail",
            "created",
          ]) {
            const forged = structuredClone(e) as typeof e & {
              normalized_result: typeof report;
            };
            const g = forged.normalized_result.discovery;
            if (g.status !== "derived") throw new Error("Missing graph");
            const s = g.states.find(
              (s) =>
                s.status === "decoded" &&
                s.facts_after.stack_anchor?.older_positions !== undefined,
            );
            if (s?.status !== "decoded") throw new Error("Missing source list");
            const anchor = s.facts_after.stack_anchor!,
              older = anchor.older_positions![0]!;
            if (field === "sp") older.sp_value = 65536;
            else if (field === "mode")
              (older as Record<string, unknown>).e = "native";
            else if (field === "height") older.stack_height = 0;
            else if (field === "source") older.origin_state = -1;
            else if (field === "gap") older.head_gap = 0;
            else if (field === "tail") older.opaque_tail_index = -1;
            else if (field === "recursive")
              Object.assign(older, {
                older_positions: [structuredClone(older)],
              });
            else if (field === "empty") anchor.older_positions = [];
            else if (field === "new-tail") anchor.opaque_tail_index = 1.5;
            else older.created_state = -1;
            expect(
              delivery.contract("discover_snes_code").output(forged),
              field,
            ).toBe(false);
            probes++;
          }
        }
        return e;
      }, workspace),
    ).toEqual({
      ok: true,
      programs: 19,
      workflows: 31,
      cutoff_workflows: 12,
      original_unchanged: true,
    });
    expect(probes).toBe(10);
    await client.ping();
  },
  240_000,
);
